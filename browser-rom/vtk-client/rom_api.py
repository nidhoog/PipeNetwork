"""Read one completed ROM run and its data over the HTTP API."""

import json
import re
import time
from urllib.error import HTTPError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


def require_job_path(url, job, suffix=""):
    parts = urlsplit(url)
    if parts.path != f"/api/v1/runs/{job}{suffix}" or parts.query or parts.fragment:
        raise ValueError(f"a ROM job link refers to a different resource than job {job}{suffix}")


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class RomApi:
    def __init__(self, origin):
        parts = urlsplit(origin)
        if (parts.scheme not in {"http", "https"} or not parts.hostname or parts.username is not None
                or parts.path not in {"", "/"} or parts.query or parts.fragment):
            raise ValueError("--server must be an HTTP(S) origin without credentials or a path")
        self.origin = origin.rstrip("/")
        self.host = (parts.scheme, parts.hostname, parts.port)
        self.opener = build_opener(ProxyHandler({}), NoRedirects())

    def read(self, url, data=None, timeout=40):
        url = urljoin(self.origin + "/", url)
        parts = urlsplit(url)
        if (parts.scheme, parts.hostname, parts.port) != self.host or parts.username is not None:
            raise ValueError("ROM data URL points outside the configured server")
        headers = {"Content-Type": "application/json"} if data is not None else {}
        request = Request(url, data=data, headers=headers)
        try:
            with self.opener.open(request, timeout=timeout) as response:
                return response.read()
        except HTTPError as error:
            with error:
                try:
                    detail = json.loads(error.read(4096)).get("error")
                    if isinstance(detail, dict):
                        detail = detail.get("message")
                except (AttributeError, UnicodeError, ValueError):
                    detail = None
            raise ValueError(f"ROM API HTTP {error.code}: {detail or error.reason}") from error

    def get_run(self, job, velocity, pressure, timeout, report):
        runs = "/api/v1/runs"
        payload = None
        if job is None:
            payload = {"velocity_m_s": velocity, "reference_pressure_mpa": pressure}
            submitted = json.loads(self.read(runs, json.dumps(payload, allow_nan=False).encode("utf-8")))
            job = submitted["id"]
            status_url = submitted["status_url"]
        else:
            status_url = f"{runs}/{job}"
        if not isinstance(job, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", job):
            raise ValueError("invalid ROM job ID")
        require_job_path(status_url, job)
        deadline = time.monotonic() + timeout
        previous = None
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError(f"job {job} did not complete within {timeout:g} seconds")
            status = json.loads(self.read(status_url, timeout=min(remaining, 40)))
            if status["id"] != job:
                raise ValueError("ROM status belongs to a different job")
            state = status["state"]
            if state != previous:
                report(f"Job {job}: {state}")
                previous = state
            if state == "succeeded":
                manifest_url = status["manifest_url"]
                require_job_path(manifest_url, job, "/manifest")
                manifest = json.loads(self.read(manifest_url))
                if manifest["id"] != job or manifest["schema_version"] != 1:
                    raise ValueError("ROM manifest job ID or schema version does not match")
                parameters = manifest["parameters"]
                if parameters != status["parameters"] or (payload is not None and parameters != payload):
                    raise ValueError("ROM manifest parameters do not match the job")
                return manifest
            if state == "failed":
                error = status["error"]
                raise ValueError(f"Job {job} failed [{error['code']}]: {error['message']}")
            if state not in {"queued", "running"}:
                raise ValueError(f"unknown ROM job state: {state}")
            time.sleep(min(0.25, remaining))
