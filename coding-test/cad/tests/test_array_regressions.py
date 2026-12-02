"""Array parameters, placements and displayed geometry must agree."""

import unittest
from tests import _path  # noqa: F401
import FreeCAD as App
from draftmake.make_wire import make_rectangle
from draftmake.make_array import make_ortho_array, make_polar_array, make_circular_array
from draftobjects.array import polar_placements, circ_placements
from draftfunctions.preview import begin_preview
from draftutils.utils import is_closed_edge


class TestArrayRegressions(unittest.TestCase):
    def setUp(self):
        self.doc = App.newDocument("array_regressions")
        self.base = make_rectangle(10, 5, doc=self.doc)

    def assertEmpty(self, array):
        self.assertEqual(array.Count, 0)
        self.assertEqual(array.PlacementList, [])
        self.assertEqual(array.Shape.Children, [])
        self.assertEqual(array.Shape.Area, 0)

    def test_populated_arrays_can_become_empty_and_populated_again(self):
        arrays = [
            (make_ortho_array(self.base, n_x=2, n_y=1, n_z=1, doc=self.doc), "NumberX"),
            (make_polar_array(self.base, number=2, doc=self.doc), "NumberPolar"),
            (make_circular_array(self.base, number=2, doc=self.doc), "NumberCircles"),
        ]
        for array, parameter in arrays:
            with self.subTest(parameter=parameter):
                setattr(array, parameter, 0)
                self.doc.recompute()
                self.assertEmpty(array)
                setattr(array, parameter, 2)
                self.doc.recompute()
                self.assertGreater(array.Count, 0)
                self.assertEqual(array.Count, len(array.PlacementList))
                self.assertEqual(array.Count, len(array.Shape.Children))

    def test_removing_the_base_clears_previous_derived_state(self):
        array = make_ortho_array(self.base, doc=self.doc)
        array.Base = None
        self.doc.recompute()
        self.assertEmpty(array)
        array.Base = self.base
        self.doc.recompute()
        self.assertGreater(array.Count, 0)

    def test_partial_polar_array_with_one_element_does_not_divide_by_zero(self):
        array = make_polar_array(self.base, number=1, angle=90, doc=self.doc)
        self.assertEqual(array.Count, 1)
        self.assertEqual(array.PlacementList[0].Base, self.base.Placement.Base)

    def test_clockwise_full_circle_has_no_duplicate_endpoint(self):
        placements = polar_placements(App.Placement(App.Vector(10, 0, 0), App.Rotation()),
                                      App.Vector(), -360, 4, App.Vector(0, 0, 1), None)
        for actual, expected in zip(placements, [(10, 0, 0), (0, -10, 0), (-10, 0, 0), (0, 10, 0)]):
            self.assertTrue(actual.Base.isEqual(App.Vector(expected), 1e-8))

    def test_circular_array_rotates_about_a_global_center_with_a_rotated_base(self):
        self.base.Placement = App.Placement(App.Vector(10, 20, 0), App.Rotation(App.Vector(0, 0, 1), 90))
        array = make_circular_array(self.base, r_distance=10, tan_distance=15,
                                    number=2, center=App.Vector(10, 20, 0), doc=self.doc)
        expected = [(10, 20, 0), (0, 20, 0), (10, 10, 0), (20, 20, 0), (10, 30, 0)]
        self.assertEqual(array.Count, len(expected))
        for placement, position in zip(array.PlacementList, expected):
            self.assertTrue(placement.Base.isEqual(App.Vector(position), 1e-8))
        self.assertTrue(array.Shape.Children[2].Points[1].isEqual(App.Vector(0, 10, 0), 1e-8))

    def test_circular_array_supports_a_non_vertical_axis(self):
        placements = circ_placements(App.Placement(App.Vector(10, 20, 30), App.Rotation()),
                                     10, 15, App.Vector(1, 0, 0), App.Vector(10, 20, 30), 2, 1)
        expected = [(10, 20, 40), (10, 10, 30), (10, 20, 20), (10, 30, 30)]
        for placement, position in zip(placements[1:], expected):
            self.assertTrue(placement.Base.isEqual(App.Vector(position), 1e-8))

    def test_ring_radius_does_not_depend_on_the_base_offset(self):
        center = App.Vector(3, 4, 5)
        for offset in [App.Vector(10, 0, 0), App.Vector(-20, 7, 9)]:
            base = App.Placement(offset, App.Rotation(App.Vector(0, 0, 1), 30))
            placements = circ_placements(base, 10, 15, App.Vector(0, 0, 1), center, 3, 1)
            self.assertEqual(placements[0].Base, offset)
            for placement in placements[1:5]:
                self.assertAlmostEqual(placement.Base.sub(center).Length, 10)
                self.assertAlmostEqual(placement.Base.z, 5)
            for placement in placements[5:]:
                self.assertAlmostEqual(placement.Base.sub(center).Length, 20)
            self.assertEqual(len({tuple(round(v, 7) for v in p.Base) for p in placements[1:5]}), 4)

    def test_ring_copies_keep_the_base_orientation(self):
        base = App.Placement(App.Vector(10, 0, 0), App.Rotation(App.Vector(0, 0, 1), 90))
        placements = circ_placements(base, 10, 15, App.Vector(0, 0, 1), App.Vector(), 2, 1)
        self.assertTrue(placements[1].multVec(App.Vector(2, 0, 0)).isEqual(App.Vector(-10, 2, 0), 1e-8))
        self.assertTrue(placements[2].multVec(App.Vector(2, 0, 0)).isEqual(App.Vector(-2, -10, 0), 1e-8))

    def test_invalid_ring_spacing_is_rejected(self):
        for spacing in [0, -1, float("inf"), float("nan")]:
            with self.assertRaises(ValueError):
                circ_placements(App.Placement(), 10, spacing, App.Vector(0, 0, 1), App.Vector(), 2, 1)

    def test_array_and_base_edits_in_one_recompute_do_not_skip_geometry(self):
        array = make_ortho_array(self.base, n_x=2, n_y=1, n_z=1, doc=self.doc)
        self.base.Points = [App.Vector(0, 0, 0), App.Vector(2, 0, 0), App.Vector(2, 3, 0)]
        array.Placement.move(App.Vector(0, 0, 5))
        self.doc.recompute()
        self.assertAlmostEqual(array.Shape.Area, 6)
        self.assertAlmostEqual(array.Shape.BoundBox.ZMin, 5)

    def test_preview_of_array_and_base_updates_dependencies_and_cancels_cleanly(self):
        array = make_ortho_array(self.base, n_x=2, n_y=1, n_z=1, doc=self.doc)
        preview = begin_preview([self.base, array])
        preview.move(App.Vector(0, 0, 5))
        self.assertAlmostEqual(array.PlacementList[0].Base.z, 5)
        self.assertAlmostEqual(array.Shape.BoundBox.ZMin, 10)
        preview.cancel()
        self.assertAlmostEqual(array.Shape.BoundBox.ZMin, 0)
        self.doc.recompute()
        self.assertAlmostEqual(array.PlacementList[0].Base.z, 0)

    def test_preview_of_array_alone_commits_exactly_and_updates_nested_array(self):
        array = make_ortho_array(self.base, n_x=2, n_y=1, n_z=1, doc=self.doc)
        outer = make_ortho_array(array, n_x=2, n_y=1, n_z=1, doc=self.doc)
        preview = begin_preview(array)
        preview.move(App.Vector(0, 0, 5))
        shown = [tuple(p) for p in outer.Shape.Points]
        self.assertAlmostEqual(outer.Shape.BoundBox.ZMin, 5)
        preview.commit()
        self.assertEqual([tuple(p) for p in outer.Shape.Points], shown)
        self.doc.undo()
        self.assertAlmostEqual(outer.Shape.BoundBox.ZMin, 0)
        array.touch()
        self.doc.recompute()
        self.assertAlmostEqual(outer.Shape.BoundBox.ZMin, 0)

    def test_restored_arrays_clear_old_change_tracking_on_both_paths(self):
        array = make_ortho_array(self.base, doc=self.doc)
        array.Proxy.props_changed_store("Placement")
        array.Proxy.onDocumentRestored(array)
        self.assertFalse(hasattr(array.Proxy, "props_changed"))
        array.removeProperty("Count")
        array.removeProperty("PlacementList")
        array.Proxy.props_changed_store("Placement")
        array.Proxy.onDocumentRestored(array)
        self.assertEqual(array.Count, 4)
        self.assertEqual(len(array.PlacementList), 4)
        self.assertFalse(hasattr(array.Proxy, "props_changed"))

    def test_empty_wire_clears_old_geometry_and_open_wire_has_no_closing_edge(self):
        self.base.Closed = False
        self.assertFalse(is_closed_edge(3, self.base))
        self.base.Points = []
        self.doc.recompute()
        self.assertEqual(self.base.Shape.Points, [])
        self.assertEqual(self.base.Area, 0)
        self.assertEqual(float(self.base.Length), 0)
