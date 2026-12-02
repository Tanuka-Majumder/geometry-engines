import test from "node:test";
import assert from "node:assert/strict";
import { repriceSheet, shapesAffectedByRecalibration } from "../src/recalibrate.js";
import { priceShape } from "../src/pricing.js";
import { deleteCutout } from "../src/editing.js";

const dims = { w: 1000, h: 1000 };
const conditions = [
  { id: "c-floor", finish_tag: "LVT-1" },
  { id: "c-wall", finish_tag: "P-2", height_ft: 9 },
  { id: "c-base", finish_tag: "RB-1", thickness_in: 6 },
];

const price = (s, fpp) =>
  ({ ...s, computed: priceShape(s, dims, fpp, conditions.find((c) => c.id === s.condition_id)) });

const floor = () => price({
  id: "f", sheet_id: "A101", condition_id: "c-floor", measure_role: "floor_area",
  verts_norm: [[0, 0], [0.2, 0], [0.2, 0.1], [0, 0.1]],
}, 0.1);

const wall = () => price({
  id: "w", sheet_id: "A101", condition_id: "c-wall", measure_role: "surface_area",
  verts_norm: [[0, 0], [0.3, 0]],
}, 0.1);

const counted = () => price({
  id: "n", sheet_id: "A101", condition_id: "c-base", measure_role: "count",
  verts_norm: [[0.5, 0.5]],
}, 0.1);

test("geometry does not move when the scale changes", () => {
  const before = floor();
  const [after] = repriceSheet([before], dims, 0.2, conditions);
  assert.deepEqual(after.verts_norm, before.verts_norm);
});

test("doubling the scale quadruples a plan area", () => {
  const [after] = repriceSheet([floor()], dims, 0.2, conditions);
  assert.equal(after.computed.area_sf, 800);
  assert.equal(after.computed.perimeter_lf, 120);
});

test("a wall's area follows its length, which is linear in the scale", () => {
  const [after] = repriceSheet([wall()], dims, 0.2, conditions);
  assert.equal(after.computed.perimeter_lf, 60);
  assert.equal(after.computed.area_sf, 540);
});

test("a count is not a dimension and survives recalibration untouched", () => {
  const before = counted();
  const [after] = repriceSheet([before], dims, 0.2, conditions);
  assert.equal(after, before);
  assert.deepEqual(after.computed, { count: 1 });
});

test("recalibrating back gives the original numbers", () => {
  const before = floor();
  const [mid] = repriceSheet([before], dims, 0.2, conditions);
  const [back] = repriceSheet([mid], dims, 0.1, conditions);
  assert.deepEqual(back.computed, before.computed);
});

test("shapesAffectedByRecalibration names the dimensional work on one sheet", () => {
  const shapes = [floor(), wall(), counted(),
    { ...floor(), id: "other", sheet_id: "A102" }];
  const hit = shapesAffectedByRecalibration(shapes, "A101");
  assert.deepEqual(hit.map((s) => s.id).sort(), ["f", "w"]);
});

test("a known previous scale still squares floor area and keeps vertical legs fixed", () => {
  const run = price({ id: "run", condition_id: "c-base", measure_role: "linear",
    verts_norm: [[0, 0], [0.3, 0]], rise_ft: 2, drop_ft: 8 }, 0.1);
  const [area, linear] = repriceSheet([floor(), run], dims, 0.2, conditions, 0.1);
  assert.deepEqual(area.computed, { area_sf: 800, perimeter_lf: 120 });
  assert.deepEqual(linear.computed, { area_sf: 35, perimeter_lf: 70, plan_lf: 60, vertical_lf: 10 });
});

test("removing a cutout after recalibration restores quantities at the new scale", () => {
  const uncut = floor();
  const hole = [[0.05, 0.02], [0.09, 0.02], [0.09, 0.06], [0.05, 0.06]];
  const parent = price({ ...uncut, verts_norm_voids: [hole] }, 0.1);
  const cut = price({ id: "cut", condition_id: "c-floor", measure_role: "deduct",
    verts_norm: hole, cuts_shape_id: parent.id,
    origin: { parent_prev: { verts_norm: uncut.verts_norm, computed: uncut.computed } } }, 0.1);
  const repriced = repriceSheet([parent, cut], dims, 0.2, conditions, 0.1);
  const restored = deleteCutout(repriced, "cut").shapes[0];
  assert.deepEqual(restored.computed, { area_sf: 800, perimeter_lf: 120 });
  assert.equal(restored.verts_norm_voids, undefined);
  assert.equal(cut.origin.parent_prev.computed.area_sf, 200);
});
