"""Native VTK views for an already loaded ROM job."""

import numpy as np
import vtkmodules.vtkRenderingOpenGL2  # Registers the OpenGL implementation.
from vtkmodules.util.numpy_support import vtk_to_numpy
from vtkmodules.vtkCommonDataModel import VTK_TETRA, VTK_WEDGE, vtkBoundingBox, vtkDataObject, vtkPolyData
from vtkmodules.vtkFiltersGeneral import vtkWarpVector
from vtkmodules.vtkFiltersGeometry import vtkDataSetSurfaceFilter
from vtkmodules.vtkInteractionStyle import vtkInteractorStyleTrackballCamera
from vtkmodules.vtkRenderingAnnotation import vtkScalarBarActor
from vtkmodules.vtkRenderingCore import (
    vtkActor, vtkColorTransferFunction, vtkPolyDataMapper, vtkRenderer, vtkRenderWindow,
    vtkRenderWindowInteractor, vtkTextActor,
)

from rom_vtk import (
    DISPLACEMENT_SCALAR, DISPLACEMENT_VECTOR, FLUID_SCALAR, IP_SCALAR, SOLID_SCALAR,
    STRAIN_COLUMNS, STRESS_COLUMNS, vtk_array, vtk_cells,
)


FACES = {
    VTK_TETRA: ((0, 2, 1), (0, 1, 3), (1, 2, 3), (2, 0, 3)),
    VTK_WEDGE: ((0, 2, 1), (3, 4, 5), (0, 1, 4, 3), (1, 2, 5, 4), (2, 0, 3, 5)),
}
PALETTE = ((0.12, 0.20, 0.56), (0.04, 0.56, 0.70), (0.22, 0.78, 0.57), (0.99, 0.86, 0.31))
DIVERGING = ((0.14, 0.42, 0.83), (0.93, 0.94, 0.92), (0.84, 0.24, 0.21))
IP_MODES = (
    (IP_SCALAR, "Von Mises (MPa)"),
    *((name, f"{name.removesuffix('_MPa')} (MPa)") for name in STRESS_COLUMNS),
    *((name, f"{name} (1)") for name in STRAIN_COLUMNS),
)


def folded_surface(grid):
    """Extract exterior triangles with the same folded-wedge rule as the browser viewer."""
    offsets = vtk_to_numpy(grid.GetCells().GetOffsetsArray()).tolist()
    connectivity = vtk_to_numpy(grid.GetCells().GetConnectivityArray()).tolist()
    types = vtk_to_numpy(grid.GetCellTypesArray())
    boundary = {}
    for owner, cell_type in enumerate(types):
        nodes = connectivity[offsets[owner]:offsets[owner + 1]]
        for face in FACES[cell_type]:
            corners = tuple(dict.fromkeys(nodes[index] for index in face))
            if len(corners) < 3:
                continue
            key = tuple(sorted(corners))
            if boundary.pop(key, None) is None:
                boundary[key] = (corners, owner)

    triangles, owners = [], []
    for corners, owner in boundary.values():
        for index in range(1, len(corners) - 1):
            triangles.append((corners[0], corners[index], corners[index + 1]))
            owners.append(owner)
    triangles = np.asarray(triangles, dtype=np.int64).reshape(-1, 3)
    xyz = vtk_to_numpy(grid.GetPoints().GetData())[triangles]
    normal = np.cross(xyz[:, 1] - xyz[:, 0], xyz[:, 2] - xyz[:, 0])
    good = np.any(normal != 0, axis=1)
    triangles = triangles[good]
    owners = np.asarray(owners, dtype=np.int64)[good]
    if not len(triangles):
        raise ValueError("solid mesh has no nondegenerate exterior faces")

    surface = vtkPolyData()
    surface.SetPoints(grid.GetPoints())
    surface.SetPolys(vtk_cells(3 * np.arange(len(triangles) + 1), triangles.ravel()))
    surface.GetPointData().ShallowCopy(grid.GetPointData())
    cell_data = grid.GetCellData()
    for index in range(cell_data.GetNumberOfArrays()):
        data = cell_data.GetArray(index)
        surface.GetCellData().AddArray(vtk_array(data.GetName(), vtk_to_numpy(data)[owners]))
    return surface


def label(text, x, y, size, color):
    actor = vtkTextActor()
    actor.SetInput(text)
    actor.GetPositionCoordinate().SetCoordinateSystemToNormalizedViewport()
    actor.SetPosition(x, y)
    style = actor.GetTextProperty()
    style.SetFontFamilyToArial()
    style.SetFontSize(size)
    style.SetColor(color)
    return actor


class Panel:
    def __init__(self, window, index, title, hint):
        self.renderer = vtkRenderer()
        self.renderer.SetViewport(index / 3 + 0.001, 0.0, (index + 1) / 3 - 0.001, 1.0)
        self.renderer.SetBackground(0.07, 0.10, 0.14)
        self.renderer.SetBackground2(0.11, 0.17, 0.23)
        self.renderer.GradientBackgroundOn()
        window.AddRenderer(self.renderer)

        self.mapper = vtkPolyDataMapper()
        self.mapper.SetColorModeToMapScalars()
        self.mapper.UseLookupTableScalarRangeOn()
        self.actor = vtkActor()
        self.actor.SetMapper(self.mapper)
        self.renderer.AddActor(self.actor)

        self.legend = vtkScalarBarActor()
        self.legend.SetOrientationToHorizontal()
        self.legend.SetPosition(0.09, 0.07)
        self.legend.SetWidth(0.82)
        self.legend.SetHeight(0.105)
        self.legend.SetLabelFormat("%.4g")
        self.legend.SetNumberOfLabels(4)
        for style in (self.legend.GetLabelTextProperty(), self.legend.GetTitleTextProperty()):
            style.SetFontFamilyToArial()
            style.SetColor(0.88, 0.92, 0.96)
            style.BoldOff()
            style.ItalicOff()
            style.ShadowOff()
        self.renderer.AddActor2D(self.legend)
        self.renderer.AddActor2D(label(title, 0.06, 0.935, 22, (0.92, 0.95, 0.99)))
        self.hint = label(hint, 0.06, 0.89, 14, (0.63, 0.72, 0.80))
        self.renderer.AddActor2D(self.hint)

    def select(self, dataset, name, title, *, cell=False, diverging=False, from_zero=False):
        if cell:
            self.mapper.SetScalarModeToUseCellFieldData()
            attributes = dataset.GetCellData()
        else:
            self.mapper.SetScalarModeToUsePointFieldData()
            attributes = dataset.GetPointData()
        low, high = attributes.GetArray(name).GetRange()
        if diverging:
            high = max(abs(high), abs(low))
            low = -high
        elif from_zero:
            low = 0.0
        if high == low:
            delta = max(abs(high) * 1e-6, 1e-12)
            low, high = low - delta, high + delta
        lut = vtkColorTransferFunction()
        colors = DIVERGING if diverging else PALETTE
        for index, rgb in enumerate(colors):
            lut.AddRGBPoint(low + (high - low) * index / (len(colors) - 1), *rgb)
        self.mapper.SelectColorArray(name)
        self.mapper.SetLookupTable(lut)
        self.legend.SetLookupTable(lut)
        self.legend.SetTitle(title)


class RomViewer:
    def __init__(self, datasets, manifest, deformation_scale):
        self.window = vtkRenderWindow()
        self.window.SetSize(1380, 650)
        self.window.SetMultiSamples(4)
        parameters = manifest["parameters"]
        v, p = (float(parameters[key]) for key in ("velocity_m_s", "reference_pressure_mpa"))
        self.window.SetWindowName(f"ROM | {v:g} m/s | {p:g} MPa | {manifest['id']}")

        self.fluid = Panel(self.window, 0, "Fluid", "Relative pressure  |  R resets the view")
        self.solid = Panel(self.window, 1, "Structure", "1  Element max Von Mises   2  Displacement")
        self.ip = Panel(self.window, 2, "Integration points", "[ / ]  Cycle Von Mises, stress and strain")
        self.ip_index = 0
        self.ip_data = datasets[2]

        fluid_surface = vtkDataSetSurfaceFilter()
        fluid_surface.SetInputData(datasets[0])
        fluid_surface.Update()
        self.fluid.mapper.SetInputConnection(fluid_surface.GetOutputPort())
        self.fluid.actor.SetScale(1_000)
        self.fluid.select(datasets[0], FLUID_SCALAR, "Relative pressure (Pa)", cell=True)

        self.solid_volume = datasets[1]
        self.solid_data = folded_surface(datasets[1])
        self.warp = vtkWarpVector()
        self.warp.SetInputData(self.solid_data)
        self.warp.SetInputArrayToProcess(0, 0, 0, vtkDataObject.FIELD_ASSOCIATION_POINTS, DISPLACEMENT_VECTOR)
        self.warp.SetScaleFactor(deformation_scale)
        self.deformation_scale = deformation_scale
        self.select_solid(False)

        self.ip.mapper.SetInputData(self.ip_data)
        self.ip.actor.GetProperty().SetPointSize(2.5)
        self.ip.actor.GetProperty().LightingOff()
        self.select_ip(0)

        self.camera = self.solid.renderer.GetActiveCamera()
        self.fluid.renderer.SetActiveCamera(self.camera)
        self.ip.renderer.SetActiveCamera(self.camera)
        self.reset_camera()
        self.window.AddObserver("StartEvent", self.update_clipping)

        self.interactor = vtkRenderWindowInteractor()
        self.style = vtkInteractorStyleTrackballCamera()
        self.style.AutoAdjustCameraClippingRangeOff()
        self.style.AddObserver("CharEvent", self.key)
        self.interactor.SetInteractorStyle(self.style)
        self.interactor.SetRenderWindow(self.window)

    def bounds(self):
        box = vtkBoundingBox()
        for panel in (self.fluid, self.solid, self.ip):
            box.AddBounds(panel.actor.GetBounds())
        bounds = [0.0] * 6
        box.GetBounds(bounds)
        return bounds

    def update_clipping(self, *_):
        self.solid.renderer.ResetCameraClippingRange(self.bounds())

    def reset_camera(self):
        self.camera.SetFocalPoint(0, 0, 0)
        self.camera.SetPosition(1.0, -2.4, 0.9)
        self.camera.SetViewUp(0, 0, 1)
        self.camera.ParallelProjectionOn()
        self.solid.renderer.ResetCamera(self.bounds())
        self.camera.Zoom(0.82)

    def select_solid(self, show_displacement):
        if show_displacement:
            self.solid.mapper.SetInputConnection(self.warp.GetOutputPort())
            self.solid.select(self.solid_volume, DISPLACEMENT_SCALAR, "Displacement magnitude (mm)", from_zero=True)
            self.solid.hint.SetInput(f"1  Element max Von Mises   2  Displacement   |   Warp {self.deformation_scale:g}x")
        else:
            self.solid.mapper.SetInputData(self.solid_data)
            self.solid.select(self.solid_volume, SOLID_SCALAR, "Element max Von Mises (MPa)", cell=True, from_zero=True)
            self.solid.hint.SetInput("1  Element max Von Mises   2  Displacement")

    def select_ip(self, step):
        self.ip_index = (self.ip_index + step) % len(IP_MODES)
        name, title = IP_MODES[self.ip_index]
        self.ip.select(self.ip_data, name, title, diverging=self.ip_index != 0, from_zero=self.ip_index == 0)

    def key(self, *_):
        key = (self.interactor.GetKeySym() or "").lower()
        if key in {"1", "2"}:
            self.select_solid(key == "2")
        elif key in {"bracketleft", "bracketright"}:
            self.select_ip(1 if key == "bracketright" else -1)
        elif key == "r":
            self.reset_camera()
        else:
            self.style.OnChar()
            return
        self.window.Render()


def show(datasets, manifest, deformation_scale):
    viewer = RomViewer(datasets, manifest, deformation_scale)
    viewer.interactor.Initialize()
    viewer.window.Render()
    viewer.interactor.Start()
