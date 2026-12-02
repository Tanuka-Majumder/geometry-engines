import test from "node:test";
import assert from "node:assert/strict";
import { priceShape, needsMetrics } from "../src/pricing.js";
import { setWallHeight, clearWallHeight, changeConditionHeight } from "../src/editing.js";
import { Session } from "../src/api.js";

const sheet = { sheet_id: "A", dims: { w: 1000, h: 1000 }, feet_per_px: 0.1 };
const condition = { id: "paint", finish_tag: "P-1", height_ft: 9 };
const wall = {
  id: "wall", sheet_id: "A", condition_id: "paint", measure_role: "surface_area",
  verts_norm: [[0, 0], [0.3, 0]],
};

test("zero height preserves the wall's length and is already measured", () => {
  const next = setWallHeight(wall, 0, sheet, condition);
  assert.deepEqual(next.computed, { area_sf: 0, perimeter_lf: 30 });
  assert.equal(next.height_source, "override");
  assert.equal(needsMetrics(next), false);
  assert.equal(wall.height_source, undefined);
});

test("condition changes update inherited walls on each sheet, leaving overrides untouched", () => {
  const otherSheet = { ...sheet, sheet_id: "B", feet_per_px: 0.2 };
  const inherited = { ...wall, height_source: "condition", height_ft: 99 };
  const zero = setWallHeight({ ...wall, id: "zero" }, 0, sheet, condition);
  const tall = setWallHeight({ ...wall, id: "tall" }, 12, sheet, condition);
  const result = changeConditionHeight([condition], [inherited, zero, tall,
    { ...inherited, id: "other", sheet_id: "B" }], "paint", 10, [sheet, otherSheet]);
  assert.equal(result.shapes[0].computed.area_sf, 300);
  assert.equal(result.shapes[1], zero);
  assert.equal(result.shapes[2], tall);
  assert.equal(result.shapes[3].computed.area_sf, 600);
  assert.equal(condition.height_ft, 9);
});

test("clearing either a zero or positive override restores live inheritance", () => {
  for (const height of [0, 12]) {
    const cleared = clearWallHeight(setWallHeight(wall, height, sheet, condition), sheet, condition);
    assert.equal(cleared.height_source, "condition");
    assert.equal(cleared.height_ft, null);
    assert.equal(cleared.computed.area_sf, 270);
    const changed = changeConditionHeight([condition], [cleared], "paint", 0, [sheet]);
    assert.deepEqual(changed.shapes[0].computed, { area_sf: 0, perimeter_lf: 30 });
  }
});

test("height setters reject absent and invalid values rather than treating them as zero", () => {
  for (const height of [null, undefined, "", " ", false, [], -1, Infinity, NaN, "bad"]) {
    assert.throws(() => setWallHeight(wall, height, sheet, condition));
    assert.throws(() => changeConditionHeight([condition], [wall], "paint", height, [sheet]));
  }
  assert.equal(setWallHeight(wall, "2.5", sheet, condition).computed.area_sf, 75);
});

test("an inherited wall ignores stale height data", () => {
  assert.deepEqual(priceShape({ ...wall, height_source: "condition", height_ft: 12 },
    sheet.dims, sheet.feet_per_px, condition), { area_sf: 270, perimeter_lf: 30 });
});

test("the API accepts zero, clears it, and rejects invalid heights without adding a measurement", () => {
  const session = new Session({ sheets: [sheet], conditions: [condition] });
  const created = session.commit_measurement({ ...wall, height_ft: 0 });
  assert.equal(created.computed.area_sf, 0);
  session.set_measurement_height({ shape_id: created.id, height: 12 });
  session.set_measurement_height({ shape_id: created.id, height: 0 });
  assert.equal(session.shape(created.id).computed.area_sf, 0);
  session.clear_measurement_height({ shape_id: created.id });
  assert.equal(session.shape(created.id).computed.area_sf, 270);
  for (const height of [null, "", false, -1, Infinity]) {
    assert.throws(() => session.commit_measurement({ ...wall, height_ft: height }));
    assert.throws(() => session.set_measurement_height({ shape_id: created.id, height }));
  }
  assert.equal(session.shapes.length, 1);
});

test("the metric API converts height to feet and still accepts zero", () => {
  const session = new Session({ units: "metric", sheets: [sheet], conditions: [condition], shapes: [wall] });
  session.set_measurement_height({ shape_id: wall.id, height: 3.048 });
  assert.equal(session.shape(wall.id).computed.area_sf, 300);
  session.set_measurement_height({ shape_id: wall.id, height: 0 });
  assert.equal(session.shape(wall.id).computed.area_sf, 0);
});
