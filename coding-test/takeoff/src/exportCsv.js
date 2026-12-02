// CSV export -- the file an estimator hands to purchasing.
//
// Column headers are a contract with downstream spreadsheets: append, never
// rename or reorder. Values are written in the project's display unit
// system; the engine's internals stay in feet.

import { round2, assertFiniteNumbers } from "./num.js";
import { wallHeightFt, wallHeightSource, measurementStatus } from "./pricing.js";
import { areaVal, areaUnit, lenVal, lenUnit, heightVal, heightUnit } from "./units.js";

/** RFC-4180 field escaping. */
export function csvEsc(v) {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const row = (cells) => cells.map(csvEsc).join(",");

/** The condition roll-up, one row per condition. */
export function conditionRowsToCsv(rows, { projectName = "", units = "imperial" } = {}) {
  assertFiniteNumbers(rows, "CSV quantities");
  const A = areaUnit(units);
  const L = lenUnit(units);
  const out = [];
  if (projectName) out.push(row([`Project`, projectName]), "");
  out.push(row([
    "Finish", "Measurements", "Multiplier", "Waste %",
    `Floor ${A}`, `Wall ${A}`, `Border ${A}`, `Total ${A}`,
    `Linear ${L}`, "Count EA", `Order ${A}`, "Status", `Wall length ${L}`,
  ]));
  for (const r of rows) {
    out.push(row([
      r.finish_tag, r.shape_count, r.multiplier, r.waste_pct,
      round2(areaVal(r.floor_sf, units)),
      round2(areaVal(r.wall_sf, units)),
      round2(areaVal(r.border_sf, units)),
      round2(areaVal(r.total_sf, units)),
      round2(lenVal(r.lf, units)),
      r.ea,
      r.complete === false ? "" : round2(areaVal(r.total_sf_net, units)),
      r.complete === false ? "incomplete" : "complete",
      round2(lenVal(r.wall_lf ?? 0, units)),
    ]));
  }
  return out.join("\n");
}

/**
 * The wall schedule: every surface_area measurement with the numbers behind
 * it, so a reviewer can see WHY a wall total is what it is without opening
 * the drawing.
 */
export function wallScheduleToCsv(shapes, conditions, { units = "imperial" } = {}) {
  assertFiniteNumbers({ shapes, conditions }, "CSV quantities");
  const condById = new Map((conditions || []).map((c) => [c.id, c]));
  const A = areaUnit(units);
  const L = lenUnit(units);
  const H = heightUnit(units);
  const out = [row(["Sheet", "Finish", "Label", `Length ${L}`, `Height ${H}`, `Wall ${A}`, "Height source", "Status"])];
  for (const s of shapes || []) {
    if (s.measure_role !== "surface_area") continue;
    const cond = condById.get(s.condition_id);
    const c = s.computed || {};
    const status = measurementStatus(s, cond);
    out.push(row([
      s.sheet_id,
      cond?.finish_tag || "",
      s.label || "",
      c.perimeter_lf == null ? "" : round2(lenVal(c.perimeter_lf, units)),
      status === "inconsistent" ? "" : round2(heightVal(wallHeightFt(s, cond), units)),
      c.area_sf == null ? "" : round2(areaVal(c.area_sf, units)),
      wallHeightSource(s),
      status,
    ]));
  }
  return out.join("\n");
}

/** The per-sheet breakdown. */
export function sheetRowsToCsv(rows, { units = "imperial" } = {}) {
  assertFiniteNumbers(rows, "CSV quantities");
  const A = areaUnit(units);
  const L = lenUnit(units);
  const out = [row(["Sheet", "Finish", `Floor ${A}`, `Wall ${A}`, `Linear ${L}`, "Count EA", "Status", `Wall length ${L}`])];
  for (const r of rows) {
    out.push(row([
      r.sheet_id, r.finish_tag,
      round2(areaVal(r.floor_sf, units)),
      round2(areaVal(r.wall_sf, units)),
      round2(lenVal(r.lf, units)),
      r.ea,
      r.complete === false ? "incomplete" : "complete",
      round2(lenVal(r.wall_lf ?? 0, units)),
    ]));
  }
  return out.join("\n");
}
