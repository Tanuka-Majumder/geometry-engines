import test from "node:test";
import assert from "node:assert/strict";
import { Session } from "../src/api.js";
import { describeShape } from "../src/pricing.js";
import { measurementBreakdown } from "../src/rollup.js";
import { wallScheduleToCsv } from "../src/exportCsv.js";

function project() {
  const session = new Session({
    sheets: [{ sheet_id: "A", dims: { w: 1000, h: 1000 }, feet_per_px: 0.1 }],
    conditions: [{ id: "paint", finish_tag: "P-1", height_ft: 9 }],
  });
  for (const height of [undefined, 0, 12]) {
    session.commit_measurement({ sheet_id: "A", condition_id: "paint", measure_role: "surface_area",
      verts_norm: [[0, 0], [0.3, 0]], height_ft: height });
  }
  return session;
}

test("readout, API, breakdown and CSV agree on wall height and source", () => {
  const session = project();
  session.set_condition_height({ condition_id: "paint", height: 10 });
  const listed = session.list_measurements();
  const breakdown = measurementBreakdown(session.shapes, "paint", session.conditions[0]);
  const lines = wallScheduleToCsv(session.shapes, session.conditions).split("\n");
  assert.equal(lines[0], "Sheet,Finish,Label,Length LF,Height ft,Wall SF,Height source,Status");
  for (const [index, height] of [10, 0, 12].entries()) {
    const source = index === 0 ? "condition" : "override";
    assert.equal(listed[index].height_ft, height);
    assert.equal(listed[index].height_source, source);
    assert.equal(listed[index].computed.area_sf, 30 * height);
    assert.ok(listed[index].describe.includes(`30.00 LF x ${height.toFixed(2)} ft; ${source}`));
    assert.equal(breakdown[index].h, height);
    assert.equal(breakdown[index].sf, 30 * height);
    assert.equal(breakdown[index].height_source, source);
    assert.equal(lines[index + 1], `A,P-1,,30,${height},${30 * height},${source},measured`);
  }
  const loaded = Session.load(JSON.parse(JSON.stringify(session.save()))).session;
  assert.deepEqual(loaded.list_measurements(), listed);
});

test("metric CSV converts each wall's own height and preserves column order", () => {
  const session = project();
  const lines = wallScheduleToCsv(session.shapes, session.conditions, { units: "metric" }).split("\n");
  assert.equal(lines[0], "Sheet,Finish,Label,Length m,Height m,Wall m2,Height source,Status");
  assert.equal(lines[2], "A,P-1,,9.14,0,0,override,measured");
  assert.equal(lines[3], "A,P-1,,9.14,3.66,33.45,override,measured");
});

test("cleared heights and quoted labels survive reporting", () => {
  const session = project();
  session.clear_measurement_height({ shape_id: session.shapes[2].id });
  session.shapes[2].label = 'Room, "east"';
  const csv = wallScheduleToCsv(session.shapes, session.conditions);
  assert.ok(csv.endsWith('A,P-1,"Room, ""east""",30,9,270,condition,measured'));
  assert.equal(session.list_measurements()[2].height_source, "condition");
});

test("a measured zero count is not described as one", () => {
  assert.equal(describeShape({ measure_role: "count", computed: { count: 0 } }, { finish_tag: "F" }), "F - 0 EA");
});
