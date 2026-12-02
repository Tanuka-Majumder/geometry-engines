# SPDX-License-Identifier: LGPL-2.1-or-later
# ***************************************************************************
# *   Copyright (c) 2026 FreeCAD Developers                                  *
# *   This program is free software under the LGPL; see LICENCE.             *
# ***************************************************************************
"""Previewable placement.

Move, Rotate and Scale each apply their transformation the moment they are
called. The interactive tools want to SHOW a transformation first and only
write it into the document when the user accepts it, and they want to do that
for a whole selection at once rather than one object at a time.

A `PreviewSession` holds a transformation over a set of objects. While the
session is open the document shows the transformed state; `commit` makes it
permanent as a single undoable step and `cancel` puts everything back.

Each update is evaluated from the state at the start of the session.
"""

import math

import FreeCAD as App

from draftutils import gui_utils
from draftutils import utils
from draftfunctions.scale import scale as scale_objects


class PreviewSession:
    """A transformation shown over a set of objects before it is committed."""

    def __init__(self, objects, label="Preview"):
        self.objects = utils.filter_objects(utils.get_group_contents(objects))
        self._targets = [obj for obj in self.objects
                         if not obj.isDerivedFrom("App::DocumentObjectGroup")]

        if not self._targets:
            raise ValueError("A preview needs at least one object.")

        self.label = label
        self.document = self.objects[0].Document
        if any(obj.Document is not self.document for obj in self.objects):
            raise ValueError("All preview objects must belong to the same document.")
        if self.document.RecomputesFrozen:
            raise RuntimeError("Enable document recomputes before starting a preview.")
        if getattr(self.document, "_open", None) is not None:
            raise RuntimeError("Finish the current document transaction before starting a preview.")
        self.transform = App.Placement()
        self._originals = {obj.Name: App.Placement(obj.Placement) for obj in self.objects}
        # Transactions restore properties, but proxy change lists are Python state.
        self._changes = [(obj.Proxy, list(obj.Proxy.props_changed)
                          if hasattr(obj.Proxy, "props_changed") else None)
                         for obj in self.document.Objects if obj.Proxy is not None]
        self.document.openTransaction(label)
        self._active = True

    # -- state -------------------------------------------------------------
    @property
    def is_active(self):
        return self._active

    def original_placement(self, obj):
        """The placement `obj` had when the session opened."""
        return App.Placement(self._originals[obj.Name])

    def placements(self):
        """What the preview is currently showing, per object."""
        return {obj.Name: App.Placement(obj.Placement) for obj in self.objects}

    # -- driving the preview ----------------------------------------------
    def set_transform(self, placement):
        """Show `placement`, applied in global coordinates, over the set."""
        self._check_active()
        self.transform = App.Placement(placement)
        self._restart()
        try:
            for obj in self._targets:
                obj.Placement = self.transform * self.original_placement(obj)
            self.document.recompute()
            self._validate_geometry()
        except Exception:
            self.cancel()
            raise
        return self

    def move(self, vector):
        """Show a translation by `vector`."""
        return self.set_transform(App.Placement(App.Vector(vector), App.Rotation()))

    def rotate(self, angle, center=App.Vector(0, 0, 0), axis=App.Vector(0, 0, 1)):
        """Show a rotation of `angle` degrees about `axis` through `center`."""
        return self.set_transform(
            App.Placement(App.Vector(0, 0, 0), App.Rotation(axis, angle), App.Vector(center))
        )

    def scale(self, scale_factor=App.Vector(1, 1, 1), center=App.Vector(0, 0, 0)):
        """Show the same point/position scaling as the Scale command."""
        self._check_active()
        self._restart()
        self.transform = App.Placement()
        try:
            scale_objects(self._targets, scale_factor, center)
            self.document.recompute()
            self._validate_geometry()
        except Exception:
            self.cancel()
            raise
        return self

    def _validate_geometry(self):
        # Recompute can return normally even when arithmetic produced NaN.
        for obj in self.document.Objects:
            placements = [obj.Placement] + list(getattr(obj, "PlacementList", []))
            values = []
            for placement in placements:
                values.extend(placement.Base)
                values.extend(placement.Rotation.Q)
            for point in getattr(obj, "Points", []):
                values.extend(point)
            shape = getattr(obj, "Shape", None)
            if shape is not None:
                for point in getattr(shape, "Points", []):
                    values.extend(point)
                for name in ("Area", "Length", "Volume"):
                    if hasattr(shape, name):
                        values.append(float(getattr(shape, name)))
            for name in ("Area", "Length"):
                if hasattr(obj, name):
                    values.append(float(getattr(obj, name)))
            if not all(math.isfinite(value) for value in values):
                raise ValueError("Preview geometry must contain only finite values.")

    def _restore_changes(self):
        for proxy, changes in self._changes:
            if changes is not None:
                proxy.props_changed = list(changes)
            elif hasattr(proxy, "props_changed"):
                del proxy.props_changed

    def _restart(self):
        self.document.abortTransaction()
        self._restore_changes()
        self.document.openTransaction(self.label)

    # -- ending the session ------------------------------------------------
    def commit(self):
        """Write the previewed transformation into the document."""
        self._check_active()
        try:
            self._validate_geometry()
        except Exception:
            self.cancel()
            raise
        self.document.commitTransaction()
        self._active = False
        gui_utils.select(self.objects)
        return self.objects

    def cancel(self):
        """Put every object back the way it was when the session opened."""
        if not self._active:
            return self.objects
        self.document.abortTransaction()
        self._restore_changes()
        self._active = False
        return self.objects

    def _check_active(self):
        if not self._active:
            raise RuntimeError("This preview session has already ended.")
        if self.document.RecomputesFrozen:
            self.cancel()
            raise RuntimeError("Preview cancelled because document recomputes are frozen.")


def begin_preview(objects, label="Preview"):
    """Open a preview session over `objects`."""
    return PreviewSession(objects, label=label)
