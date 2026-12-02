// Persistence: the saved takeoff document.
//
// A saved file is the project. It is read back by this engine, by the agent
// API, and by other people's tooling, so the key set is a contract: additive,
// omit-when-empty, and stable. `TAKEOFF_SCHEMA` is its first key.
//
// Two rules that have cost us before:
//   1. Round-tripping must not change a number. Save then load then roll up
//      has to produce exactly what rolling up produced before the save.
//   2. A file written by an older build must load without its quantities
//      moving. Fields gained since are absent, not wrong.

import { TAKEOFF_SCHEMA } from "./constants.js";
import { priceShape, needsMetrics, wallHeightSource, wallHeightFt } from "./pricing.js";
import { runLength, toPixels } from "./geometry.js";
import { repairConditionMultipliers } from "./multiplier.js";
import { validateShape, validateCondition } from "./model.js";
import { assertFiniteNumbers } from "./num.js";

/** The condition keys a saved document carries. */
const CONDITION_KEYS = [
  "id", "finish_tag", "color", "fill", "hatch", "multiplier", "waste_pct",
  "height_ft", "rise_ft", "drop_ft", "thickness_in", "materials", "created_at",
];

/** The shape keys a saved document carries. */
const SHAPE_KEYS = [
  "id", "sheet_id", "condition_id", "measure_role", "verts_norm",
  "verts_norm_voids", "computed", "label", "height_ft", "height_source", "rise_ft", "drop_ft",
  "cuts_shape_id", "origin",
];

const pick = (obj, keys) => {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
};

function migrateWallHeight(shape, sheet, condition, notes) {
  if (shape.measure_role !== "surface_area" || shape.height_source !== undefined) return;
  shape.height_source = wallHeightSource(shape);
  shape.height_ft = shape.height_source === "override" ? Number(shape.height_ft) : null;

  const area = shape.computed?.area_sf;
  if (typeof area !== "number" || !Number.isFinite(area) || area < 0) return;
  const geometricLength = sheet?.feet_per_px > 0
    ? runLength(toPixels(shape.verts_norm, sheet.dims)) * sheet.feet_per_px : null;
  const savedLength = shape.computed?.perimeter_lf;
  const hasSavedLength = typeof savedLength === "number" && Number.isFinite(savedLength) && savedLength >= 0;
  // The saved area and length describe the same measurement. Do not combine
  // its area with a newly measured length when inferring the historical height.
  const length = hasSavedLength ? savedLength : geometricLength;
  if (hasSavedLength && geometricLength != null && Math.abs(savedLength - geometricLength) > 0.005000001) {
    notes.push(`Wall ${shape.id}: saved length disagrees with its geometry; kept the saved quantities.`);
  }
  const height = wallHeightFt(shape, condition);
  const roundingTolerance = 0.005 * (1 + height) + 1e-9;
  if (length != null && Math.abs(area - length * height) <= roundingTolerance) return;

  if (length > 0 && Number.isFinite(length) && Number.isFinite(area / length)) {
    shape.height_ft = area / length;
    shape.height_source = "override";
    notes.push(`Wall ${shape.id}: preserved its saved area as a height override.`);
  } else {
    notes.push(`Wall ${shape.id}: saved area cannot be reconciled with its length; kept the saved quantity.`);
  }
}

/** Serialize the in-memory project into the saved document shape. */
export function buildTakeoffDocument({
  projectName = "",
  units,
  sheets = [],
  conditions = [],
  shapes = [],
} = {}) {
  assertFiniteNumbers({ sheets, conditions, shapes }, "Project");
  return {
    schema: TAKEOFF_SCHEMA,
    project_name: projectName,
    ...(units === "metric" ? { units: "metric" } : {}),
    sheets: sheets.map((s) => ({
      sheet_id: s.sheet_id,
      dims: { w: s.dims.w, h: s.dims.h },
      feet_per_px: s.feet_per_px ?? null,
      ...(s.scale_source ? { scale_source: s.scale_source } : {}),
      ...(s.scale_confirmed === false ? { scale_confirmed: false } : {}),
    })),
    conditions: conditions.map((c) => pick(c, CONDITION_KEYS)),
    shapes: shapes.map((s) => pick(s.measure_role === "surface_area"
      ? { ...s, height_source: wallHeightSource(s) } : s, SHAPE_KEYS)),
  };
}

/**
 * Read a saved document back.
 *
 * @returns {{ doc: object, notes: string[] }} `notes` carries anything the
 *   operator has to be told about -- a repaired value, a dropped record.
 */
export function parseTakeoffDocument(raw) {
  const notes = [];
  if (!raw || typeof raw !== "object") {
    return { doc: emptyDocument(), notes: ["File is not a takeoff document."] };
  }
  if (raw.schema !== TAKEOFF_SCHEMA) {
    notes.push(`Unexpected schema "${raw.schema}" - loading anyway.`);
  }

  const sheets = (raw.sheets || []).map((s) => ({
    sheet_id: s.sheet_id,
    dims: { w: Number(s.dims?.w) || 0, h: Number(s.dims?.h) || 0 },
    feet_per_px: s.feet_per_px ?? null,
    scale_source: s.scale_source,
    scale_confirmed: s.scale_confirmed !== false,
  }));

  const { conditions, repaired } = repairConditionMultipliers(
    (raw.conditions || []).map((c) => pick(c, CONDITION_KEYS)),
  );
  if (repaired.length) {
    notes.push(`Repaired ${repaired.length} condition multiplier(s).`);
  }
  for (const c of conditions) {
    const errs = validateCondition(c);
    if (errs.length) notes.push(`Condition ${c?.id}: ${errs.join("; ")}`);
  }

  const shapes = [];
  const sheetById = new Map(sheets.map((sheet) => [sheet.sheet_id, sheet]));
  const conditionById = new Map(conditions.map((condition) => [condition.id, condition]));
  for (const s of raw.shapes || []) {
    const kept = pick(s, SHAPE_KEYS);
    const errs = validateShape(kept);
    if (errs.length) {
      notes.push(`Dropped a measurement: ${errs.join("; ")}`);
      continue;
    }
    migrateWallHeight(kept, sheetById.get(kept.sheet_id), conditionById.get(kept.condition_id), notes);
    shapes.push(kept);
  }

  return {
    doc: {
      schema: TAKEOFF_SCHEMA,
      project_name: raw.project_name || "",
      units: raw.units === "metric" ? "metric" : undefined,
      sheets,
      conditions,
      shapes,
    },
    notes,
  };
}

export function emptyDocument() {
  return {
    schema: TAKEOFF_SCHEMA,
    project_name: "",
    units: undefined,
    sheets: [],
    conditions: [],
    shapes: [],
  };
}

/**
 * Load-time heal. A shape that ARRIVES without `computed` -- an import that
 * carried geometry only -- draws fine but reads as 0 in every summer and
 * silently zeroes its condition's totals. Price those, and only those.
 *
 * @returns {{ shapes: any[], healed: number }}
 */
export function healDocument(doc) {
  const sheetById = new Map((doc.sheets || []).map((s) => [s.sheet_id, s]));
  const condById = new Map((doc.conditions || []).map((c) => [c.id, c]));
  let healed = 0;
  const shapes = (doc.shapes || []).map((s) => {
    if (!needsMetrics(s)) return s;
    if (s.measure_role === "count") {
      healed += 1;
      return { ...s, computed: { ...s.computed, count: 1 } };
    }
    // A partial cache is historical evidence, not permission to remeasure.
    // Leave it incomplete until an explicit calibration can replace it.
    if (["area_sf", "perimeter_lf", "plan_lf", "vertical_lf"].some(
      (key) => s.computed?.[key] != null,
    )) return s;
    const sheet = sheetById.get(s.sheet_id);
    if (!sheet || !sheet.feet_per_px) return s;
    healed += 1;
    return {
      ...s,
      computed: priceShape(s, sheet.dims, sheet.feet_per_px, condById.get(s.condition_id)),
    };
  });
  return { shapes, healed };
}

/** Serialize to the JSON text that actually lands on disk. */
export function toJson(doc) {
  assertFiniteNumbers(doc, "Project");
  return JSON.stringify(doc, null, 2);
}

/** Parse JSON text from disk and run it through `parseTakeoffDocument`. */
export function fromJson(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { doc: emptyDocument(), notes: [`Could not parse the file: ${e.message}`] };
  }
  return parseTakeoffDocument(raw);
}
