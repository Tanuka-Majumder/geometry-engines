import test from "node:test";
import assert from "node:assert/strict";
import { Session } from "../src/api.js";
import { measurementBreakdown } from "../src/rollup.js";
import { wallScheduleToCsv, conditionRowsToCsv, sheetRowsToCsv } from "../src/exportCsv.js";

const sheet = { sheet_id: "A", dims: { w: 1000, h: 1000 }, feet_per_px: null };
const condition = { id: "paint", finish_tag: "P", height_ft: 9,
  materials: [{ name: "Paint", per: 100, basis: "area" }] };
const wall = { sheet_id: "A", condition_id: "paint", measure_role: "surface_area",
  verts_norm: [[0, 0], [0.3, 0]] };

test("uncalibrated measurements remain unknown through reporting and saving", () => {
  const session = new Session({ sheets: [sheet], conditions: [condition] });
  const created = session.commit_measurement(wall);
  assert.deepEqual(created.computed, {});
  const [listed] = session.list_measurements();
  assert.equal(listed.measurement_status, "unmeasured");
  assert.match(listed.describe, /not measured/);
  const [detail] = measurementBreakdown(session.shapes, "paint", condition);
  assert.equal(detail.sf, null);
  assert.equal(detail.lf, null);
  assert.equal(detail.measurement_status, "unmeasured");
  const report = session.report();
  assert.equal(report.totals.complete, false);
  assert.equal(report.totals.unmeasured_count, 1);
  assert.equal(report.conditions[0].materials[0].qty, null);
  assert.ok(wallScheduleToCsv(session.shapes, session.conditions).endsWith("A,P,,,9,,condition,unmeasured"));
  assert.ok(conditionRowsToCsv(report.conditions).endsWith("incomplete,0"));
  assert.ok(sheetRowsToCsv(report.by_sheet).endsWith("incomplete,0"));
  const loaded = Session.load(JSON.parse(JSON.stringify(session.save()))).session;
  assert.deepEqual(loaded.shape(created.id).computed, {});
  loaded.set_sheet_scale({ sheet_id: "A", calibrate: { feet: 10, pixels: 100 } });
  assert.deepEqual(loaded.shape(created.id).computed, { area_sf: 270, perimeter_lf: 30 });
  assert.equal(loaded.report().totals.complete, true);
  assert.equal(loaded.report().conditions[0].materials[0].qty, 3);
});

test("an explicit zero height is measured only after its length can be measured", () => {
  const session = new Session({ sheets: [{ ...sheet }], conditions: [condition] });
  const created = session.commit_measurement({ ...wall, height_ft: 0 });
  assert.deepEqual(created.computed, {});
  session.set_sheet_scale({ sheet_id: "A", calibrate: { feet: 10, pixels: 100 } });
  assert.deepEqual(session.shape(created.id).computed, { area_sf: 0, perimeter_lf: 30 });
  assert.equal(session.list_measurements()[0].measurement_status, "measured");
  assert.equal(session.report().totals.complete, true);
});

test("count measurements do not require calibration", () => {
  const session = new Session({ sheets: [sheet], conditions: [condition] });
  session.commit_measurement({ ...wall, measure_role: "count", verts_norm: [[0, 0]] });
  assert.equal(session.report().totals.ea, 1);
  assert.equal(session.report().totals.complete, true);
});

test("irreconcilable legacy walls keep quantities but cannot produce a misleading equation or order", () => {
  const { session, notes } = Session.load({ schema: "takeoff.canvas.v1", sheets: [sheet],
    conditions: [condition], shapes: [{ ...wall, id: "broken", computed: { area_sf: 180, perimeter_lf: 0 } }] });
  const [listed] = session.list_measurements();
  assert.equal(listed.measurement_status, "inconsistent");
  assert.equal(listed.height_ft, null);
  assert.equal(listed.computed.area_sf, 180);
  assert.match(listed.describe, /need review/);
  assert.ok(!listed.describe.includes(" x "));
  assert.ok(notes.some((note) => /cannot be reconciled/.test(note)));
  assert.equal(session.report().totals.inconsistent_count, 1);
  assert.equal(session.report().conditions[0].materials[0].qty, null);
  assert.ok(wallScheduleToCsv(session.shapes, session.conditions).endsWith("A,P,,0,,180,condition,inconsistent"));
  const loaded = Session.load(JSON.parse(JSON.stringify(session.save()))).session;
  assert.deepEqual(loaded.list_measurements(), session.list_measurements());
});


test("missing border area keeps linear reports and orders incomplete across reloads", () => {
  const trim = { id: "trim", finish_tag: "T", thickness_in: 12,
    materials: [{ name: "Finish", basis: "area", per: 1 }] };
  let session = new Session({ sheets: [{ ...sheet, feet_per_px: 0.1 }], conditions: [trim],
    shapes: [{ id: "run", sheet_id: "A", condition_id: "trim", measure_role: "linear",
      verts_norm: [[0, 0], [0.1, 0]], computed: { perimeter_lf: 10 } }] });
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(session.shape("run").computed, { perimeter_lf: 10 });
    assert.equal(session.list_measurements()[0].measurement_status, "unmeasured");
    const detail = measurementBreakdown(session.shapes, "trim", trim)[0];
    assert.equal(detail.lf, 10);
    assert.equal(detail.sf, null);
    const report = session.report();
    assert.equal(report.totals.complete, false);
    assert.equal(report.conditions[0].materials[0].qty, null);
    assert.ok(conditionRowsToCsv(report.conditions).endsWith(",,incomplete,0"));
    assert.ok(sheetRowsToCsv(report.by_sheet).endsWith(",incomplete,0"));
    session = Session.load(JSON.parse(JSON.stringify(session.save()))).session;
  }
  session.set_sheet_scale({ sheet_id: "A", calibrate: { feet: 20, pixels: 100 } });
  assert.deepEqual(session.shape("run").computed, { perimeter_lf: 20, area_sf: 20 });
  assert.equal(session.report().totals.complete, true);
  assert.equal(session.report().conditions[0].materials[0].qty, 20);
  assert.equal(measurementBreakdown(session.shapes, "trim", trim)[0].sf, 20);
});

test("plain linear runs need only length and measured zero borders stay complete", () => {
  for (const [thickness_in, computed] of [[0, { perimeter_lf: 10 }],
    [12, { perimeter_lf: 0, area_sf: 0 }]]) {
    const session = new Session({ conditions: [{ id: "trim", finish_tag: "T", thickness_in }],
      shapes: [{ condition_id: "trim", measure_role: "linear", computed }] });
    assert.equal(session.list_measurements()[0].measurement_status, "measured");
    assert.equal(session.report().totals.complete, true);
  }
});

test("negative saved border areas are inconsistent and cannot produce orders", () => {
  const session = new Session({ conditions: [{ id: "trim", finish_tag: "T", thickness_in: 12 }],
    shapes: [{ condition_id: "trim", measure_role: "linear", computed: { perimeter_lf: 10, area_sf: -1 } }] });
  assert.equal(session.list_measurements()[0].measurement_status, "inconsistent");
  assert.equal(session.report().totals.complete, false);
});
