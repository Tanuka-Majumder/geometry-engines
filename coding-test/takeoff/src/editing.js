// The editing operations an estimator performs on measurements after they
// exist: copy, duplicate, paste, change a wall's height, change a
// condition's default, convert a measurement from one role to another, and
// undo a cut-out.
//
// Every operation here returns NEW records; nothing mutates in place. The
// caller owns the shape list.

import { priceShape, wallHeightSource } from "./pricing.js";
import { mintId } from "./model.js";

/**
 * Lift a shape onto the clipboard. The clipboard entry is deliberately not a
 * whole shape: ids, provenance and cut-out links do not travel with a copy.
 */
export function copyShape(shape) {
  if (!shape) return null;
  return {
    condition_id: shape.condition_id,
    measure_role: shape.measure_role,
    verts_norm: shape.verts_norm.map((v) => [...v]),
    verts_norm_voids: (shape.verts_norm_voids || []).map((r) => r.map((v) => [...v])),
    label: shape.label,
    from_sheet: shape.sheet_id,
    ...(shape.height_ft != null ? { height_ft: shape.height_ft } : {}),
    ...(shape.measure_role === "surface_area" ? { height_source: wallHeightSource(shape) } : {}),
    ...(shape.rise_ft != null ? { rise_ft: shape.rise_ft } : {}),
    ...(shape.drop_ft != null ? { drop_ft: shape.drop_ft } : {}),
    // A detached copy keeps its floor-level meaning without keeping source links.
    ...(shape.measure_role === "linear" && shape.origin?.derived ? { rise_ft: 0, drop_ft: 0 } : {}),
  };
}

/**
 * Drop clipboard entries onto a sheet.
 *
 * Pasting onto the SAME sheet nudges the copy so it is visible; pasting onto
 * another sheet keeps the same relative position.
 */
export function pasteShapes(clipboard, target, conditions, offset = 0.03) {
  const conds = new Map((conditions || []).map((c) => [c.id, c]));
  return (clipboard || []).map((entry) => {
    const sameSheet = entry.from_sheet === target.sheet_id;
    const points = entry.verts_norm.concat((entry.verts_norm_voids || []).flat());
    const shift = (axis) => {
      if (!sameSheet || !points.length) return 0;
      const values = points.map((point) => point[axis]);
      return Math.max(-Math.min(...values), Math.min(offset, 1 - Math.max(...values)));
    };
    // Translate the whole shape; clipping vertices separately changes its size.
    const dx = shift(0);
    const dy = shift(1);
    const translate = ([x, y]) => [x + dx, y + dy];
    const verts = entry.verts_norm.map(translate);
    const voids = (entry.verts_norm_voids || []).map((ring) => ring.map(translate));
    const shape = {
      id: mintId("shp"),
      sheet_id: target.sheet_id,
      condition_id: entry.condition_id,
      measure_role: entry.measure_role,
      verts_norm: verts,
      ...(voids.length ? { verts_norm_voids: voids } : {}),
      ...(entry.label ? { label: entry.label } : {}),
      ...(entry.height_ft != null ? { height_ft: entry.height_ft } : {}),
      ...(entry.measure_role === "surface_area" ? { height_source: wallHeightSource(entry) } : {}),
      ...(entry.rise_ft != null ? { rise_ft: entry.rise_ft } : {}),
      ...(entry.drop_ft != null ? { drop_ft: entry.drop_ft } : {}),
      origin: { method: "manual", copied: true },
    };
    return {
      ...shape,
      computed: priceShape(shape, target.dims, target.feet_per_px, conds.get(shape.condition_id)),
    };
  });
}

/** Copy a shape and immediately paste it back onto its own sheet. */
export function duplicateShape(shape, sheet, conditions, offset = 0.03) {
  const entry = copyShape(shape);
  if (!entry) return [];
  return pasteShapes([entry], sheet, conditions, offset);
}

/**
 * Give one wall its own height.
 *
 * @param heightFt the height in internal FEET
 */
export function setWallHeight(shape, heightFt, sheet, cond) {
  if (shape.measure_role !== "surface_area") {
    throw new Error("Only a wall measurement carries a height.");
  }
  const h = Number(heightFt);
  if ((typeof heightFt !== "number" && typeof heightFt !== "string") || String(heightFt).trim() === "" || !Number.isFinite(h) || h < 0) {
    throw new Error("A wall height must be a finite, non-negative number of feet.");
  }
  requireWallCalibration(shape, sheet);
  const next = { ...shape, height_ft: h, height_source: "override" };
  return { ...next, computed: priceShape(next, sheet.dims, sheet.feet_per_px, cond) };
}

/** Put a wall back on its condition's height. */
export function clearWallHeight(shape, sheet, cond) {
  if (shape.measure_role !== "surface_area") return shape;
  requireWallCalibration(shape, sheet);
  const next = { ...shape, height_ft: null, height_source: "condition" };
  return { ...next, computed: priceShape(next, sheet.dims, sheet.feet_per_px, cond) };
}

function requireWallCalibration(shape, sheet) {
  if ((!sheet || !sheet.feet_per_px) &&
      (shape.computed?.area_sf != null || shape.computed?.perimeter_lf != null)) {
    throw new Error("Calibrate sheets with saved wall quantities before changing their height or condition.");
  }
}

/**
 * Change a condition's default wall height and re-flow the walls that follow
 * it. Sheets are keyed by id so each wall reprices against its own scale.
 */
export function changeConditionHeight(conditions, shapes, conditionId, heightFt, sheets) {
  const h = Number(heightFt);
  if ((typeof heightFt !== "number" && typeof heightFt !== "string") || String(heightFt).trim() === "" || !Number.isFinite(h) || h < 0) {
    throw new Error("A condition height must be a finite, non-negative number of feet.");
  }
  const nextConditions = conditions.map((c) =>
    c.id === conditionId ? { ...c, height_ft: h } : c,
  );
  const condById = new Map(nextConditions.map((c) => [c.id, c]));
  const sheetById = new Map((sheets || []).map((s) => [s.sheet_id, s]));

  const nextShapes = shapes.map((s) => {
    if (s.condition_id !== conditionId) return s;
    if (s.measure_role !== "surface_area") return s;
    if (wallHeightSource(s) === "override") return s;
    const sheet = sheetById.get(s.sheet_id);
    requireWallCalibration(s, sheet);
    if (!sheet || !sheet.feet_per_px) {
      return s;
    }
    return {
      ...s,
      computed: priceShape(s, sheet.dims, sheet.feet_per_px, condById.get(s.condition_id)),
    };
  });

  return { conditions: nextConditions, shapes: nextShapes };
}

/**
 * Move a measurement to a different condition. The measurement keeps its
 * geometry and its own stated values; what it inherits changes.
 */
export function reassignCondition(shape, conditionId, sheet, conditions) {
  if (shape.measure_role === "surface_area") requireWallCalibration(shape, sheet);
  const conds = new Map((conditions || []).map((c) => [c.id, c]));
  const next = { ...shape, condition_id: conditionId };
  return {
    ...next,
    computed: priceShape(next, sheet.dims, sheet.feet_per_px, conds.get(conditionId)),
  };
}

/**
 * Delete a deduct that was reconciled into a parent, and put the parent back
 * the way it was before the cut. The parent's pre-cut state was frozen onto
 * the deduct at cut time precisely so this can work after the undo journal
 * is gone.
 *
 * @returns {{ shapes: any[], restored: string | null }}
 */
export function deleteCutout(shapes, deductId) {
  const deduct = shapes.find((s) => s.id === deductId);
  if (!deduct) return { shapes, restored: null };
  const snap = deduct.origin?.parent_prev;
  const parentId = deduct.cuts_shape_id;
  const out = shapes.filter((s) => s.id !== deductId);
  if (!snap || !parentId) return { shapes: out, restored: null };
  return {
    shapes: out.map((s) =>
      s.id === parentId
        ? {
            ...s,
            verts_norm: snap.verts_norm,
            verts_norm_voids: snap.verts_norm_voids,
            computed: snap.computed,
          }
        : s,
    ),
    restored: parentId,
  };
}
