import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  buildTakeoffDocument, parseTakeoffDocument, healDocument, toJson, fromJson, emptyDocument,
} from "../src/document.js";
import { rollUpConditions, grandTotals } from "../src/rollup.js";
import { TAKEOFF_SCHEMA } from "../src/constants.js";

const here = dirname(fileURLToPath(import.meta.url));
const demo = () => JSON.parse(readFileSync(join(here, "../fixtures/demo-project.json"), "utf8"));

test("the fixture loads with no complaints", () => {
  const { doc, notes } = parseTakeoffDocument(demo());
  assert.deepEqual(notes, []);
  assert.equal(doc.schema, TAKEOFF_SCHEMA);
  assert.equal(doc.sheets.length, 2);
  assert.equal(doc.shapes.length, 9);
});

test("save then load does not move a number", () => {
  const { doc } = parseTakeoffDocument(demo());
  const before = grandTotals(rollUpConditions(doc.conditions, doc.shapes));
  const round = parseTakeoffDocument(
    buildTakeoffDocument({
      projectName: doc.project_name, sheets: doc.sheets,
      conditions: doc.conditions, shapes: doc.shapes,
    }),
  ).doc;
  const after = grandTotals(rollUpConditions(round.conditions, round.shapes));
  assert.deepEqual(after, before);
});

test("JSON text round-trips", () => {
  const { doc } = parseTakeoffDocument(demo());
  const { doc: back, notes } = fromJson(toJson(buildTakeoffDocument({
    projectName: doc.project_name, sheets: doc.sheets,
    conditions: doc.conditions, shapes: doc.shapes,
  })));
  assert.deepEqual(notes, []);
  assert.equal(back.shapes.length, doc.shapes.length);
});

test("a malformed file loads as an empty project rather than throwing", () => {
  const { doc, notes } = fromJson("{ not json");
  assert.deepEqual(doc, emptyDocument());
  assert.equal(notes.length, 1);
});

test("a measurement missing its role is dropped, and said so", () => {
  const raw = demo();
  raw.shapes.push({ id: "bad", sheet_id: "A101", condition_id: "c-floor", verts_norm: [] });
  const { doc, notes } = parseTakeoffDocument(raw);
  assert.equal(doc.shapes.length, 9);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /measurement/);
});

test("a bad multiplier is repaired at load and reported", () => {
  const raw = demo();
  raw.conditions[0].multiplier = 0;
  const { doc, notes } = parseTakeoffDocument(raw);
  assert.equal(doc.conditions[0].multiplier, 1);
  assert.ok(notes.some((n) => /multiplier/.test(n)));
});

test("heal prices a measurement that arrived carrying geometry only", () => {
  const raw = demo();
  const target = raw.shapes.find((s) => s.id === "shp-floor-a");
  delete target.computed;
  const { doc } = parseTakeoffDocument(raw);
  const { shapes, healed } = healDocument(doc);
  assert.equal(healed, 1);
  assert.ok(shapes.find((s) => s.id === "shp-floor-a").computed.area_sf > 0);
});

test("heal leaves an already-priced document alone", () => {
  const { doc } = parseTakeoffDocument(demo());
  const { healed } = healDocument(doc);
  assert.equal(healed, 0);
});

test("an unexpected schema loads anyway, with a note", () => {
  const raw = demo();
  raw.schema = "someone.elses.v9";
  const { doc, notes } = parseTakeoffDocument(raw);
  assert.equal(doc.shapes.length, 9);
  assert.ok(notes.some((n) => /schema/.test(n)));
});


test("count recovery needs no calibration and preserves measured zero", () => {
  for (const feet_per_px of [null, 0.1]) {
    const shapes = [undefined, {}, { count: 0 }].map((computed, i) => ({
      id: String(i), sheet_id: "A", condition_id: "c", measure_role: "count",
      verts_norm: [[0.5, 0.5]], computed,
    }));
    const original = structuredClone(shapes);
    const result = healDocument({ sheets: [{ sheet_id: "A", feet_per_px }], shapes });
    assert.equal(result.healed, 2);
    assert.deepEqual(result.shapes.map(s => s.computed.count), [1, 1, 0]);
    assert.deepEqual(shapes, original);
    assert.equal(healDocument({ shapes: result.shapes }).healed, 0);
  }
});


test("partial dimensional caches are preserved rather than mixed with new geometry", () => {
  for (const measure_role of ["floor_area", "deduct", "linear"]) {
    const computed = measure_role === "linear" ? { area_sf: 7 } : { perimeter_lf: 10 };
    const shape = { id: "partial", sheet_id: "A", condition_id: "c", measure_role,
      verts_norm: [[0, 0], [1, 0], [1, 1]], computed };
    const result = healDocument({ sheets: [{ sheet_id: "A", dims: { w: 100, h: 100 }, feet_per_px: 1 }], shapes: [shape] });
    assert.equal(result.healed, 0);
    assert.deepEqual(result.shapes[0].computed, computed);
  }
});
