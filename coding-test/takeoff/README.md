# takeoff-engine

The headless core of a construction takeoff application: measurement, scale,
roll-up, persistence, and the tool surface an assistant drives it through.
No DOM, no PDF library, no third-party dependency.

## Running it

```
npm test                       # or: node --test test/*.test.js
node --test test/scale.test.js # one file
node fixtures/build-fixture.mjs  # regenerate the demo project
```

Node 20 or newer. Nothing to install.

## Wall heights and saved projects

Walls with `height_source: "condition"` follow their condition's height.
Walls with `height_source: "override"` use their own `height_ft`, including
zero. Clearing an override sets the source back to `condition`.

The loader treats older records without a source as inherited unless they
have a positive height. An old unmarked zero retains the previous fallback
to the condition. Cached quantities are kept on load. If a legacy wall's
saved area disagrees with its height, the loader infers an override from the
saved area and saved length. Geometry supplies the length only when no saved
length exists. Differences between saved and geometric lengths produce a note;
loading does not rewrite the cached quantities. The inferred height is not
rounded. A positive area with zero length is retained but marked inconsistent,
so reports do not present a false height/area equation.

Copying and reassignment preserve the height source. Pasting and recalibration
measure geometry at the destination scale; they do not scale wall heights or
linear rise/drop values.

## Measurement status and ordering

A dimensional trace on a sheet without a scale has empty computed quantities,
not zero quantities. Counts do not require calibration. API listings and line
breakdowns expose `measurement_status`: `measured`, `unmeasured` or `inconsistent`.
CSV exports append a status column and leave missing measurement cells blank.

Condition, sheet and project reports expose `complete`, `unmeasured_count` and
`inconsistent_count`. Numeric totals retain the known subtotal when a report is
incomplete; consumers must check `complete` before ordering. Supporting-material
`qty` is null for an incomplete condition, and its CSV order cell is blank.
An explicit measured zero is complete and remains zero.

`lf` continues to mean explicit linear runs. Wall lengths are available as
`wall_lf` and, after waste, `wall_lf_net`. A supporting material with a `linear`
basis uses explicit run length plus wall length within its condition. Thus a
zero-height wall still contributes base length. As before, material coverage
uses the measured quantity after the condition multiplier, before waste.

Derived floor-level runs copy as independent runs with explicit zero rise/drop,
without retaining links to their source room. Arithmetic overflow is rejected
before edits are applied; save and CSV boundaries reject non-finite quantities.

If a legacy wall has saved quantities but its sheet has no calibration, changing
its inherited height, setting/clearing its own height, or reassigning its condition requires calibration
first. The rejected edit leaves the condition and all measurements unchanged.
Unmeasured walls can still inherit a new height. Changing the condition height
leaves walls with their own height untouched.

## The layers

```
        constants.js  num.js  units.js  geometry.js
                          |
                       scale.js        a drawing scale, from any of three doors
                          |
         model.js  --  pricing.js      what one measurement is worth
                          |
                   recalibrate.js      what a sheet is worth after a rescale
                          |
       rollup.js   multiplier.js       what a condition is worth
                          |
        document.js   editing.js       saving, loading, and editing
                          |
       exportCsv.js      api.js        what leaves the engine
```

| module | what it owns |
| --- | --- |
| `constants.js` | ids, the render baseline, palettes, the role vocabulary |
| `num.js` | rounding and "is this a number or an absence" |
| `geometry.js` | ring area and perimeter, run length, interior voids |
| `units.js` | imperial/metric at the edges; the engine is feet inside |
| `scale.js` | the standard scales, and reading a scale off a note, a calibration or imported metadata |
| `model.js` | the record shapes and their invariants, in prose and in guards |
| `pricing.js` | the one role-aware pricer every surface goes through |
| `recalibrate.js` | repricing a sheet when its scale changes |
| `rollup.js` | conditions, sheets, materials, the breakdown |
| `multiplier.js` | the one rule for a condition's multiplier |
| `document.js` | the saved document: build, parse, migrate, heal |
| `editing.js` | copy, paste, duplicate, set/clear a height, reassign, un-cut |
| `exportCsv.js` | the files an estimator hands to purchasing |
| `api.js` | a session and the named operations an assistant calls |

## Vocabulary

* **condition** — a finish or scope. Owns defaults and commercial knobs.
* **measurement** (a *shape* in the code) — one traced thing, in one role.
* **role** — `floor_area`, `deduct`, `surface_area` (a wall), `linear`, `count`.
* **sheet** — one drawing page. Has a scale, in `feet_per_px`.
* **feet_per_px** — real feet per image pixel, at `RENDER_SCALE`.
* **verts_norm** — a measurement's vertices, 0..1 of the sheet frame.
* **computed** — the cached quantities. Priced from `verts_norm` and the scale.
* **cut-out** — a deduct reconciled into a floor area's own geometry as a void.
  It carries the parent's frozen pre-cut snapshot so it can be undone later.

Missing count quantities are restored on load without sheet calibration. Saved
zero counts remain zero. Reports reject deductions exceeding measured floor
area; the measurements remain available for correction.

Loading a partial dimensional cache preserves its existing quantities and leaves
it incomplete. Only geometry-only records are automatically priced on load.
Report validation failures use `UserError`, matching the editing API.

A linear run with positive border thickness requires both length and area for a
complete report. Missing area leaves material orders unavailable and appears as
unknown in the breakdown; plain runs without thickness still need only length.
