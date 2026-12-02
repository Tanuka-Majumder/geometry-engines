"""Preview updates are replacements, including when the operation changes."""

import unittest
from tests import _path  # noqa: F401
import FreeCAD as App
from draftfunctions.preview import begin_preview
from draftmake.make_wire import make_rectangle


class TestPreviewUpdates(unittest.TestCase):
    def setUp(self):
        self.doc = App.newDocument("preview_updates")
        self.wire = make_rectangle(10, 5, doc=self.doc)
        self.wire.Placement = App.Placement(App.Vector(10, 20, 0), App.Rotation(App.Vector(0, 0, 1), 90))
        self.doc.recompute()

    def test_moves_replace_previous_moves_and_zero_restores_the_start(self):
        preview = begin_preview(self.wire)
        for distance in [5, -3, 0, 8]:
            preview.move(App.Vector(distance, 0, 0))
            self.assertEqual(self.wire.Placement.Base, App.Vector(10 + distance, 20, 0))
        preview.cancel()

    def test_rotation_uses_a_global_center_on_an_already_rotated_object(self):
        preview = begin_preview(self.wire)
        preview.move(App.Vector(100, 0, 0))
        preview.rotate(90, App.Vector(10, 10, 0))
        self.assertTrue(self.wire.Shape.Points[0].isEqual(App.Vector(0, 10, 0), 1e-8))
        self.assertTrue(self.wire.Shape.Points[1].isEqual(App.Vector(-10, 10, 0), 1e-8))
        preview.rotate(0)
        self.assertTrue(self.wire.Placement.Base.isEqual(App.Vector(10, 20, 0), 1e-8))
        preview.cancel()

    def test_scaling_and_moving_replace_each_other(self):
        preview = begin_preview(self.wire)
        preview.scale(App.Vector(2, 3, 1), App.Vector(10, 20, 0))
        self.assertAlmostEqual(self.wire.Area, 300)
        self.assertTrue(self.wire.Shape.Points[1].isEqual(App.Vector(10, 50, 0), 1e-8))
        preview.scale(App.Vector(1, 2, 1), App.Vector(10, 20, 0))
        self.assertAlmostEqual(self.wire.Area, 100)
        preview.move(App.Vector(1, 0, 0))
        self.assertAlmostEqual(self.wire.Area, 50)
        self.assertEqual(self.wire.Placement.Base, App.Vector(11, 20, 0))
        preview.cancel()

    def test_group_and_list_of_group_expand_once(self):
        group = self.doc.addObject("App::DocumentObjectGroup", "Group")
        nested = self.doc.addObject("App::DocumentObjectGroup", "Nested")
        nested.addObject(self.wire)
        group.addObject(nested)
        for selection in [group, [group], [group, self.wire]]:
            preview = begin_preview(selection)
            preview.move(App.Vector(5, 0, 0))
            self.assertEqual(self.wire.Placement.Base, App.Vector(15, 20, 0))
            self.assertTrue(group.Placement.isIdentity())
            preview.cancel()

    def test_mixed_documents_are_rejected_before_any_change(self):
        other_doc = App.newDocument("other")
        other = make_rectangle(2, 2, doc=other_doc)
        with self.assertRaises(ValueError):
            begin_preview([self.wire, other])
        self.assertTrue(other.Placement.isIdentity())

    def test_empty_group_is_not_a_preview_selection(self):
        group = self.doc.addObject("App::DocumentObjectGroup", "Empty")
        with self.assertRaises(ValueError):
            begin_preview(group)
