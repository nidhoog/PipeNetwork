"""Build VTK datasets from pressure and structure fields of one ROM job."""

import argparse
import csv
import hashlib
import io
import json
import math
import sys
from array import array
from dataclasses import dataclass
from http.client import HTTPException
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from vtkmodules.util.numpy_support import numpy_to_vtk, numpy_to_vtkIdTypeArray
from vtkmodules.vtkCommonCore import vtkPoints, vtkStringArray
from vtkmodules.vtkCommonDataModel import (
    VTK_TETRA, VTK_WEDGE, vtkCellArray, vtkPolyData, vtkUnstructuredGrid,
)
from vtkmodules.vtkIOXML import vtkXMLPolyDataWriter, vtkXMLUnstructuredGridWriter

from rom_api import RomApi, require_job_path


IP_KEYS = ("element_id", "integration_point_id")
IP_COLUMNS = (*IP_KEYS, "X_mm", "Y_mm", "Z_mm")
STRESS_COLUMNS = tuple(f"S{component}_MPa" for component in (11, 22, 33, 12, 13, 23))
STRAIN_COLUMNS = tuple(f"E{component}" for component in (11, 22, 33, 12, 13, 23))
FLUID_SCALAR = "pressure_Pa"
SOLID_SCALAR = "element_max_von_mises_MPa"
DISPLACEMENT_VECTOR = "displacement_mm"
DISPLACEMENT_SCALAR = "displacement_magnitude_mm"
IP_SCALAR = "von_mises_MPa"

FIELDS = {
    "fluid_pressure": (("cell_id", "pressure"), "cell", "Pa"),
    "displacement": (("node_id", "U1_mm", "U2_mm", "U3_mm"), "node", "mm"),
    "stress": ((*IP_KEYS, *STRESS_COLUMNS), "integration_point", "MPa"),
    "strain": ((*IP_KEYS, *STRAIN_COLUMNS), "integration_point", "1"),
    "von_mises": ((*IP_KEYS, IP_SCALAR), "integration_point", "MPa"),
}


@dataclass(frozen=True)
class Mesh:
    grid: vtkUnstructuredGrid
    node_ids: np.ndarray
    cell_ids: np.ndarray


def vtk_array(name, values):
    data = numpy_to_vtk(np.ascontiguousarray(values), deep=True)
    data.SetName(name)
    return data


def vtk_points(values):
    points = vtkPoints()
    points.SetData(numpy_to_vtk(np.ascontiguousarray(values), deep=True))
    return points


def vtk_cells(offsets, connectivity):
    cells = vtkCellArray()
    cells.SetData(
        numpy_to_vtkIdTypeArray(np.ascontiguousarray(offsets, dtype=np.int64), deep=True),
        numpy_to_vtkIdTypeArray(np.ascontiguousarray(connectivity, dtype=np.int64), deep=True),
    )
    return cells


def indices_for_ids(ids, wanted, label):
    order = np.argsort(ids)
    ordered = ids[order]
    indices = np.searchsorted(ordered, wanted)
    if np.any(indices == len(ordered)) or not np.array_equal(ordered[indices], wanted):
        raise ValueError(f"{label}: referenced ID is absent from the mesh")
    return order[indices]


def read_mesh(data):
    node_ids, cell_ids, offsets, connectivity = (array("q") for _ in range(4))
    coordinates, types = array("d"), array("B")
    offsets.append(0)
    mode, cell_type, width = "", 0, 0
    for number, raw in enumerate(io.BytesIO(data), start=1):
        line = raw.strip()
        if not line or line.startswith(b"**"):
            continue
        if line.startswith(b"*"):
            mode, *attributes = (part.strip() for part in line.upper().split(b","))
            if mode == b"*ELEMENT":
                match = next((value for key, _, value in (item.partition(b"=") for item in attributes)
                              if key.strip() == b"TYPE"), b"")
                element_types = {b"C3D4": (VTK_TETRA, 4), b"C3D6": (VTK_WEDGE, 6)}
                if match.strip() not in element_types:
                    raise ValueError(f"INP line {number}: unsupported element type")
                cell_type, width = element_types[match.strip()]
            continue
        if mode not in (b"*NODE", b"*ELEMENT"):
            continue
        entry = line.split(b",")
        try:
            entity_id = int(entry[0])
            if entity_id <= 0:
                raise ValueError("nonpositive ID")
            if mode == b"*NODE" and len(entry) == 4:
                node_ids.append(entity_id)
                coordinates.extend(map(float, entry[1:]))
            elif mode == b"*ELEMENT" and len(entry) == width + 1:
                cell_ids.append(entity_id)
                # VTK connectivity retains the original order and folded C3D6 node repetitions.
                connectivity.extend(map(int, entry[1:]))
                offsets.append(len(connectivity))
                types.append(cell_type)
            else:
                raise ValueError("wrong column count")
        except (OverflowError, ValueError) as error:
            raise ValueError(f"INP line {number}: invalid mesh record ({error})") from error
    node_ids = np.frombuffer(node_ids, dtype=np.int64)
    cell_ids = np.frombuffer(cell_ids, dtype=np.int64)
    for label, ids in (("node", node_ids), ("element", cell_ids)):
        if not len(ids) or len(np.unique(ids)) != len(ids):
            raise ValueError(f"INP missing or duplicate {label} IDs")
    xyz = np.frombuffer(coordinates, dtype=np.float64).reshape(-1, 3)
    if not np.isfinite(xyz).all():
        raise ValueError("INP has nonfinite coordinates")
    indices = indices_for_ids(node_ids, np.frombuffer(connectivity, dtype=np.int64), "INP connectivity")
    grid = vtkUnstructuredGrid()
    grid.SetPoints(vtk_points(xyz))
    grid.SetCells(vtk_array("cell_type", np.frombuffer(types, dtype=np.uint8)),
                  vtk_cells(np.frombuffer(offsets, dtype=np.int64), indices))
    grid.GetPointData().AddArray(vtk_array("node_id", node_ids))
    grid.GetCellData().AddArray(vtk_array("element_id", cell_ids))
    return Mesh(grid, node_ids, cell_ids)


def read_csv(data, columns, key_count, expected_rows=None):
    source = io.TextIOWrapper(io.BytesIO(data), encoding="utf-8-sig", newline="")
    header = next(csv.reader(source), None)
    if tuple(header or ()) != columns:
        raise ValueError(f"CSV columns differ from {', '.join(columns)}")
    dtype = [(name, np.int64 if i < key_count else np.float64) for i, name in enumerate(columns)]
    records = np.loadtxt(source, delimiter=",", dtype=dtype, ndmin=1, comments=None,
                         converters=dict.fromkeys(range(key_count), int))
    if len(records) == 0 or (expected_rows is not None and len(records) != expected_rows):
        raise ValueError(f"unexpected CSV row count ({len(records)}, expected {expected_rows})")
    keys = np.column_stack([records[name] for name in columns[:key_count]])
    values = np.column_stack([records[name] for name in columns[key_count:]])
    if np.any(keys <= 0) or not np.isfinite(values).all():
        raise ValueError("CSV has nonpositive IDs or nonfinite field values")
    return keys, values


def sorted_keys(keys, label):
    order = np.lexsort(keys.T[::-1])
    ordered = keys[order]
    if np.any(np.all(ordered[1:] == ordered[:-1], axis=1)):
        raise ValueError(f"{label}: duplicate solver key")
    return order, ordered


def aligned_field(name, fetch, expected, row_counts):
    try:
        columns = FIELDS[name][0]
        keys, values = read_csv(fetch(name), columns, expected.shape[1], row_counts.get(name))
        order, ordered = sorted_keys(keys, "field")
        target = np.lexsort(expected.T[::-1])
        if not np.array_equal(ordered, expected[target]):
            raise ValueError("solver keys do not match geometry")
        return values[order[np.argsort(target)]]
    except ValueError as error:
        raise ValueError(f"{name}: {error}") from error


def annotate(dataset, unit, manifest):
    metadata = dataset.GetFieldData()
    for key, value in (("job_id", manifest["id"]), ("model_id", manifest["model_id"]),
                       ("coordinate_unit", unit)):
        data = vtkStringArray()
        data.SetName(key)
        data.InsertNextValue(value)
        metadata.AddArray(data)
    for key in ("velocity_m_s", "reference_pressure_mpa"):
        value = float(manifest["parameters"][key])
        if not math.isfinite(value):
            raise ValueError(f"nonfinite run parameter: {key}")
        metadata.AddArray(vtk_array(key, np.array([value])))


def build_datasets(fluid, solid, ip_csv, fetch, manifest, row_counts=None):
    counts = row_counts or {}
    fluid_grid = vtkUnstructuredGrid()
    fluid_grid.ShallowCopy(fluid.grid)
    pressure = aligned_field("fluid_pressure", fetch, fluid.cell_ids[:, None], counts)[:, 0]
    fluid_grid.GetCellData().SetScalars(vtk_array(FLUID_SCALAR, pressure))

    solid_grid = vtkUnstructuredGrid()
    solid_grid.ShallowCopy(solid.grid)
    displacement = aligned_field("displacement", fetch, solid.node_ids[:, None], counts)
    magnitude = np.hypot.reduce(displacement, axis=1)
    if not np.isfinite(magnitude).all():
        raise ValueError("displacement magnitude is outside the representable numeric range")
    solid_grid.GetPointData().SetVectors(vtk_array(DISPLACEMENT_VECTOR, displacement))
    solid_grid.GetPointData().SetScalars(vtk_array(DISPLACEMENT_SCALAR, magnitude))

    ip_ids, ip_xyz = read_csv(ip_csv, IP_COLUMNS, 2, counts.get("integration_point_info"))
    sorted_keys(ip_ids, "integration_point_info")
    element_rows = indices_for_ids(solid.cell_ids, ip_ids[:, 0], "integration point")
    points = vtkPolyData()
    points.SetPoints(vtk_points(ip_xyz))
    points.SetVerts(vtk_cells(np.arange(len(ip_ids) + 1), np.arange(len(ip_ids))))
    point_data = points.GetPointData()
    for index, column in enumerate(IP_KEYS):
        point_data.AddArray(vtk_array(column, ip_ids[:, index]))
    for field in ("stress", "strain"):
        tensor = aligned_field(field, fetch, ip_ids, counts)
        for index, column in enumerate(FIELDS[field][0][2:]):
            point_data.AddArray(vtk_array(column, tensor[:, index]))
    vm = aligned_field("von_mises", fetch, ip_ids, counts)[:, 0]
    if np.any(vm < 0):
        raise ValueError("von_mises: received a negative value")
    point_data.SetScalars(vtk_array(IP_SCALAR, vm))
    maxima = np.full(len(solid.cell_ids), -np.inf)
    np.maximum.at(maxima, element_rows, vm)
    if not np.isfinite(maxima).all():
        raise ValueError("integration points do not cover every solid element")
    solid_grid.GetCellData().SetScalars(vtk_array(SOLID_SCALAR, maxima))

    for dataset, unit in ((fluid_grid, "m"), (solid_grid, "mm"), (points, "mm")):
        annotate(dataset, unit, manifest)
    return fluid_grid, solid_grid, points


def fetch_datasets(api, manifest, report):
    def geometry(name, unit):
        entry = manifest["geometry"][name]
        data = api.read(entry["url"])
        if entry["unit"] != unit or hashlib.sha256(data).hexdigest() != entry["sha256"].lower():
            raise ValueError(f"{name}: coordinate units or SHA-256 differ from the manifest")
        return data

    ip_rows = manifest["geometry"]["integration_point_info"]["rows"]
    if type(ip_rows) is not int or ip_rows <= 0:
        raise ValueError("integration_point_info: invalid manifest row count")
    counts = {"integration_point_info": ip_rows}
    for name, (columns, association, unit) in FIELDS.items():
        entry = manifest["files"][name]
        require_job_path(entry["url"], manifest["id"], f"/files/{name}.csv")
        if (entry["columns"] != list(columns) or entry["association"] != association or entry["unit"] != unit
                or type(entry["rows"]) is not int or entry["rows"] <= 0):
            raise ValueError(f"{name}: invalid columns, association, units, or row count in the manifest")
        counts[name] = entry["rows"]
    report("Reading and checking fixed geometry")
    fluid = read_mesh(geometry("fluid_mesh", "m"))
    solid = read_mesh(geometry("solid_mesh", "mm"))
    points = geometry("integration_point_info", "mm")
    report("Matching pressure, displacement and integration-point data by solver IDs")
    return build_datasets(fluid, solid, points, lambda name: api.read(manifest["files"][name]["url"]),
                          manifest, counts)


def write_datasets(destination, datasets):
    destination = destination.resolve()
    if destination.exists():
        raise ValueError(f"output directory already exists: {destination}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=destination.parent, prefix=".rom-vtk-") as temporary:
        staging = Path(temporary) / "export"
        staging.mkdir()
        for dataset, filename, writer_type in zip(
            datasets, ("fluid.vtu", "solid.vtu", "integration-points.vtp"),
            (vtkXMLUnstructuredGridWriter, vtkXMLUnstructuredGridWriter, vtkXMLPolyDataWriter), strict=True,
        ):
            writer = writer_type()
            writer.SetInputData(dataset)
            writer.SetFileName(str(staging / filename))
            if writer.Write() != 1 or writer.GetErrorCode() != 0 or (staging / filename).stat().st_size == 0:
                raise OSError(f"failed to write {filename} (VTK error {writer.GetErrorCode()})")
        staging.rename(destination)


def report(message):
    print(message, file=sys.stderr, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--server", default="http://127.0.0.1:8766", help="ROM API origin")
    parser.add_argument("--job", help="reuse an existing ROM job ID")
    parser.add_argument("--velocity", type=float, help="velocity in m/s (new-job default: 1.5)")
    parser.add_argument("--reference-pressure", type=float, help="reference pressure in MPa (new-job default: 10)")
    parser.add_argument("--timeout", type=float, default=180, help="maximum wait for job completion, in seconds")
    parser.add_argument("--validate-only", action="store_true", help="check datasets and exit without opening a window")
    parser.add_argument("--output", type=Path, help="write VTK files to a new directory")
    parser.add_argument("--show", action="store_true", help="open the VTK viewer after export")
    parser.add_argument("--deformation-scale", type=float, default=1, help="display scale for the displacement view")
    args = parser.parse_args()
    if args.job is not None and (args.velocity is not None or args.reference_pressure is not None):
        parser.error("--job cannot be combined with new-job operating parameters")
    if args.show and args.validate_only:
        parser.error("--show cannot be combined with --validate-only")
    if not math.isfinite(args.timeout) or args.timeout <= 0:
        parser.error("--timeout must be a finite positive number")
    if not math.isfinite(args.deformation_scale) or args.deformation_scale < 0:
        parser.error("--deformation-scale must be finite and nonnegative")
    velocity = 1.5 if args.velocity is None else args.velocity
    pressure = 10 if args.reference_pressure is None else args.reference_pressure
    try:
        api = RomApi(args.server)
        manifest = api.get_run(args.job, velocity, pressure, args.timeout, report)
        datasets = fetch_datasets(api, manifest, report)
        if args.output is not None:
            write_datasets(args.output, datasets)
            report(f"Wrote VTK files to {args.output.resolve()}")
        fluid, solid, points = datasets
        print(json.dumps({
            "job_id": manifest["id"], "model_id": manifest["model_id"],
            "fluid_cells": fluid.GetNumberOfCells(), "solid_nodes": solid.GetNumberOfPoints(),
            "solid_cells": solid.GetNumberOfCells(), "integration_points": points.GetNumberOfPoints(),
            "fluid_pressure_range_pa": fluid.GetCellData().GetScalars().GetRange(),
            "max_displacement_mm": solid.GetPointData().GetScalars().GetRange()[1],
            "max_von_mises_mpa": points.GetPointData().GetScalars().GetRange()[1],
        }, ensure_ascii=False), flush=True)
        if args.show or (args.output is None and not args.validate_only):
            from vtk_view import show

            show(datasets, manifest, args.deformation_scale)
    except (HTTPException, KeyError, OSError, TypeError, ValueError) as error:
        report(f"ROM VTK client: {error}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
