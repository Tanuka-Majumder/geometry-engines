import test from "node:test";
import assert from "node:assert/strict";
import { Session } from "../src/api.js";
import { buildTakeoffDocument, fromJson, toJson, parseTakeoffDocument } from "../src/document.js";
import { TAKEOFF_SCHEMA } from "../src/constants.js";
import { measurementBreakdown } from "../src/rollup.js";
import { wallScheduleToCsv } from "../src/exportCsv.js";

const sheet = { sheet_id: "A", dims: { w: 1000, h: 1000 }, feet_per_px: 0.1 };
const condition = { id: "paint", finish_tag: "P-1", height_ft: 9 };
const wall = {
  id: "wall", sheet_id: "A", condition_id: "paint", measure_role: "surface_area",
  verts_norm: [[0, 0], [0.3, 0]], computed: { area_sf: 270, perimeter_lf: 30 },
};
const document = (shapes) => ({
  schema: TAKEOFF_SCHEMA, sheets: [sheet], conditions: [condition], shapes,
});

test("JSON round trips preserve inherited, positive and zero heights", () => {
  const session = new Session({ sheets: [sheet], conditions: [condition], shapes: [wall] });
  const zero = session.commit_measurement({ ...wall, height_ft: 0 });
  const tall = session.commit_measurement({ ...wall, height_ft: 12 });
  const cleared = session.commit_measurement({ ...wall, height_ft: 6 });
  session.clear_measurement_height({ shape_id: cleared.id });
  const original = session.shapes.map((shape) => shape.computed);
  const { doc, notes } = fromJson(toJson(session.save()));
  assert.deepEqual(notes, []);
  const { session: loaded, healed } = Session.load(doc);
  assert.equal(healed, 0);
  assert.deepEqual(loaded.shapes.map((shape) => shape.computed), original);
  assert.equal(loaded.shape(zero.id).height_source, "override");
  assert.equal(loaded.shape(zero.id).height_ft, 0);
  assert.equal(loaded.shape(cleared.id).height_source, "condition");
  loaded.set_condition_height({ condition_id: "paint", height: 10 });
  assert.equal(loaded.shape(wall.id).computed.area_sf, 300);
  assert.equal(loaded.shape(cleared.id).computed.area_sf, 300);
  assert.equal(loaded.shape(zero.id).computed.area_sf, 0);
  assert.equal(loaded.shape(tall.id).computed.area_sf, 360);
});

test("legacy absent and zero heights keep their original condition fallback", () => {
  for (const height of [undefined, null, 0]) {
    const raw = document([{ ...wall, height_ft: height }]);
    const before = structuredClone(raw);
    const { session, notes, healed } = Session.load(raw);
    assert.deepEqual(raw, before);
    assert.deepEqual(notes, []);
    assert.equal(healed, 0);
    assert.equal(session.shape("wall").height_source, "condition");
    assert.deepEqual(session.shape("wall").computed, wall.computed);
    session.set_condition_height({ condition_id: "paint", height: 10 });
    assert.equal(session.shape("wall").computed.area_sf, 300);
  }
});

test("legacy positive heights become explicit overrides", () => {
  const { session, notes } = Session.load(document([
    { ...wall, height_ft: 12, computed: { area_sf: 360, perimeter_lf: 30 } },
  ]));
  assert.deepEqual(notes, []);
  assert.equal(session.shape("wall").height_source, "override");
  session.set_condition_height({ condition_id: "paint", height: 15 });
  assert.equal(session.shape("wall").computed.area_sf, 360);
});

test("legacy cached areas survive migration and later repricing", () => {
  for (const area of [0, 180, 123.45]) {
    const { session, notes, healed } = Session.load(document([
      { ...wall, computed: { area_sf: area, perimeter_lf: 30 } },
    ]));
    assert.equal(healed, 0);
    assert.equal(session.shape("wall").height_source, "override");
    assert.equal(session.shape("wall").height_ft, area / 30);
    assert.equal(session.shape("wall").computed.area_sf, area);
    assert.match(notes[0], /preserved its saved area/);
    const { session: loaded, notes: again } = Session.load(JSON.parse(toJson(session.save())));
    assert.deepEqual(again, []);
    loaded.set_condition_height({ condition_id: "paint", height: 15 });
    assert.equal(loaded.shape("wall").computed.area_sf, area);
    const duplicate = loaded.duplicate_measurement({ shape_id: "wall" });
    assert.equal(loaded.shape(duplicate.ids[0]).computed.area_sf, area);
  }
});

test("geometry-only legacy walls inherit and receive missing quantities", () => {
  const { session, healed } = Session.load(document([{ ...wall, computed: undefined }]));
  assert.equal(healed, 1);
  assert.equal(session.shape("wall").height_source, "condition");
  assert.deepEqual(session.shape("wall").computed, wall.computed);
});

test("new inherited walls ignore stale height fields after loading", () => {
  const { session, notes } = Session.load(document([
    { ...wall, height_source: "condition", height_ft: 99 },
  ]));
  assert.deepEqual(notes, []);
  session.set_condition_height({ condition_id: "paint", height: 10 });
  assert.equal(session.shape("wall").computed.area_sf, 300);
});

test("invalid explicit height records are reported instead of silently falling back", () => {
  for (const height of [undefined, null, -1, Infinity, "bad"]) {
    const { doc, notes } = parseTakeoffDocument(document([
      { ...wall, height_source: "override", height_ft: height },
    ]));
    assert.equal(doc.shapes.length, 0);
    assert.match(notes[0], /overridden wall height/);
  }
});

test("saving an inherited wall writes its source without adding height fields to other roles", () => {
  const saved = buildTakeoffDocument({ sheets: [sheet], conditions: [condition],
    shapes: [wall, { ...wall, id: "count", measure_role: "count" }] });
  assert.equal(saved.shapes[0].height_source, "condition");
  assert.equal(Object.hasOwn(saved.shapes[1], "height_source"), false);
});

test("unrecoverable legacy geometry keeps its quantity and reports the mismatch", () => {
  const { session, notes } = Session.load(document([
    { ...wall, verts_norm: [[0, 0], [0, 0]] },
  ]));
  assert.deepEqual(session.shape("wall").computed, wall.computed);
  assert.match(notes[0], /disagrees with its geometry/);
});

test("legacy height inference uses the saved length and reports conflicting geometry", () => {
  const raw = document([{ ...wall, computed: { area_sf: 180, perimeter_lf: 10 } }]);
  const { session, notes } = Session.load(raw);
  assert.equal(session.shape("wall").height_ft, 18);
  assert.deepEqual(session.shape("wall").computed, { area_sf: 180, perimeter_lf: 10 });
  assert.ok(notes.some((note) => /saved length disagrees/.test(note)));
  assert.ok(session.list_measurements()[0].describe.includes("10.00 LF x 18.00 ft"));
  const [row] = measurementBreakdown(session.shapes, "paint", condition);
  assert.equal(row.lf * row.h, row.sf);
  assert.ok(wallScheduleToCsv(session.shapes, session.conditions).endsWith("A,P-1,,10,18,180,override,measured"));
  const loaded = Session.load(JSON.parse(JSON.stringify(session.save()))).session;
  assert.deepEqual(loaded.list_measurements(), session.list_measurements());
  loaded.set_sheet_scale({ sheet_id: "A", calibrate: { feet: 20, pixels: 100 } });
  assert.deepEqual(loaded.shape("wall").computed, { area_sf: 1080, perimeter_lf: 60 });
});

test("legacy height can be recovered from saved quantities without a sheet scale", () => {
  const raw = document([{ ...wall, computed: { area_sf: 180, perimeter_lf: 10 } }]);
  raw.sheets = [{ ...sheet, feet_per_px: null }];
  const { session } = Session.load(raw);
  assert.equal(session.shape("wall").height_ft, 18);
  assert.equal(session.shape("wall").computed.area_sf, 180);
});

test("normal quantity rounding does not turn an inherited wall into an override", () => {
  const raw = document([{ ...wall, verts_norm: [[0, 0], [1 / 3, 0]],
    computed: { area_sf: 300, perimeter_lf: 33.33 } }]);
  const { session, notes } = Session.load(raw);
  assert.equal(session.shape("wall").height_source, "condition");
  assert.deepEqual(notes, []);
});

test("height edits require calibration for saved inherited quantities and fail atomically", () => {
  const raw = document([
    { ...wall, id: "calibrated", sheet_id: "B" },
    wall,
  ]);
  raw.sheets = [{ ...sheet, feet_per_px: null }, { ...sheet, sheet_id: "B" }];
  const { session } = Session.load(raw);
  const before = structuredClone(session.save());
  assert.throws(() => session.set_condition_height({ condition_id: "paint", height: 10 }), /Calibrate/);
  assert.deepEqual(session.save(), before);
  assert.equal(session.list_measurements()[1].measurement_status, "measured");

  session.set_sheet_scale({ sheet_id: "A", calibrate: { feet: 10, pixels: 100 } });
  session.set_condition_height({ condition_id: "paint", height: 10 });
  for (const shape of session.shapes) {
    assert.deepEqual(shape.computed, { area_sf: 300, perimeter_lf: 30 });
  }
  const loaded = Session.load(JSON.parse(toJson(session.save()))).session;
  assert.deepEqual(loaded.list_measurements(), session.list_measurements());
});

test("uncalibrated unmeasured walls follow height changes while saved overrides stay intact", () => {
  const raw = document([
    { ...wall, computed: {} },
    { ...wall, id: "override", height_source: "override", height_ft: 9 },
  ]);
  raw.sheets = [{ ...sheet, feet_per_px: null }];
  const { session } = Session.load(raw);
  session.set_condition_height({ condition_id: "paint", height: 10 });
  assert.deepEqual(session.shape("wall").computed, {});
  assert.equal(session.list_measurements()[0].height_ft, 10);
  assert.equal(session.list_measurements()[0].measurement_status, "unmeasured");
  assert.deepEqual(session.shape("override").computed, wall.computed);
  assert.equal(session.shape("override").height_ft, 9);
});


test("individual height edits preserve saved quantities until calibration is available", () => {
  for (const operation of ["set_measurement_height", "clear_measurement_height"]) {
    for (const height of [0, 12]) {
      const raw = document([{ ...wall, height_ft: height, height_source: "override",
        computed: { area_sf: 30 * height, perimeter_lf: 30 } }]);
      raw.sheets = [{ ...sheet, feet_per_px: null }];
      const { session } = Session.load(raw);
      const before = structuredClone(session.save());
      assert.throws(() => session[operation]({ shape_id: "wall", height: 10 }), /Calibrate/);
      assert.deepEqual(session.save(), before);
      session.set_sheet_scale({ sheet_id: "A", calibrate: { feet: 10, pixels: 100 } });
      session[operation]({ shape_id: "wall", height: 10 });
      assert.deepEqual(session.shape("wall").computed, {
        area_sf: operation === "set_measurement_height" ? 300 : 270, perimeter_lf: 30,
      });
      const loaded = Session.load(JSON.parse(toJson(session.save()))).session;
      assert.deepEqual(loaded.list_measurements(), session.list_measurements());
    }
  }
});

test("unmeasured walls can set and clear a height without calibration", () => {
  const raw = document([{ ...wall, computed: {} }]);
  raw.sheets = [{ ...sheet, feet_per_px: null }];
  const { session } = Session.load(raw);
  session.set_measurement_height({ shape_id: "wall", height: 0 });
  assert.equal(session.shape("wall").height_source, "override");
  assert.equal(session.shape("wall").height_ft, 0);
  assert.deepEqual(session.shape("wall").computed, {});
  session.clear_measurement_height({ shape_id: "wall" });
  assert.equal(session.shape("wall").height_source, "condition");
  assert.equal(session.list_measurements()[0].height_ft, 9);
  assert.deepEqual(session.shape("wall").computed, {});
});


test("partial legacy caches retain saved lengths until explicit recalibration", () => {
  for (const length of [0, 10]) {
    const raw = document([{ ...wall, computed: { perimeter_lf: length } }]);
    const before = structuredClone(raw);
    const { session, healed } = Session.load(raw);
    assert.equal(healed, 0);
    assert.deepEqual(raw, before);
    assert.deepEqual(session.shape("wall").computed, { perimeter_lf: length });
    assert.equal(session.list_measurements()[0].measurement_status, "unmeasured");
    assert.equal(session.report().totals.complete, false);
    const loaded = Session.load(JSON.parse(toJson(session.save()))).session;
    assert.deepEqual(loaded.shape("wall").computed, { perimeter_lf: length });
    loaded.set_sheet_scale({ sheet_id: "A", calibrate: { feet: 20, pixels: 100 } });
    assert.deepEqual(loaded.shape("wall").computed, { area_sf: 540, perimeter_lf: 60 });
  }
});
