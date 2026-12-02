import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Session, UserError } from "../src/api.js";
import { scaleFromLabel } from "../src/scale.js";

const here = dirname(fileURLToPath(import.meta.url));
const demo = () => JSON.parse(readFileSync(join(here, "../fixtures/demo-project.json"), "utf8"));

test("a saved project loads into a session", () => {
  const { session, notes } = Session.load(demo());
  assert.deepEqual(notes, []);
  assert.equal(session.projectName, "Northgate Medical Fit-Out");
  assert.equal(session.shapes.length, 9);
  assert.equal(session.units, "imperial");
});

test("the report rolls the loaded project up", () => {
  const { session } = Session.load(demo());
  const r = session.report();
  const lvt = r.conditions.find((c) => c.finish_tag === "LVT-1");
  assert.ok(lvt.floor_sf > 0);
  assert.equal(r.totals.ea, 1);
  assert.ok(r.by_sheet.length >= 2);
});

test("save then load gives the same report", () => {
  const { session } = Session.load(demo());
  const before = session.report();
  const { session: again } = Session.load(session.save());
  assert.deepEqual(again.report(), before);
});

test("unknown ids fail with a message naming what to change", () => {
  const { session } = Session.load(demo());
  assert.throws(() => session.sheet("NOPE"), UserError);
  assert.throws(() => session.condition("nope"), UserError);
  assert.throws(() => session.shape("nope"), UserError);
});

test("committing a measurement prices it against its sheet", () => {
  const { session } = Session.load(demo());
  const res = session.commit_measurement({
    sheet_id: "A101", condition_id: "c-floor", measure_role: "floor_area",
    verts_norm: [[0.6, 0.6], [0.7, 0.6], [0.7, 0.7], [0.6, 0.7]],
    label: "103 Office",
  });
  assert.ok(res.computed.area_sf > 0);
  assert.equal(session.shapes.length, 10);
  const made = session.shape(res.id);
  assert.equal(made.origin.actor, "agent");
  assert.equal(made.origin.reviewed, false);
});

test("committing refuses geometry it cannot price", () => {
  const { session } = Session.load(demo());
  assert.throws(() => session.commit_measurement({
    sheet_id: "A101", condition_id: "c-floor", measure_role: "floor_area", verts_norm: [],
  }), UserError);
});

test("setting the scale on a fresh sheet prices the work already on it", () => {
  const session = new Session({
    sheets: [{ sheet_id: "A201", dims: { w: 1000, h: 1000 }, feet_per_px: null }],
    conditions: [{ id: "c1", finish_tag: "LVT-1" }],
    shapes: [],
  });
  session.commit_measurement({
    sheet_id: "A201", condition_id: "c1", measure_role: "floor_area",
    verts_norm: [[0, 0], [0.2, 0], [0.2, 0.1], [0, 0.1]],
  });
  const res = session.set_sheet_scale({ sheet_id: "A201", label: '1/4" = 1\'-0"' });
  assert.equal(res.changed, true);
  assert.equal(res.standard_label, '1/4" = 1\'-0"');
  assert.equal(session.sheet("A201").feet_per_px, scaleFromLabel('1/4" = 1\'-0"').feet_per_px);
  assert.ok(session.shapes[0].computed.area_sf > 0);
});

test("setting the same scale again is a no-op", () => {
  const { session } = Session.load(demo());
  const res = session.set_sheet_scale({ sheet_id: "A101", label: '1/8" = 1\'-0"' });
  assert.equal(res.changed, false);
});

test("the scale tool takes exactly one way of saying it", () => {
  const { session } = Session.load(demo());
  assert.throws(() => session.set_sheet_scale({ sheet_id: "A101" }), /exactly one/);
  assert.throws(() => session.set_sheet_scale({
    sheet_id: "A101", label: '1/4" = 1\'-0"', ratio: 50,
  }), /exactly one/);
});

test("the scale tool refuses a note it cannot read", () => {
  const { session } = Session.load(demo());
  assert.throws(() => session.set_sheet_scale({ sheet_id: "A101", label: "NOT A SCALE" }), /drawing scale/);
});

test("recalibrating a sheet that carries reviewed work is refused", () => {
  const { session } = Session.load(demo());
  const s = session.shape("shp-floor-a");
  s.origin = { ...s.origin, reviewed: true };
  assert.throws(() => session.set_sheet_scale({ sheet_id: "A101", label: '1/4" = 1\'-0"' }), /reviewed/);
});

test("list_measurements describes what the canvas would show", () => {
  const { session } = Session.load(demo());
  const rows = session.list_measurements({ sheet_id: "A102" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].finish_tag, "P-2");
  assert.match(rows[0].describe, /wall/);
});

test("duplicating a measurement adds one to the sheet", () => {
  const { session } = Session.load(demo());
  const before = session.shapes.length;
  const { ids } = session.duplicate_measurement({ shape_id: "shp-floor-a" });
  assert.equal(ids.length, 1);
  assert.equal(session.shapes.length, before + 1);
});

test("invalid roles and coordinates fail before adding a measurement", () => {
  const { session } = Session.load(demo());
  const before = session.save();
  const input = { sheet_id: "A101", condition_id: "c-wall", measure_role: "surface_area",
    verts_norm: [[0, 0], [0.3, 0]] };
  for (const override of [
    { measure_role: "wall" }, { verts_norm: [[0, 0]] },
    { verts_norm: [[0, 0], [NaN, 0]] }, { verts_norm: [[0, 0], [Infinity, 0]] },
    { verts_norm: [[0, 0], [1.1, 0]] }, { verts_norm: [[0, 0], ["0.3", 0]] },
    { verts_norm: [[0, 0], null] }, { height_ft: -1 },
    { measure_role: "floor_area", verts_norm: [[0, 0], [0.3, 0]] },
  ]) {
    assert.throws(() => session.commit_measurement({ ...input, ...override }), UserError);
    assert.deepEqual(session.save(), before);
  }
});

test("committed geometry cannot be changed by mutating the caller's vertices", () => {
  const { session } = Session.load(demo());
  const points = [[0, 0], [0.3, 0]];
  const created = session.commit_measurement({ sheet_id: "A101", condition_id: "c-wall",
    measure_role: "surface_area", verts_norm: points });
  points[1][0] = 0.9;
  assert.deepEqual(session.shape(created.id).verts_norm, [[0, 0], [0.3, 0]]);
});

test("invalid height edits return UserError and leave the session unchanged", () => {
  const { session } = Session.load(demo());
  const wall = session.shapes.find((shape) => shape.measure_role === "surface_area");
  const before = session.save();
  for (const height of [-1, Infinity, "invalid", null, false]) {
    assert.throws(() => session.set_measurement_height({ shape_id: wall.id, height }), UserError);
    assert.throws(() => session.set_condition_height({ condition_id: wall.condition_id, height }), UserError);
    assert.deepEqual(session.save(), before);
  }
});


test("report validation uses UserError and leaves the session unchanged", () => {
  for (const area of [100, Infinity]) {
    const session = new Session({ conditions: [{ id: "c", finish_tag: "F" }],
      shapes: [{ condition_id: "c", measure_role: "deduct", computed: { area_sf: area } }] });
    const before = structuredClone(session.shapes);
    assert.throws(() => session.report(), error => error instanceof UserError &&
      /deductions exceed|finite/i.test(error.message));
    assert.deepEqual(session.shapes, before);
  }
});
