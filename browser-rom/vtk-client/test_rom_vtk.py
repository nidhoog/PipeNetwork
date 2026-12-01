import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from vtkmodules.util.numpy_support import vtk_to_numpy
from vtkmodules.vtkCommonDataModel import VTK_TETRA, VTK_WEDGE
from vtkmodules.vtkIOXML import vtkXMLPolyDataReader, vtkXMLUnstructuredGridReader

from rom_api import RomApi, require_job_path
from rom_vtk import build_datasets, read_csv, read_mesh, write_datasets
from vtk_view import folded_surface


MESH = b"""*NODE
10,0,0,0
40,1,0,0
30,0,1,0
20,0,0,1
60,1,0,1
50,0,1,1
*ELEMENT, TYPE=C3D4
90,10,40,30,20
*ELEMENT, TYPE=C3D6
70,10,40,30,20,60,50
"""


def fixture():
    mesh = read_mesh(MESH)
    fields = {
        "fluid_pressure": b"cell_id,pressure\n70,24\n90,51\n",
        "displacement": (
            b"node_id,U1_mm,U2_mm,U3_mm\n"
            b"30,0,0,3\n20,0,2,0\n10,1,0,0\n50,0,5,0\n40,4,0,0\n60,0,0,6\n"
        ),
        "stress": (
            b"element_id,integration_point_id,S11_MPa,S22_MPa,S33_MPa,S12_MPa,S13_MPa,S23_MPa\n"
            b"70,2,78,0,0,0,0,0\n90,1,91,0,0,0,0,0\n70,1,71,0,0,0,0,0\n"
        ),
        "strain": (
            b"element_id,integration_point_id,E11,E22,E33,E12,E13,E23\n"
            b"90,1,0,0.091,0,0,0,0\n70,1,0,0.071,0,0,0,0\n70,2,0,0.078,0,0,0,0\n"
        ),
        "von_mises": (
            b"element_id,integration_point_id,von_mises_MPa\n70,1,71\n90,1,91\n70,2,78\n"
        ),
    }
    ip = b"element_id,integration_point_id,X_mm,Y_mm,Z_mm\n70,1,1,0,0\n70,2,2,0,0\n90,1,3,0,0\n"
    manifest = {
        "id": "test-job",
        "model_id": "test-model",
        "parameters": {"velocity_m_s": 1.5, "reference_pressure_mpa": 10},
    }
    return mesh, ip, fields, manifest


class DatasetTests(unittest.TestCase):
    def test_mesh_keeps_element_ids_and_wedge_connectivity(self):
        mesh = read_mesh(MESH)
        self.assertEqual(mesh.grid.GetCellType(0), VTK_TETRA)
        self.assertEqual(mesh.grid.GetCellType(1), VTK_WEDGE)
        self.assertEqual(mesh.cell_ids.tolist(), [90, 70])
        self.assertEqual(mesh.node_ids.tolist(), [10, 40, 30, 20, 60, 50])
        wedge = mesh.grid.GetCell(1).GetPointIds()
        self.assertEqual([wedge.GetId(i) for i in range(6)], [0, 1, 2, 3, 4, 5])

    def test_folded_surface_joins_the_shared_face_and_copies_cell_ids(self):
        mesh = read_mesh(b"""*NODE
10,0,0,0
40,1,0,0
30,0,1,0
20,0,0,1
50,0,1,1
70,0,0,-1
*ELEMENT, TYPE=C3D4
90,10,30,40,70
*ELEMENT, TYPE=C3D6
80,10,40,30,20,40,50
""")
        surface = folded_surface(mesh.grid)
        self.assertEqual(surface.GetNumberOfPolys(), 8)
        owners = vtk_to_numpy(surface.GetCellData().GetArray("element_id"))
        self.assertEqual(np.unique(owners, return_counts=True)[1].tolist(), [5, 3])

    def test_fields_use_solver_keys_and_native_associations(self):
        mesh, ip, fields, manifest = fixture()
        pressure, solid, points = build_datasets(mesh, mesh, ip, fields.__getitem__, manifest)
        np.testing.assert_array_equal(vtk_to_numpy(pressure.GetCellData().GetArray("pressure_Pa")), [51, 24])
        np.testing.assert_array_equal(vtk_to_numpy(solid.GetPointData().GetArray("displacement_mm")), [
            [1, 0, 0], [4, 0, 0], [0, 0, 3], [0, 2, 0], [0, 0, 6], [0, 5, 0],
        ])
        np.testing.assert_array_equal(
            vtk_to_numpy(solid.GetCellData().GetArray("element_max_von_mises_MPa")), [91, 78]
        )
        self.assertEqual(points.GetNumberOfVerts(), 3)
        np.testing.assert_array_equal(vtk_to_numpy(points.GetPointData().GetArray("S11_MPa")), [71, 78, 91])
        np.testing.assert_array_equal(vtk_to_numpy(points.GetPointData().GetArray("E22")), [0.071, 0.078, 0.091])
        np.testing.assert_array_equal(vtk_to_numpy(points.GetPointData().GetArray("von_mises_MPa")), [71, 78, 91])
        self.assertEqual(points.GetPoint(1), (2, 0, 0))

    def test_duplicate_result_key_is_rejected(self):
        mesh, ip, fields, manifest = fixture()
        fields["fluid_pressure"] = b"cell_id,pressure\n90,51\n90,24\n"
        with self.assertRaisesRegex(ValueError, "fluid_pressure.*duplicate"):
            build_datasets(mesh, mesh, ip, fields.__getitem__, manifest)

    def test_result_link_cannot_reference_another_job(self):
        with self.assertRaisesRegex(ValueError, "different resource"):
            require_job_path("/api/v1/runs/another/files/stress.csv", "selected", "/files/stress.csv")

    def test_manifest_cannot_relabel_job_parameters(self):
        status = (
            b'{"id":"selected","state":"succeeded","manifest_url":"/api/v1/runs/selected/manifest",'
            b'"parameters":{"velocity_m_s":1.5,"reference_pressure_mpa":10}}'
        )
        manifest = (
            b'{"id":"selected","schema_version":1,'
            b'"parameters":{"velocity_m_s":3.5,"reference_pressure_mpa":10}}'
        )
        api = RomApi("http://127.0.0.1:8766")
        with patch.object(api, "read", side_effect=[status, manifest]):
            with self.assertRaisesRegex(ValueError, "parameters do not match"):
                api.get_run("selected", None, None, 5, lambda _: None)

    def test_nonfinite_field_and_fractional_id_are_rejected(self):
        for row in [b"1,nan", b"1.2,2"]:
            with self.subTest(row=row), self.assertRaises(ValueError):
                read_csv(b"cell_id,pressure\n" + row + b"\n", ("cell_id", "pressure"), 1)

    def test_vtk_xml_roundtrip(self):
        mesh, ip, fields, manifest = fixture()
        datasets = build_datasets(mesh, mesh, ip, fields.__getitem__, manifest)
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "export"
            write_datasets(output, datasets)
            for file, reader_type, number in (
                ("fluid.vtu", vtkXMLUnstructuredGridReader, 2),
                ("solid.vtu", vtkXMLUnstructuredGridReader, 2),
                ("integration-points.vtp", vtkXMLPolyDataReader, 3),
            ):
                reader = reader_type()
                reader.SetFileName(str(output / file))
                reader.Update()
                data = reader.GetOutput()
                self.assertEqual(data.GetNumberOfCells(), number)
                self.assertEqual(data.GetFieldData().GetAbstractArray("job_id").GetValue(0), "test-job")


if __name__ == "__main__":
    unittest.main()
