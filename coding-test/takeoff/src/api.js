// The agent-facing tool surface.
//
// This is the same engine the canvas drives, exposed as a small set of named
// operations with validated arguments and JSON-serializable results, so an
// assistant can do a takeoff without a browser. Two rules:
//
//   - every operation is total: it either does the whole thing or throws a
//     UserError naming what the caller has to change;
//   - what an operation reports is what the canvas would show. If the two can
//     disagree, the operation is wrong.

import { priceShape, describeShape, wallHeightFt, wallHeightSource, measurementStatus } from "./pricing.js";
import { repriceSheet } from "./recalibrate.js";
import { rollUpConditions, rollUpBySheet, grandTotals } from "./rollup.js";
import { setWallHeight, clearWallHeight, changeConditionHeight, duplicateShape } from "./editing.js";
import { buildTakeoffDocument, parseTakeoffDocument, healDocument } from "./document.js";
import { scaleFromLabel, scaleFromCalibration, scaleFromRatio, describeScale } from "./scale.js";
import { mintId, isRole } from "./model.js";

export class UserError extends Error {}

function runEdit(edit) {
  try {
    return edit();
  } catch (error) {
    throw new UserError(error.message);
  }
}

/** An in-memory project the tools operate on. */
export class Session {
  constructor(init = {}) {
    this.projectName = init.projectName || "";
    this.units = init.units === "metric" ? "metric" : "imperial";
    this.sheets = init.sheets || [];
    this.conditions = init.conditions || [];
    this.shapes = init.shapes || [];
  }

  sheet(sheetId) {
    const s = this.sheets.find((x) => x.sheet_id === sheetId);
    if (!s) throw new UserError(`No sheet "${sheetId}".`);
    return s;
  }

  condition(conditionId) {
    const c = this.conditions.find((x) => x.id === conditionId);
    if (!c) throw new UserError(`No condition "${conditionId}".`);
    return c;
  }

  shape(shapeId) {
    const s = this.shapes.find((x) => x.id === shapeId);
    if (!s) throw new UserError(`No measurement "${shapeId}".`);
    return s;
  }

  // -- scale ---------------------------------------------------------------

  /**
   * Set a sheet's scale. Exactly one of `label`, `calibrate` or `ratio`.
   * Existing dimensional quantities on that sheet are repriced.
   */
  set_sheet_scale({ sheet_id, label, calibrate, ratio }) {
    const sheet = this.sheet(sheet_id);
    const given = [label, calibrate, ratio].filter((v) => v !== undefined);
    if (given.length !== 1) {
      throw new UserError("Provide exactly one of: label, calibrate, ratio.");
    }
    const resolved = runEdit(() =>
      label !== undefined ? scaleFromLabel(label)
      : calibrate !== undefined ? scaleFromCalibration(calibrate)
      : scaleFromRatio(ratio));
    if (!resolved) throw new UserError("Could not read that as a drawing scale.");

    const prev = sheet.feet_per_px;
    if (prev === resolved.feet_per_px) {
      return { sheet_id, feet_per_px: prev, changed: false };
    }
    const onSheet = this.shapes.filter((s) => s.sheet_id === sheet_id);
    if (onSheet.some((s) => s.measure_role !== "count" && s.origin?.reviewed === true)) {
      throw new UserError(
        "This sheet carries human-reviewed measurements. Recalibrate it in the canvas.",
      );
    }
    const repriced = runEdit(() => repriceSheet(onSheet, sheet.dims, resolved.feet_per_px, this.conditions, prev));
    const byId = new Map(repriced.map((s) => [s.id, s]));
    this.shapes = this.shapes.map((s) => byId.get(s.id) ?? s);

    sheet.feet_per_px = resolved.feet_per_px;
    sheet.scale_source = resolved.source;
    sheet.scale_confirmed = true;
    return {
      sheet_id,
      feet_per_px: resolved.feet_per_px,
      scale_source: resolved.source,
      standard_label: describeScale(resolved.feet_per_px),
      repriced: repriced.length,
      changed: true,
    };
  }

  // -- measurements --------------------------------------------------------

  commit_measurement({ sheet_id, condition_id, measure_role, verts_norm, label, height_ft }) {
    const sheet = this.sheet(sheet_id);
    const cond = this.condition(condition_id);
    if (!isRole(measure_role)) throw new UserError(`Unknown measurement role "${measure_role}".`);
    const minVertices = measure_role === "count" ? 1
      : ["linear", "surface_area"].includes(measure_role) ? 2 : 3;
    if (!Array.isArray(verts_norm) || verts_norm.length < minVertices) {
      throw new UserError(`verts_norm must carry at least ${minVertices} vertices for ${measure_role}.`);
    }
    if (verts_norm.some((point) => !Array.isArray(point) || point.length !== 2 ||
        point.some((value) => typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1))) {
      throw new UserError("Each vertex must contain two finite coordinates between 0 and 1.");
    }
    const shape = {
      id: mintId("shp"),
      sheet_id,
      condition_id,
      measure_role,
      verts_norm: verts_norm.map((point) => [...point]),
      ...(label ? { label } : {}),
      ...(height_ft !== undefined ? { height_ft, height_source: "override" } : {}),
      origin: { method: "agent_v1", actor: "agent", reviewed: false },
    };
    if (height_ft !== undefined) {
      const priced = runEdit(() => setWallHeight(shape, height_ft, sheet, cond));
      Object.assign(shape, priced);
    } else {
      shape.computed = runEdit(() => priceShape(shape, sheet.dims, sheet.feet_per_px, cond));
    }
    this.shapes.push(shape);
    return { id: shape.id, computed: shape.computed };
  }

  /**
   * Set one wall's own height, in the project's display units.
   */
  set_measurement_height({ shape_id, height }) {
    const shape = this.shape(shape_id);
    const sheet = this.sheet(shape.sheet_id);
    const cond = this.condition(shape.condition_id);
    if ((typeof height !== "number" && typeof height !== "string") || String(height).trim() === "") {
      throw new UserError("Provide a wall height.");
    }
    const feet = this.units === "metric" ? Number(height) / 0.3048 : Number(height);
    const next = runEdit(() => setWallHeight(shape, feet, sheet, cond));
    this.shapes = this.shapes.map((s) => (s.id === shape_id ? next : s));
    return { id: shape_id, computed: next.computed };
  }

  /** Put a wall back on its condition's height. */
  clear_measurement_height({ shape_id }) {
    const shape = this.shape(shape_id);
    const sheet = this.sheet(shape.sheet_id);
    const cond = this.condition(shape.condition_id);
    const next = runEdit(() => clearWallHeight(shape, sheet, cond));
    this.shapes = this.shapes.map((s) => (s.id === shape_id ? next : s));
    return { id: shape_id, computed: next.computed };
  }

  set_condition_height({ condition_id, height }) {
    this.condition(condition_id);
    if ((typeof height !== "number" && typeof height !== "string") || String(height).trim() === "") {
      throw new UserError("Provide a condition height.");
    }
    const feet = this.units === "metric" ? Number(height) / 0.3048 : Number(height);
    const res = runEdit(() => changeConditionHeight(this.conditions, this.shapes, condition_id, feet, this.sheets));
    this.conditions = res.conditions;
    this.shapes = res.shapes;
    return { condition_id, height_ft: feet };
  }

  duplicate_measurement({ shape_id }) {
    const shape = this.shape(shape_id);
    const sheet = this.sheet(shape.sheet_id);
    const made = runEdit(() => duplicateShape(shape, sheet, this.conditions));
    this.shapes.push(...made);
    return { ids: made.map((s) => s.id) };
  }

  /** Everything the canvas would show about the measurements on a sheet. */
  list_measurements({ sheet_id } = {}) {
    const condById = new Map(this.conditions.map((c) => [c.id, c]));
    return this.shapes
      .filter((s) => (sheet_id ? s.sheet_id === sheet_id : true))
      .map((s) => {
        const cond = condById.get(s.condition_id);
        const status = measurementStatus(s, cond);
        return {
          id: s.id,
          sheet_id: s.sheet_id,
          finish_tag: cond?.finish_tag,
          measure_role: s.measure_role,
          label: s.label,
          computed: s.computed,
          measurement_status: status,
          ...(s.measure_role === "surface_area"
            ? { height_ft: status === "inconsistent" ? null : wallHeightFt(s, cond), height_source: wallHeightSource(s) }
            : {}),
          describe: describeShape(s, cond),
        };
      });
  }

  // -- reporting -----------------------------------------------------------

  report() {
    return runEdit(() => {
      const rows = rollUpConditions(this.conditions, this.shapes);
      return {
        project_name: this.projectName,
        units: this.units,
        conditions: rows,
        by_sheet: rollUpBySheet(this.conditions, this.shapes),
        totals: grandTotals(rows),
      };
    });
  }

  // -- persistence ---------------------------------------------------------

  save() {
    return buildTakeoffDocument({
      projectName: this.projectName,
      units: this.units === "metric" ? "metric" : undefined,
      sheets: this.sheets,
      conditions: this.conditions,
      shapes: this.shapes,
    });
  }

  static load(raw) {
    const { doc, notes } = parseTakeoffDocument(raw);
    const { shapes, healed } = healDocument(doc);
    const session = new Session({
      projectName: doc.project_name,
      units: doc.units,
      sheets: doc.sheets,
      conditions: doc.conditions,
      shapes,
    });
    return { session, notes, healed };
  }
}
