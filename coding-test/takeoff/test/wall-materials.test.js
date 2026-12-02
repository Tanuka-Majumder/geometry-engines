import test from "node:test";
import assert from "node:assert/strict";
import { Session } from "../src/api.js";
import { conditionRowsToCsv, sheetRowsToCsv } from "../src/exportCsv.js";

function project() {
  return new Session({
    sheets: ["A", "B"].map((sheet_id) => ({ sheet_id, dims: { w: 1000, h: 1000 }, feet_per_px: 0.1 })),
    conditions: [{ id: "paint", finish_tag: "P", height_ft: 9, multiplier: 2, waste_pct: 10,
      materials: [{ name: "Base", basis: "linear", per: 8 }, { name: "Paint", basis: "area", per: 100 }] }],
  });
}

test("zero-height walls still supply length for base material orders", () => {
  const session = project();
  session.commit_measurement({ sheet_id: "A", condition_id: "paint", measure_role: "surface_area",
    verts_norm: [[0, 0], [0.3, 0]], height_ft: 0 });
  const report = session.report();
  const row = report.conditions[0];
  assert.equal(row.wall_sf, 0);
  assert.equal(row.wall_lf, 60);
  assert.equal(row.wall_lf_net, 66);
  assert.equal(row.lf, 0, "the existing LF column still represents explicit linear runs");
  assert.equal(row.materials[0].basis_qty, 60);
  assert.equal(row.materials[0].qty, 8);
  assert.equal(row.materials[1].qty, 0);
  assert.equal(report.totals.wall_lf, 60);
  assert.equal(report.by_sheet[0].wall_lf, 60);
  assert.ok(conditionRowsToCsv(report.conditions, { units: "metric" }).endsWith(",18.29"));
  assert.ok(sheetRowsToCsv(report.by_sheet).endsWith(",60"));
});

test("wall and explicit run lengths contribute once each within their condition", () => {
  const session = project();
  session.commit_measurement({ sheet_id: "A", condition_id: "paint", measure_role: "surface_area",
    verts_norm: [[0, 0], [0.3, 0]], height_ft: 12 });
  session.commit_measurement({ sheet_id: "B", condition_id: "paint", measure_role: "linear",
    verts_norm: [[0, 0], [0.1, 0]] });
  const before = session.report();
  assert.equal(before.conditions[0].wall_lf, 60);
  assert.equal(before.conditions[0].lf, 20);
  assert.equal(before.conditions[0].materials[0].basis_qty, 80);
  assert.equal(before.conditions[0].materials[0].qty, 10);
  const loaded = Session.load(JSON.parse(JSON.stringify(session.save()))).session;
  assert.deepEqual(loaded.report(), before);
  loaded.set_condition_height({ condition_id: "paint", height: 15 });
  assert.equal(loaded.report().conditions[0].materials[0].qty, 10);
});
