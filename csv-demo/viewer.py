"""Read synthetic pipe meshes and steady fields from CSV and display with VTK."""

from __future__ import annotations

import argparse
import csv
from dataclasses import dataclass
import json
import math
from pathlib import Path
import sys


@dataclass
class Surface:
    points: list[tuple[float, float, float]]
    stations: list[int]
    angles: list[float]
    values: list[float]
    triangles: list[tuple[int, int, int]]
    field: str


@dataclass
class Dataset:
    metadata: dict[str, str]
    centers: list[tuple[float, float, float]]
    distances: list[float]
    inner: Surface
    outer: Surface

    def summary(self) -> dict:
        return {
            "pipe_id": self.metadata["pipe_id"],
            "source": self.metadata["source"],
            "regime": self.metadata["regime"],
            "stations": len(self.centers),
            "length_m": self.distances[-1],
            "inner_points": len(self.inner.points),
            "outer_points": len(self.outer.points),
            "triangles_per_surface": len(self.outer.triangles),
            "pressure_kPa": [min(self.inner.values), max(self.inner.values)],
            "stress_MPa": [min(self.outer.values), max(self.outer.values)],
        }


def read_rows(path: Path, required: list[str]) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        missing = set(required) - set(reader.fieldnames or [])
        if missing:
            raise ValueError(f"{path.name}: missing columns {sorted(missing)}")
        rows = []
        for number, row in enumerate(reader, start=2):
            if None in row or any(row.get(key) in (None, "") for key in required):
                raise ValueError(f"{path.name}:{number}: incomplete or malformed CSV row")
            rows.append(row)
    if not rows:
        raise ValueError(f"{path.name}: no data rows")
    return rows


def number(text: str) -> float:
    value = float(text)
    if not math.isfinite(value):
        raise ValueError(f"Non-finite number: {text!r}")
    return value


def load_dataset(directory: Path) -> Dataset:
    required = ["pipe_id", "case_id", "source", "regime", "length_unit", "pressure_unit",
                "stress_unit", "inner_radius_m", "outer_radius_m", "stations", "ring_samples"]
    metadata_rows = read_rows(directory / "metadata.csv", required)
    if len(metadata_rows) != 1:
        raise ValueError("metadata.csv: expected one pipe/case record")
    metadata = metadata_rows[0]
    if (metadata["length_unit"], metadata["pressure_unit"], metadata["stress_unit"]) != ("m", "kPa", "MPa"):
        raise ValueError("Expected explicit units m, kPa, MPa; convert other units before viewing")
    if metadata["regime"] != "steady":
        raise ValueError("This viewer expects one steady load case")
    stations, ring = int(metadata["stations"]), int(metadata["ring_samples"])
    inner_radius = number(metadata["inner_radius_m"])
    outer_radius = number(metadata["outer_radius_m"])
    if stations < 2 or ring < 8 or not 0 < inner_radius < outer_radius:
        raise ValueError("Invalid station count, ring sample count, or inner/outer radius")
    center_rows = read_rows(directory / "centerline.csv", ["station_id", "s_m", "x_m", "y_m", "z_m"])
    center_rows.sort(key=lambda row: int(row["station_id"]))
    if [int(row["station_id"]) for row in center_rows] != list(range(stations)):
        raise ValueError("centerline.csv: station IDs must be unique and contiguous from 0")
    centers = [tuple(number(row[key]) for key in ("x_m", "y_m", "z_m")) for row in center_rows]
    distances = [number(row["s_m"]) for row in center_rows]
    if abs(distances[0]) > 1e-7 or any(b <= a for a, b in zip(distances, distances[1:])):
        raise ValueError("centerline.csv: s_m must start at 0 and strictly increase")

    surfaces = {}
    for region, field, radius in [("inner", "pressure_kPa", inner_radius), ("outer", "stress_MPa", outer_radius)]:
        rows = read_rows(directory / f"{region}_points.csv", ["point_id", "station_id", "theta_deg", "x_m", "y_m", "z_m", field])
        rows.sort(key=lambda row: int(row["point_id"]))
        if [int(row["point_id"]) for row in rows] != list(range(stations * ring)):
            raise ValueError(f"{region}_points.csv: point IDs/count do not match metadata")
        points, station_ids, angles, values = [], [], [], []
        for point_id, row in enumerate(rows):
            station = int(row["station_id"])
            angle = number(row["theta_deg"])
            if station != point_id // ring or abs(angle - point_id % ring * 360 / ring) > 1e-5:
                raise ValueError(f"{region} point {point_id}: expected station-major uniform ring ordering")
            point = tuple(number(row[key]) for key in ("x_m", "y_m", "z_m"))
            if abs(math.dist(point, centers[station]) - radius) > 1e-5:
                raise ValueError(f"{region} point {point_id}: distance to center does not match radius")
            points.append(point)
            station_ids.append(station)
            angles.append(angle)
            values.append(number(row[field]))
        surfaces[region] = Surface(points, station_ids, angles, values, [], field)

    triangle_rows = read_rows(directory / "triangles.csv", ["region", "cell_id", "p0", "p1", "p2"])
    seen = {"inner": set(), "outer": set()}
    for row in triangle_rows:
        region = row["region"]
        if region not in surfaces:
            raise ValueError(f"triangles.csv: unknown region {region!r}")
        cell_id = int(row["cell_id"])
        if cell_id in seen[region]:
            raise ValueError(f"triangles.csv: duplicate {region} cell {cell_id}")
        seen[region].add(cell_id)
        triangle = tuple(int(row[key]) for key in ("p0", "p1", "p2"))
        surface = surfaces[region]
        if len(set(triangle)) != 3 or any(p < 0 or p >= len(surface.points) for p in triangle):
            raise ValueError(f"triangles.csv: invalid {region} cell {cell_id}")
        a, b, c = (surface.points[p] for p in triangle)
        ab = tuple(y - x for x, y in zip(a, b))
        ac = tuple(y - x for x, y in zip(a, c))
        cross = (ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0])
        if sum(v * v for v in cross) < 1e-20:
            raise ValueError(f"triangles.csv: degenerate {region} cell {cell_id}")
        surface.triangles.append(triangle)
    expected = 2 * (stations - 1) * ring
    for region in surfaces:
        if seen[region] != set(range(expected)):
            raise ValueError(f"triangles.csv: {region} triangle IDs/count do not match metadata")
    return Dataset(metadata, centers, distances, surfaces["inner"], surfaces["outer"])


def angle_of_triangle(surface: Surface, triangle: tuple[int, int, int]) -> float:
    angles = [math.radians(surface.angles[p]) for p in triangle]
    return math.degrees(math.atan2(sum(math.sin(a) for a in angles), sum(math.cos(a) for a in angles))) % 360


class PipeViewer:
    def __init__(self, dataset: Dataset, directory: Path, view: str) -> None:
        import vtk

        self.vtk = vtk
        self.dataset = dataset
        self.directory = directory
        self.mode = view
        self.renderer = vtk.vtkRenderer()
        self.renderer.SetBackground(0.025, 0.045, 0.075)
        self.renderer.SetBackground2(0.10, 0.16, 0.22)
        self.renderer.GradientBackgroundOn()
        self.window = vtk.vtkRenderWindow()
        self.window.AddRenderer(self.renderer)
        self.window.SetSize(1280, 820)
        self.window.SetMultiSamples(8)
        self.interactor = vtk.vtkRenderWindowInteractor()
        self.interactor.SetRenderWindow(self.window)
        self.style = vtk.vtkInteractorStyleTrackballCamera()
        self.interactor.SetInteractorStyle(self.style)
        self.outer = self.make_actor(dataset.outer, False)
        self.inner = self.make_actor(dataset.inner, True)
        self.outer_rims = self.make_rims(False)
        self.inner_rims = self.make_rims(True)
        for actor in (self.outer, self.inner, self.outer_rims, self.inner_rims):
            self.renderer.AddActor(actor)
        self.title = self.text("CSV / PIPE FIELD VIEWER", 23, True)
        self.subtitle = self.text(f"{dataset.metadata['pipe_id']}  |  STEADY  |  {dataset.metadata['source'].upper()}", 12)
        self.stress_tab = self.text("  1  OUTER / STRESS  ", 15, True)
        self.pressure_tab = self.text("  2  INNER / PRESSURE  ", 15, True)
        self.information = self.text("", 14)
        self.help = self.text("Click tabs or press 1 / 2    |    Mouse: rotate / pan / zoom    |    R: reset    S: save PNG", 12)
        self.scalar_bar = vtk.vtkScalarBarActor()
        self.scalar_bar.SetNumberOfLabels(6)
        self.scalar_bar.SetLabelFormat("%.1f")
        self.scalar_bar.SetPosition(0.83, 0.19)
        self.scalar_bar.SetWidth(0.13)
        self.scalar_bar.SetHeight(0.57)
        self.scalar_bar.UnconstrainedFontSizeOn()
        for prop in (self.scalar_bar.GetTitleTextProperty(), self.scalar_bar.GetLabelTextProperty()):
            prop.SetColor(0.87, 0.93, 0.97)
            prop.SetFontFamilyToArial()
            prop.SetShadow(False)
            prop.SetBold(False)
            prop.SetItalic(False)
        self.scalar_bar.GetTitleTextProperty().SetFontSize(16)
        self.scalar_bar.GetLabelTextProperty().SetFontSize(13)
        self.renderer.AddActor2D(self.scalar_bar)
        self.style.AddObserver("LeftButtonPressEvent", self.on_click)
        self.interactor.AddObserver("KeyPressEvent", self.on_key)
        self.window.AddObserver("WindowResizeEvent", lambda *_: self.layout())
        self.set_mode(view, render=False)
        camera = self.renderer.GetActiveCamera()
        camera.SetPosition(12, 8, 17)
        camera.SetFocalPoint(4, 2, 0.5)
        camera.SetViewUp(0, 1, 0)
        self.reset_camera()
        self.layout()

    def text(self, value: str, size: int, bold: bool = False):
        actor = self.vtk.vtkTextActor()
        actor.SetInput(value)
        prop = actor.GetTextProperty()
        prop.SetFontFamilyToArial()
        prop.SetFontSize(size)
        prop.SetBold(bold)
        prop.SetColor(0.83, 0.91, 0.97)
        prop.SetShadow(False)
        self.renderer.AddActor2D(actor)
        return actor

    def make_actor(self, surface: Surface, cutaway: bool):
        vtk = self.vtk
        points = vtk.vtkPoints()
        points.SetDataTypeToDouble()
        values = vtk.vtkDoubleArray()
        values.SetName(surface.field)
        for point, value in zip(surface.points, surface.values):
            points.InsertNextPoint(*point)
            values.InsertNextValue(value)
        cells = vtk.vtkCellArray()
        for triangle in surface.triangles:
            if cutaway and not 60 <= angle_of_triangle(surface, triangle) <= 300:
                continue
            cells.InsertNextCell(3, triangle)
        poly = vtk.vtkPolyData()
        poly.SetPoints(points)
        poly.SetPolys(cells)
        poly.GetPointData().SetScalars(values)
        normals = vtk.vtkPolyDataNormals()
        normals.SetInputData(poly)
        normals.SplittingOff()
        normals.ConsistencyOn()
        normals.AutoOrientNormalsOff()
        mapper = vtk.vtkPolyDataMapper()
        mapper.SetInputConnection(normals.GetOutputPort())
        mapper.SetScalarModeToUsePointData()
        mapper.SetColorModeToMapScalars()
        lower, upper = min(surface.values), max(surface.values)
        if lower == upper:
            lower, upper = lower - 1, upper + 1
        lut = vtk.vtkColorTransferFunction()
        for fraction, rgb in [(0, (0.12, 0.28, 0.80)), (.25, (0.07, 0.73, 0.83)), (.5, (0.23, 0.82, 0.48)), (.75, (0.99, 0.80, 0.18)), (1, (0.92, 0.18, 0.15))]:
            lut.AddRGBPoint(lower + fraction * (upper - lower), *rgb)
        mapper.SetLookupTable(lut)
        mapper.SetScalarRange(lower, upper)
        mapper.UseLookupTableScalarRangeOn()
        actor = vtk.vtkActor()
        actor.SetMapper(mapper)
        actor.GetProperty().SetInterpolationToPhong()
        actor.GetProperty().SetAmbient(0.23)
        actor.GetProperty().SetDiffuse(0.78)
        actor.GetProperty().SetSpecular(0.25)
        actor.GetProperty().SetSpecularPower(35)
        return actor

    def make_rims(self, cutaway: bool):
        vtk = self.vtk
        ring = int(self.dataset.metadata["ring_samples"])
        stations = len(self.dataset.centers)
        points, cells = vtk.vtkPoints(), vtk.vtkCellArray()

        def quad(vertices):
            indices = [points.InsertNextPoint(*point) for point in vertices]
            cells.InsertNextCell(4, indices)

        inner, outer = self.dataset.inner.points, self.dataset.outer.points
        for station in (0, stations - 1):
            for j in range(ring):
                angle = (j + .5) * 360 / ring
                if cutaway and not 60 <= angle <= 300:
                    continue
                a, b = station * ring + j, station * ring + (j + 1) % ring
                quad([inner[a], outer[a], outer[b], inner[b]])
        if cutaway:
            for j in (round(ring / 6), round(ring * 5 / 6)):
                for station in range(stations - 1):
                    a, b = station * ring + j, (station + 1) * ring + j
                    quad([inner[a], inner[b], outer[b], outer[a]])
        poly = vtk.vtkPolyData()
        poly.SetPoints(points)
        poly.SetPolys(cells)
        mapper = vtk.vtkPolyDataMapper()
        mapper.SetInputData(poly)
        actor = vtk.vtkActor()
        actor.SetMapper(mapper)
        actor.GetProperty().SetColor(.48, .59, .65)
        actor.GetProperty().SetAmbient(.5)
        return actor

    def layout(self) -> None:
        _, height = self.window.GetSize()
        self.title.SetPosition(27, height - 43)
        self.subtitle.SetPosition(28, height - 66)
        self.stress_tab.SetPosition(28, height - 111)
        self.pressure_tab.SetPosition(250, height - 111)
        self.information.SetPosition(28, 58)
        self.help.SetPosition(28, 21)
        self.tab_y = (height - 117, height - 82)

    def set_mode(self, mode: str, render: bool = True) -> None:
        self.mode = mode
        is_outer = mode == "stress"
        self.outer.SetVisibility(is_outer)
        self.outer_rims.SetVisibility(is_outer)
        self.inner.SetVisibility(not is_outer)
        self.inner_rims.SetVisibility(not is_outer)
        actor = self.outer if is_outer else self.inner
        label, unit = ("OUTER / Stress", "MPa") if is_outer else ("INNER / Pressure", "kPa")
        surface = self.dataset.outer if is_outer else self.dataset.inner
        self.window.SetWindowName(f"CSV Pipe Fields - {label}")
        self.scalar_bar.SetLookupTable(actor.GetMapper().GetLookupTable())
        self.scalar_bar.SetTitle(f"{'Stress' if is_outer else 'Pressure'}\n({unit})")
        self.information.SetInput(
            f"{label}   |   MIN {min(surface.values):.2f}   MAX {max(surface.values):.2f} {unit}\n"
            f"Read from {'outer_points.csv' if is_outer else 'inner_points.csv'}   |   Synthetic steady data"
        )
        for tab, selected in [(self.stress_tab, is_outer), (self.pressure_tab, not is_outer)]:
            prop = tab.GetTextProperty()
            prop.SetBackgroundColor(*((.08, .29, .32) if selected else (.07, .12, .17)))
            prop.SetBackgroundOpacity(1)
            prop.SetColor(*((.47, .94, .84) if selected else (.62, .72, .79)))
            prop.SetFrame(True)
            prop.SetFrameColor(*((.32, .75, .70) if selected else (.19, .29, .36)))
        if render:
            self.window.Render()

    def reset_camera(self) -> None:
        self.renderer.ResetCamera(self.outer.GetBounds())
        self.renderer.GetActiveCamera().Zoom(1.12)
        self.renderer.ResetCameraClippingRange()

    def on_click(self, *_args) -> None:
        x, y = self.interactor.GetEventPosition()
        if self.tab_y[0] <= y <= self.tab_y[1]:
            if 28 <= x <= 236:
                self.set_mode("stress")
                return
            if 250 <= x <= 495:
                self.set_mode("pressure")
                return
        self.style.OnLeftButtonDown()

    def on_key(self, *_args) -> None:
        key = self.interactor.GetKeySym().lower()
        if key in ("1", "2"):
            self.set_mode("stress" if key == "1" else "pressure")
        elif key == "r":
            self.reset_camera()
            self.window.Render()
        elif key == "s":
            self.save_screenshot(Path(__file__).resolve().parent / "screenshots" / f"{self.mode}.png")
        elif key in ("q", "escape"):
            self.interactor.TerminateApp()

    def save_screenshot(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.window.Render()
        capture = self.vtk.vtkWindowToImageFilter()
        capture.SetInput(self.window)
        capture.SetInputBufferTypeToRGB()
        capture.ReadFrontBufferOff()
        capture.Update()
        writer = self.vtk.vtkPNGWriter()
        writer.SetFileName(str(path))
        writer.SetInputConnection(capture.GetOutputPort())
        writer.Write()
        if writer.GetErrorCode() != 0:
            raise OSError(f"Could not write screenshot: {path}")
        print(f"Saved {path}", flush=True)

    def run(self, screenshot: Path | None = None) -> None:
        self.interactor.Initialize()
        self.window.Render()
        if screenshot:
            self.save_screenshot(screenshot)
        self.interactor.Start()
        self.window.Finalize()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path(__file__).resolve().parent / "data")
    parser.add_argument("--view", choices=("stress", "pressure"), default="stress")
    parser.add_argument("--validate-only", action="store_true", help="Validate the CSV package without opening a window")
    parser.add_argument("--screenshot", type=Path, help="Save the first rendered view as PNG, then stay interactive")
    args = parser.parse_args()
    try:
        dataset = load_dataset(args.data)
        print(json.dumps(dataset.summary(), ensure_ascii=False, indent=2), flush=True)
        if not args.validate_only:
            PipeViewer(dataset, args.data, args.view).run(args.screenshot)
        return 0
    except (OSError, ValueError, KeyError, ImportError) as error:
        print(f"CSV viewer error: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
