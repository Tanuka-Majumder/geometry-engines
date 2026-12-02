"""A preview owns one transaction over the whole affected document."""

import unittest
from unittest.mock import patch
from tests import _path  # noqa: F401
import FreeCAD as App
from draftfunctions.preview import begin_preview
from draftmake.make_wire import make_rectangle
from draftmake.make_array import make_ortho_array


def state(doc):
    result = []
    for obj in doc.Objects:
        result.append((obj.Name, tuple(obj.Placement.Base), tuple(obj.Placement.Rotation.Q),
                       [tuple(point) for point in obj.Shape.Points] if obj.Shape else [],
                       getattr(obj, "Count", None),
                       [(tuple(p.Base), tuple(p.Rotation.Q)) for p in getattr(obj, "PlacementList", [])],
                       [tuple(p) for p in getattr(obj, "Points", [])],
                       getattr(obj, "Area", None), obj.isTouched))
    return result


class TestPreviewTransactions(unittest.TestCase):
    def setUp(self):
        self.doc = App.newDocument("preview_transactions")
        self.base = make_rectangle(10, 5, doc=self.doc)
        self.array = make_ortho_array(self.base, n_x=2, n_y=1, n_z=1, doc=self.doc)
        self.outer = make_ortho_array(self.array, n_x=2, n_y=1, n_z=1, doc=self.doc)

    def test_commit_is_exactly_the_preview_and_undo_redo_restores_both_states(self):
        original = state(self.doc)
        preview = begin_preview(self.base, "Move base")
        preview.move(App.Vector(20, 0, 0))
        preview.move(App.Vector(5, 0, 0))
        shown = state(self.doc)
        preview.commit()
        self.assertEqual(state(self.doc), shown)
        self.assertEqual(self.doc.UndoNames, ["Move base"])
        self.assertTrue(self.doc.undo())
        self.assertEqual(state(self.doc), original)
        self.doc.recompute()
        self.assertEqual(state(self.doc), original)
        self.assertTrue(self.doc.redo())
        self.assertEqual(state(self.doc), shown)

    def test_cancel_restores_points_arrays_and_pending_change_lists(self):
        original = state(self.doc)
        preview = begin_preview(self.base)
        preview.scale(App.Vector(2, 3, 1))
        self.assertAlmostEqual(self.outer.Shape.Area, 1200)
        preview.cancel()
        self.assertEqual(state(self.doc), original)
        self.assertEqual(self.doc.UndoNames, [])
        for obj in self.doc.Objects:
            self.assertFalse(hasattr(obj.Proxy, "props_changed"))
        self.doc.recompute()
        self.assertEqual(state(self.doc), original)
        self.base.Points = [App.Vector(0, 0, 0), App.Vector(2, 0, 0), App.Vector(2, 3, 0)]
        self.doc.recompute()
        self.assertAlmostEqual(self.outer.Shape.Area, 12)

    def test_cancel_preserves_existing_undo_and_redo_history(self):
        self.doc.openTransaction("Previous edit")
        self.base.Placement.move(App.Vector(1, 0, 0))
        self.doc.recompute()
        self.doc.commitTransaction()
        self.doc.undo()
        preview = begin_preview(self.base)
        preview.rotate(45)
        preview.cancel()
        self.assertEqual(self.doc.UndoNames, [])
        self.assertTrue(self.doc.redo())
        self.assertEqual(self.base.Placement.Base, App.Vector(1, 0, 0))

    def test_zero_transform_commits_one_step_without_changing_geometry(self):
        original = state(self.doc)
        preview = begin_preview(self.base)
        preview.move(App.Vector(10, 0, 0))
        preview.rotate(0)
        preview.commit()
        self.assertEqual(state(self.doc), original)
        self.assertEqual(len(self.doc.UndoNames), 1)
        self.assertTrue(self.doc.undo())
        self.assertEqual(state(self.doc), original)

    def test_scale_commit_is_undoable_and_does_not_apply_twice(self):
        original = state(self.doc)
        preview = begin_preview(self.base)
        preview.scale(App.Vector(2, 3, 1))
        shown = state(self.doc)
        preview.commit()
        self.assertEqual(state(self.doc), shown)
        self.assertAlmostEqual(self.base.Area, 300)
        self.doc.undo()
        self.assertEqual(state(self.doc), original)

    def test_cancel_restores_changes_that_were_pending_before_preview(self):
        self.array.NumberX = 3
        changes = list(self.array.Proxy.props_changed)
        original = state(self.doc)
        preview = begin_preview(self.base)
        preview.move(App.Vector(10, 0, 0))
        preview.cancel()
        self.assertEqual(state(self.doc), original)
        self.assertEqual(self.array.Proxy.props_changed, changes)
        self.doc.recompute()
        self.assertEqual(self.array.Count, 3)

    def test_recompute_failure_aborts_without_leaving_partial_changes(self):
        original = state(self.doc)
        preview = begin_preview(self.base)
        with patch.object(self.array.Proxy, "execute", side_effect=RuntimeError("broken array")):
            with self.assertRaisesRegex(RuntimeError, "broken array"):
                preview.move(App.Vector(5, 0, 0))
        self.assertFalse(preview.is_active)
        self.assertEqual(state(self.doc), original)
        self.assertEqual(self.doc.UndoNames, [])
        self.assertIsNone(self.doc._open)

    def test_nested_preview_cannot_replace_the_existing_transaction(self):
        preview = begin_preview(self.base)
        preview.move(App.Vector(5, 0, 0))
        with self.assertRaises(RuntimeError):
            begin_preview(self.array)
        preview.cancel()
        self.assertEqual(self.base.Placement.Base, App.Vector())

    def test_commit_after_cancel_and_updates_after_commit_are_rejected(self):
        preview = begin_preview(self.base)
        preview.cancel()
        with self.assertRaises(RuntimeError):
            preview.commit()
        preview = begin_preview(self.base)
        preview.commit()
        with self.assertRaises(RuntimeError):
            preview.scale(App.Vector(2, 2, 2))

    def test_pending_wire_edits_survive_undo_followed_by_a_placement_edit(self):
        self.base.Points = [App.Vector(0, 0, 0), App.Vector(2, 0, 0),
                            App.Vector(2, 3, 0), App.Vector(0, 3, 0)]
        original = state(self.doc)
        preview = begin_preview(self.base)
        preview.move(App.Vector(5, 0, 0))
        preview.commit()
        self.assertAlmostEqual(self.base.Area, 6)
        self.doc.undo()
        self.assertEqual(state(self.doc), original)
        self.base.Placement.move(App.Vector(1, 0, 0))
        self.doc.recompute()
        self.assertAlmostEqual(self.base.Area, 6)
        self.assertAlmostEqual(self.outer.Shape.Area, 24)
        self.assertAlmostEqual(self.base.Shape.BoundBox.XMax, 3)

    def test_a_frozen_document_rejects_preview_without_opening_a_transaction(self):
        self.doc.RecomputesFrozen = True
        original = state(self.doc)
        with self.assertRaisesRegex(RuntimeError, "recomputes"):
            begin_preview(self.base)
        self.assertEqual(state(self.doc), original)
        self.assertIsNone(self.doc._open)

    def test_freezing_during_preview_aborts_on_update_or_commit(self):
        for operation in [lambda preview: preview.move(App.Vector(1, 0, 0)),
                          lambda preview: preview.scale(App.Vector(2, 2, 2)),
                          lambda preview: preview.commit()]:
            with self.subTest(operation=operation):
                self.doc.RecomputesFrozen = False
                original = state(self.doc)
                preview = begin_preview(self.base)
                preview.move(App.Vector(0, 0, 7))
                self.doc.RecomputesFrozen = True
                with self.assertRaisesRegex(RuntimeError, "frozen"):
                    operation(preview)
                self.assertFalse(preview.is_active)
                self.assertEqual(state(self.doc), original)
                self.assertIsNone(self.doc._open)
                self.assertEqual(self.doc.UndoNames, [])


    def test_numeric_overflow_cancels_preview_and_restores_dependencies(self):
        for factor in [1e308, float("inf"), float("nan")]:
            with self.subTest(factor=factor):
                original = state(self.doc)
                preview = begin_preview(self.base)
                preview.move(App.Vector(1, 0, 0))
                with self.assertRaisesRegex(ValueError, "finite"):
                    preview.scale(App.Vector(factor, 1, 1))
                self.assertFalse(preview.is_active)
                self.assertEqual(state(self.doc), original)
                self.assertEqual(self.doc.UndoNames, [])
                self.assertIsNone(self.doc._open)
                self.doc.recompute()
                self.assertEqual(state(self.doc), original)

    def test_nonfinite_move_is_rejected_without_leaving_a_transaction(self):
        original = state(self.doc)
        preview = begin_preview(self.base)
        with self.assertRaisesRegex(ValueError, "finite"):
            preview.move(App.Vector(float("inf"), 0, 0))
        self.assertEqual(state(self.doc), original)
        self.assertFalse(preview.is_active)
        self.assertIsNone(self.doc._open)
