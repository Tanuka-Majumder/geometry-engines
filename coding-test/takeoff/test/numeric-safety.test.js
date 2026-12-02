import test from "node:test";
import assert from "node:assert/strict";
import { Session, UserError } from "../src/api.js";
import { scaleFromCalibration, scaleFromRatio } from "../src/scale.js";
import { toJson } from "../src/document.js";
import { round2 } from "../src/num.js";
import { rollUpConditions } from "../src/rollup.js";
import { wallScheduleToCsv, conditionRowsToCsv } from "../src/exportCsv.js";

function project() {
  const session = new Session({
    sheets: [{ sheet_id: "A", dims: { w: 1000, h: 1000 }, feet_per_px: 0.1 }],
    conditions: [{ id: "paint", finish_tag: "P", height_ft: 9 }],
  });
  session.commit_measurement({ sheet_id: "A", condition_id: "paint", measure_role: "surface_area",
    verts_norm: [[0, 0], [0.3, 0]] });
  return session;
}

test("finite heights that overflow area are rejected without changing any records", () => {
  const session = project();
  const before = session.save();
  assert.throws(() => session.set_measurement_height({ shape_id: session.shapes[0].id, height: 1e308 }), UserError);
  assert.deepEqual(session.save(), before);
  assert.throws(() => session.set_condition_height({ condition_id: "paint", height: 1e308 }), UserError);
  assert.deepEqual(session.save(), before);
  assert.throws(() => session.commit_measurement({ sheet_id: "A", condition_id: "paint", measure_role: "surface_area",
    verts_norm: [[0, 0], [0.3, 0]], height_ft: 1e308 }), UserError);
  assert.deepEqual(session.save(), before);
});

test("overflow and underflow in calibration never become valid scales", () => {
  assert.equal(scaleFromCalibration({ feet: 1e308, pixels: 1e-308 }), null);
  assert.equal(scaleFromCalibration({ feet: Number.MIN_VALUE, pixels: 1e308 }), null);
  assert.equal(scaleFromRatio(Number.MIN_VALUE), null);
  const session = project();
  const before = session.save();
  assert.throws(() => session.set_sheet_scale({ sheet_id: "A", calibrate: { feet: 1e308, pixels: 1e-308 } }), UserError);
  assert.deepEqual(session.save(), before);
});

test("a finite scale that overflows floor area leaves the entire recalibration unchanged", () => {
  const session = project();
  session.commit_measurement({ sheet_id: "A", condition_id: "paint", measure_role: "floor_area",
    verts_norm: [[0, 0], [0.3, 0], [0.3, 0.2], [0, 0.2]] });
  const before = session.save();
  assert.throws(() => session.set_sheet_scale({ sheet_id: "A", calibrate: { feet: 1e300, pixels: 1 } }), UserError);
  assert.deepEqual(session.save(), before);
});

test("non-finite quantities cannot be silently saved as null or exported", () => {
  for (const value of [NaN, Infinity, -Infinity]) {
    const session = project();
    session.shapes[0].computed.area_sf = value;
    assert.throws(() => session.save(), /finite/);
    assert.throws(() => toJson({ computed: { area_sf: value } }), /finite/);
    assert.throws(() => session.report(), /finite/);
    assert.throws(() => wallScheduleToCsv(session.shapes, session.conditions), /finite/);
    assert.throws(() => conditionRowsToCsv([{ floor_sf: 0, wall_sf: 0, border_sf: 0,
      total_sf: 0, lf: 0, total_sf_net: 0, ea: value }]), /finite/);
  }
});

test("large representable quantities survive rounding and JSON without overflow", () => {
  assert.equal(round2(1e300), 1e300);
  assert.equal(round2(1.005), 1.01);
  const session = project();
  session.shapes[0].verts_norm = [[0, 0], [0.01, 0]];
  session.set_measurement_height({ shape_id: session.shapes[0].id, height: 1e300 });
  const saved = JSON.parse(toJson(session.save()));
  assert.equal(saved.shapes[0].computed.area_sf, 1e300);
  assert.equal(session.report().totals.wall_sf, 1e300);
});

test("overflow in supporting-material division or multiplied totals is rejected", () => {
  const shape = { measure_role: "floor_area", condition_id: "c", computed: { area_sf: 1e300 } };
  assert.throws(() => rollUpConditions([{ id: "c", multiplier: 1e300 }], [shape]), /finite/);
  assert.throws(() => rollUpConditions([{ id: "c", materials: [{ name: "M", per: 1e-300 }] }], [shape]), /finite/);
  assert.throws(() => rollUpConditions([{ id: "c", multiplier: 1e308 }],
    [{ condition_id: "c", measure_role: "count", computed: { count: 3 } }]), /finite/);
});
