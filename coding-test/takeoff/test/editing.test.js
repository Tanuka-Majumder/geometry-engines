import test from "node:test";
import assert from "node:assert/strict";
import {
  copyShape, pasteShapes, duplicateShape, setWallHeight, changeConditionHeight,
  reassignCondition, deleteCutout,
} from "../src/editing.js";
import { priceShape } from "../src/pricing.js";
import { Session } from "../src/api.js";

const sheetA = { sheet_id: "A101", dims: { w: 1000, h: 1000 }, feet_per_px: 0.1 };
const sheetB = { sheet_id: "A102", dims: { w: 1000, h: 1000 }, feet_per_px: 0.2 };
const conditions = [
  { id: "c-floor", finish_tag: "LVT-1" },
  { id: "c-wall", finish_tag: "P-2", height_ft: 9 },
  { id: "c-wall-tall", finish_tag: "P-9", height_ft: 14 },
];

const floor = () => {
  const s = {
    id: "f1", sheet_id: "A101", condition_id: "c-floor", measure_role: "floor_area",
    label: "101 Lobby", verts_norm: [[0.1, 0.1], [0.3, 0.1], [0.3, 0.2], [0.1, 0.2]],
  };
  return { ...s, computed: priceShape(s, sheetA.dims, sheetA.feet_per_px, conditions[0]) };
};

test("a copy carries geometry, role, condition and label but not identity", () => {
  const entry = copyShape(floor());
  assert.equal(entry.condition_id, "c-floor");
  assert.equal(entry.measure_role, "floor_area");
  assert.equal(entry.label, "101 Lobby");
  assert.equal(entry.id, undefined);
  assert.equal(entry.from_sheet, "A101");
});

test("a copy deep-copies its vertices", () => {
  const src = floor();
  const entry = copyShape(src);
  entry.verts_norm[0][0] = 0.9;
  assert.equal(src.verts_norm[0][0], 0.1);
});

test("pasting onto the same sheet nudges the copy so it is visible", () => {
  const [made] = pasteShapes([copyShape(floor())], sheetA, conditions);
  assert.ok(made.verts_norm[0][0] > 0.1);
  assert.notEqual(made.id, "f1");
});

test("pasting onto another sheet keeps the relative position and reprices", () => {
  const src = floor();
  const [made] = pasteShapes([copyShape(src)], sheetB, conditions);
  assert.deepEqual(made.verts_norm, src.verts_norm);
  // sheet B is at twice the feet-per-pixel, so the same ring is four times the area
  assert.equal(made.computed.area_sf, src.computed.area_sf * 4);
});

test("duplicate is copy followed by paste onto the same sheet", () => {
  const made = duplicateShape(floor(), sheetA, conditions);
  assert.equal(made.length, 1);
  assert.equal(made[0].sheet_id, "A101");
  assert.equal(made[0].origin.copied, true);
});

test("setWallHeight refuses a role that has no height", () => {
  assert.throws(() => setWallHeight(floor(), 9, sheetA, conditions[0]), /wall measurement/);
});

test("setWallHeight refuses a value that is not a length", () => {
  const wall = { id: "w", sheet_id: "A101", condition_id: "c-wall",
    measure_role: "surface_area", verts_norm: [[0.1, 0.1], [0.4, 0.1]] };
  assert.throws(() => setWallHeight(wall, -1, sheetA, conditions[1]), /non-negative/);
  assert.throws(() => setWallHeight(wall, NaN, sheetA, conditions[1]), /finite/);
});

test("setWallHeight reprices the wall at its own height", () => {
  const wall = { id: "w", sheet_id: "A101", condition_id: "c-wall",
    measure_role: "surface_area", verts_norm: [[0.1, 0.1], [0.4, 0.1]] };
  const next = setWallHeight(wall, 12, sheetA, conditions[1]);
  assert.equal(next.computed.perimeter_lf, 30);
  assert.equal(next.computed.area_sf, 360);
});

test("changing a condition's height re-flows the walls that follow it", () => {
  const wall = { id: "w", sheet_id: "A101", condition_id: "c-wall",
    measure_role: "surface_area", verts_norm: [[0.1, 0.1], [0.4, 0.1]] };
  const priced = { ...wall, computed: priceShape(wall, sheetA.dims, sheetA.feet_per_px, conditions[1]) };
  assert.equal(priced.computed.area_sf, 270);
  const res = changeConditionHeight(conditions, [priced], "c-wall", 12, [sheetA]);
  assert.equal(res.conditions.find((c) => c.id === "c-wall").height_ft, 12);
  assert.equal(res.shapes[0].computed.area_sf, 360);
});

test("changing a condition's height leaves other conditions alone", () => {
  const other = { id: "w2", sheet_id: "A101", condition_id: "c-wall-tall",
    measure_role: "surface_area", verts_norm: [[0.1, 0.1], [0.4, 0.1]] };
  const priced = { ...other, computed: priceShape(other, sheetA.dims, sheetA.feet_per_px, conditions[2]) };
  const res = changeConditionHeight(conditions, [priced], "c-wall", 20, [sheetA]);
  assert.equal(res.shapes[0].computed.area_sf, priced.computed.area_sf);
});

test("reassigning a condition reprices against the new condition's defaults", () => {
  const wall = { id: "w", sheet_id: "A101", condition_id: "c-wall",
    measure_role: "surface_area", verts_norm: [[0.1, 0.1], [0.4, 0.1]] };
  const next = reassignCondition(wall, "c-wall-tall", sheetA, conditions);
  assert.equal(next.condition_id, "c-wall-tall");
  assert.equal(next.computed.area_sf, 30 * 14);
});

test("deleting a reconciled cut-out restores its parent's pre-cut state", () => {
  const parentUncut = {
    id: "p", sheet_id: "A101", condition_id: "c-floor", measure_role: "floor_area",
    verts_norm: [[0, 0], [0.2, 0], [0.2, 0.2], [0, 0.2]],
  };
  const snapshot = {
    verts_norm: parentUncut.verts_norm,
    verts_norm_voids: undefined,
    computed: priceShape(parentUncut, sheetA.dims, sheetA.feet_per_px, conditions[0]),
  };
  const parentCut = {
    ...parentUncut,
    verts_norm_voids: [[[0.05, 0.05], [0.1, 0.05], [0.1, 0.1], [0.05, 0.1]]],
  };
  const cut = {
    id: "d", sheet_id: "A101", condition_id: "c-floor", measure_role: "deduct",
    verts_norm: parentCut.verts_norm_voids[0], cuts_shape_id: "p",
    origin: { method: "cutout_v1", cuts_shape_id: "p", parent_prev: snapshot },
  };
  const { shapes, restored } = deleteCutout([parentCut, cut], "d");
  assert.equal(restored, "p");
  assert.equal(shapes.length, 1);
  assert.deepEqual(shapes[0].computed, snapshot.computed);
  assert.equal(shapes[0].verts_norm_voids, undefined);
});

test("deleting a plain deduct just removes it", () => {
  const d = { id: "d", sheet_id: "A101", condition_id: "c-floor", measure_role: "deduct",
    verts_norm: [[0, 0], [0.1, 0], [0.1, 0.1]] };
  const { shapes, restored } = deleteCutout([floor(), d], "d");
  assert.equal(restored, null);
  assert.equal(shapes.length, 1);
});

test("duplicating a wall at the sheet edge does not shorten it", () => {
  const source = { id: "edge-wall", sheet_id: "A101", condition_id: "c-wall",
    measure_role: "surface_area", height_source: "override", height_ft: 12,
    verts_norm: [[0.8, 0.8], [0.99, 0.8]] };
  const [copy] = duplicateShape(source, sheetA, conditions);
  assert.deepEqual(copy.computed, { perimeter_lf: 19, area_sf: 228 });
  assert.equal(copy.verts_norm[1][0], 1);
  assert.deepEqual(source.verts_norm, [[0.8, 0.8], [0.99, 0.8]]);
});

test("duplicating a floor moves its cutout by the same amount without changing quantities", () => {
  const source = { ...floor(), verts_norm: [[0.8, 0.8], [1, 0.8], [1, 1], [0.8, 1]],
    verts_norm_voids: [[[0.85, 0.85], [0.9, 0.85], [0.9, 0.9], [0.85, 0.9]]] };
  for (const offset of [0.03, -0.9]) {
    const [copy] = duplicateShape(source, sheetA, conditions, offset);
    assert.deepEqual(copy.computed, { area_sf: 375, perimeter_lf: 100 });
    const dx = copy.verts_norm[0][0] - source.verts_norm[0][0];
    assert.ok(Math.abs(copy.verts_norm_voids[0][0][0] - source.verts_norm_voids[0][0][0] - dx) < 1e-12);
    assert.ok(copy.verts_norm.every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1));
  }
});

test("derived runs stay floor-level after copying without retaining source links", () => {
  const condition = { id: "base", finish_tag: "B-1", rise_ft: 2, drop_ft: 8 };
  const source = { id: "derived", sheet_id: "A101", condition_id: condition.id,
    measure_role: "linear", verts_norm: [[0, 0], [0.3, 0]],
    origin: { derived: { from_shape_id: "room", gross_lf: 30, openings_lf: 0 } } };
  const clipboard = copyShape(source);
  assert.equal(clipboard.origin, undefined);
  for (const target of [sheetA, sheetB]) {
    const [copy] = pasteShapes([clipboard], target, [condition]);
    assert.equal(copy.origin.derived, undefined);
    assert.equal(copy.rise_ft, 0);
    assert.equal(copy.drop_ft, 0);
    assert.equal(copy.computed.perimeter_lf, target.sheet_id === "A101" ? 30 : 60);
    const session = new Session({ sheets: [target], conditions: [condition], shapes: [copy] });
    const loaded = Session.load(JSON.parse(JSON.stringify(session.save()))).session;
    const repriced = priceShape(loaded.shapes[0], target.dims, target.feet_per_px,
      { ...condition, rise_ft: 20, drop_ft: 80 });
    assert.deepEqual(repriced, copy.computed);
  }
  const [duplicate] = duplicateShape(source, sheetA, [condition]);
  assert.equal(duplicate.computed.perimeter_lf, 30);
  assert.equal(source.rise_ft, undefined);
});
