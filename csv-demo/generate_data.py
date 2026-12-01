"""Write deterministic synthetic pipe geometry and fields as plain CSV files.

This is display data, not a flow or structural numerical solution. Only Python's
standard library is required; the viewer reads the saved coordinates directly.
"""

from __future__ import annotations

import argparse
import csv
import math
from pathlib import Path
import tempfile

STATIONS = 121
RING_SAMPLES = 48
INNER_RADIUS = 0.22
OUTER_RADIUS = 0.26
BEND_RADIUS = 1.0
FIRST_STRAIGHT = 3.0
MIDDLE_STRAIGHT = 2.2
LAST_STRAIGHT = 3.0
QUARTER_ARC = math.pi * BEND_RADIUS / 2.0
LENGTH = FIRST_STRAIGHT + MIDDLE_STRAIGHT + LAST_STRAIGHT + 2.0 * QUARTER_ARC
BEND_CENTERS = (
    FIRST_STRAIGHT + QUARTER_ARC / 2.0,
    FIRST_STRAIGHT + QUARTER_ARC + MIDDLE_STRAIGHT + QUARTER_ARC / 2.0,
)
EXIT_DIRECTION = (math.cos(math.radians(20)), 0.0, math.sin(math.radians(20)))
FILES = (
    "metadata.csv", "centerline.csv", "inner_points.csv", "outer_points.csv",
    "triangles.csv",
)
Vector = tuple[float, float, float]


def add(a: Vector, b: Vector) -> Vector:
    return tuple(x + y for x, y in zip(a, b))


def scale(a: Vector, factor: float) -> Vector:
    return tuple(x * factor for x in a)


def dot(a: Vector, b: Vector) -> float:
    return sum(x * y for x, y in zip(a, b))


def cross(a: Vector, b: Vector) -> Vector:
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def unit(a: Vector) -> Vector:
    return scale(a, 1.0 / math.sqrt(dot(a, a)))


def center_at(s: float) -> tuple[Vector, Vector]:
    """Analytic position and unit tangent at exact centerline arc length s."""
    if s <= FIRST_STRAIGHT:
        return (s, 0.0, 0.0), (1.0, 0.0, 0.0)
    s -= FIRST_STRAIGHT
    if s <= QUARTER_ARC:
        angle = s / BEND_RADIUS
        return (
            FIRST_STRAIGHT + BEND_RADIUS * math.sin(angle),
            BEND_RADIUS * (1.0 - math.cos(angle)),
            0.0,
        ), (math.cos(angle), math.sin(angle), 0.0)
    s -= QUARTER_ARC
    x = FIRST_STRAIGHT + BEND_RADIUS
    if s <= MIDDLE_STRAIGHT:
        return (x, BEND_RADIUS + s, 0.0), (0.0, 1.0, 0.0)
    s -= MIDDLE_STRAIGHT
    start = (x, BEND_RADIUS + MIDDLE_STRAIGHT, 0.0)
    if s <= QUARTER_ARC:
        angle = s / BEND_RADIUS
        position = add(start, (0.0, BEND_RADIUS * math.sin(angle), 0.0))
        position = add(position, scale(EXIT_DIRECTION, BEND_RADIUS * (1.0 - math.cos(angle))))
        tangent = add((0.0, math.cos(angle), 0.0), scale(EXIT_DIRECTION, math.sin(angle)))
        return position, tangent
    end = add(start, (0.0, BEND_RADIUS, 0.0))
    end = add(end, scale(EXIT_DIRECTION, BEND_RADIUS + s - QUARTER_ARC))
    return end, EXIT_DIRECTION


def transport_normal(normal: Vector, previous: Vector, tangent: Vector) -> Vector:
    """Minimal rotation between consecutive tangents, then orthonormalize."""
    rotation = cross(previous, tangent)
    sine = math.sqrt(dot(rotation, rotation))
    cosine = max(-1.0, min(1.0, dot(previous, tangent)))
    if sine > 1e-12:
        axis = scale(rotation, 1.0 / sine)
        normal = add(
            add(scale(normal, cosine), scale(cross(axis, normal), sine)),
            scale(axis, dot(axis, normal) * (1.0 - cosine)),
        )
    return unit(add(normal, scale(tangent, -dot(normal, tangent))))


def samples() -> list[tuple[float, Vector, Vector, Vector]]:
    """Return centerline stations with a continuous parallel transported frame."""
    frames = []
    normal = (0.0, 0.0, 1.0)
    previous = (1.0, 0.0, 0.0)
    for station in range(STATIONS):
        s = LENGTH * station / (STATIONS - 1)
        center, tangent = center_at(s)
        normal = transport_normal(normal, previous, tangent)
        binormal = unit(cross(tangent, normal))
        frames.append((s, center, normal, binormal))
        previous = tangent
    return frames


def fields(s: float, theta: float) -> tuple[float, float]:
    """Synthetic steady fields with localized bend/circumferential variation."""
    fraction = s / LENGTH
    bend1 = math.exp(-0.5 * ((s - BEND_CENTERS[0]) / 0.57) ** 2)
    bend2 = math.exp(-0.5 * ((s - BEND_CENTERS[1]) / 0.62) ** 2)
    pressure = 460.0 - 300.0 * fraction
    pressure += 3.0 * math.sin(math.pi * fraction) * (
        bend1 * math.cos(theta) + bend2 * math.sin(theta)
    )
    stress = 42.0 + 35.0 * fraction + 5.0 * (1.0 + math.cos(2.0 * theta + 0.6))
    stress += bend1 * (100.0 + 50.0 * math.cos(theta - 0.6))
    stress += bend2 * (70.0 + 42.0 * math.cos(theta + 1.0))
    return pressure, stress


def write_csv(path: Path, headers: tuple[str, ...], rows) -> None:
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(headers)
        writer.writerows(rows)


def surface_rows(frames, radius: float, field: str):
    for station, (s, center, normal, binormal) in enumerate(frames):
        for ring in range(RING_SAMPLES):
            theta = 2.0 * math.pi * ring / RING_SAMPLES
            radial = add(scale(normal, math.cos(theta)), scale(binormal, math.sin(theta)))
            point = add(center, scale(radial, radius))
            pressure, stress = fields(s, theta)
            yield (
                station * RING_SAMPLES + ring,
                station,
                f"{360.0 * ring / RING_SAMPLES:.9f}",
                *(f"{coordinate:.9f}" for coordinate in point),
                f"{pressure if field == 'pressure' else stress:.9f}",
            )


def triangle_rows():
    for region in ("inner", "outer"):
        cell = 0
        for station in range(STATIONS - 1):
            for ring in range(RING_SAMPLES):
                following = (ring + 1) % RING_SAMPLES
                a = station * RING_SAMPLES + ring
                b = station * RING_SAMPLES + following
                c = (station + 1) * RING_SAMPLES + ring
                d = (station + 1) * RING_SAMPLES + following
                # (theta, s) winding faces away from the centerline on the outer wall.
                faces = ((a, b, c), (b, d, c)) if region == "outer" else ((a, c, b), (b, c, d))
                for face in faces:
                    yield region, cell, *face
                    cell += 1


def generate(output: Path, force: bool = False) -> None:
    output.mkdir(parents=True, exist_ok=True)
    conflicts = [name for name in FILES if (output / name).exists() or (output / name).is_symlink()]
    if conflicts and not force:
        raise FileExistsError(
            "Refusing to overwrite existing CSV data: " + ", ".join(conflicts)
            + ". Select an empty --output folder or explicitly pass --force."
        )
    frames = samples()
    # Finish all five files before replacing any destination file.
    with tempfile.TemporaryDirectory(prefix=".csv-stage-", dir=output) as staging:
        stage = Path(staging)
        write_csv(stage / "metadata.csv", (
            "pipe_id", "case_id", "source", "regime", "length_unit", "pressure_unit",
            "stress_unit", "inner_radius_m", "outer_radius_m", "stations", "ring_samples",
        ), [("P-CSV-01", "CASE-DEMO-01", "synthetic", "steady", "m", "kPa", "MPa",
             INNER_RADIUS, OUTER_RADIUS, STATIONS, RING_SAMPLES)])
        write_csv(stage / "centerline.csv", ("station_id", "s_m", "x_m", "y_m", "z_m"), (
            (station, f"{s:.9f}", *(f"{coordinate:.9f}" for coordinate in center))
            for station, (s, center, _, _) in enumerate(frames)
        ))
        write_csv(stage / "inner_points.csv", (
            "point_id", "station_id", "theta_deg", "x_m", "y_m", "z_m", "pressure_kPa",
        ), surface_rows(frames, INNER_RADIUS, "pressure"))
        write_csv(stage / "outer_points.csv", (
            "point_id", "station_id", "theta_deg", "x_m", "y_m", "z_m", "stress_MPa",
        ), surface_rows(frames, OUTER_RADIUS, "stress"))
        write_csv(stage / "triangles.csv", ("region", "cell_id", "p0", "p1", "p2"), triangle_rows())
        for name in FILES:
            (stage / name).replace(output / name)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parent / "data")
    parser.add_argument("--force", action="store_true", help="explicitly replace the five generated CSV files")
    args = parser.parse_args()
    try:
        generate(args.output, args.force)
    except OSError as error:
        parser.exit(1, f"CSV generation failed: {error}\n")
    print(f"Wrote synthetic steady CSV data to {args.output.resolve()}")
    print(f"Length {LENGTH:.9f} m; {STATIONS} stations x {RING_SAMPLES} ring samples")
    print("Pressure: 460 -> 160 kPa; stress: synthetic MPa bend hotspots")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
