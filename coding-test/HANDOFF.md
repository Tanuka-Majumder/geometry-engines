# Handoff

## Summary

Both starter suites passed, but several important behaviors were untested.
The wall-height feature now reaches editing, recalibration, persistence and
reporting; CAD previews support replacement updates, exact commit and full
cancellation. Follow-up review also corrected quantity, array and undo defects
that the first round of tests missed. All 159 takeoff tests and 109 CAD tests
pass in the supplied headless environment.

## Findings

| Finding | How it was found and confirmed |
| --- | --- |
| Zero height was treated as absence; copies and saved files lost height source. | Traced the model through editing and persistence. Tests distinguish inherited, positive and zero overrides across copy, reassignment, save/load and condition changes. |
| Legacy migration could combine a saved area with a different geometric length. | A saved 180 SF / 10 LF wall with 30 LF of geometry reported a false equation. Migration now infers 18 ft from the saved pair, preserves both quantities and reports the geometry mismatch. |
| Reports used the condition height instead of the wall height. | Compared readout, API, breakdown and CSV results for the same walls, including metric output. All use the common resolver. Irreconcilable records are marked for review instead of displaying an equation. |
| Missing calibration appeared as measured zero, and wall length was absent from material ordering. | Created an uncalibrated wall and a calibrated zero-height wall. The first stays unmeasured; the second retains its length and supplies linear supporting materials. |
| Recalibration and copying changed quantities incorrectly. | Fixed numerical examples exposed linear scaling of floor areas, scaled vertical legs, stale cutout snapshots, clipped edge copies and derived runs acquiring default rise/drop. |
| Imported scale ratios omitted the render factor; finite inputs could still overflow calculations. | Compared ratio, label and calibration entry paths. Overflow tests cover heights, scale division, floor repricing, material division, counts, totals and JSON/CSV boundaries. |
| Preview updates accumulated and commit replayed the transform. | Successive moves, rotation after movement and scale replacement exposed this. Tests now compare the displayed state with the committed state exactly. |
| Cancellation missed downstream state; undo could lose pending wire edits. | Nested-array checks cover cancel/undo/redo. A pending 6-unit rectangle previously returned to 50 units after undo, another move and recompute. Wires now rebuild from their properties. Frozen recomputes are rejected or cancel an active preview. |
| Arrays skipped necessary recomputes or retained populated state when empty. | Tests change both base and array, remove the base, restore old properties and move between zero and positive element counts. Empty wires are also cleared. |
| Circular rings depended on the base offset and could collapse to one point. | Offset-base tests check ring radii independently of base placement, including orientation and a nonvertical axis. Polar tests cover zero/one elements and clockwise full circles. |
| The measurement API accepted malformed geometry and retained caller-owned vertices. | Rejected-role/coordinate tests assert no mutation; another test changes the caller's vertices after committing. |

## Root causes

Truthiness conflated zero with absence. Cached quantities were reused across
geometry or scale changes, and historical migration mixed values from different
measurement bases. The partial feature also left separate reporting paths using
different height rules.

In CAD, composing against the displayed placement accumulated edits. Placement-only
restoration missed dependencies, while recompute shortcuts relied on proxy change
history that document undo does not restore. Empty-result returns and mixed
local/global coordinates caused separate array defects.

## Feature implementation

**Assessment A — per-wall height.** The model and setter entry points existed.
They now share source-aware height resolution through edits, copies, calibration,
persistence and all wall reports. Explicit zero overrides survive; clearing one
restores live inheritance. CSV retains existing columns and appends source/status
and wall-length fields where relevant.

Old unmarked zero heights keep their previous condition fallback. Migration
prefers saved area/length pairs when reconstructing a historical height; it uses
geometric length only when saved length is absent. Cached quantities stay intact
on load, with notes for discrepancies. Subsequent explicit recalibration uses
geometry. Impossible pairs remain available for correction but are marked
inconsistent and do not produce material orders.

A wall with saved quantities but no sheet calibration must be calibrated before
setting or clearing its own height, changing its inherited condition height, or
reassigning it to another condition. The edit otherwise fails without
changing any condition or measurement. Unmeasured walls still inherit changes.
Missing count quantities recover without calibration, while saved zero counts
stay zero. Reports reject deductions exceeding floor area instead of returning
negative order quantities. Report validation errors use the API's `UserError` type.
Partial dimensional caches retain their saved values and stay incomplete rather
than combining historical quantities with a fresh geometric measurement.
Linear runs with a positive border thickness require cached area as well as
length for a complete report. Missing area withholds orders; the breakdown
shows unknown area rather than zero.

**Assessment B — previewable placement.** The starter displayed a single move
or rotation. Preview now supports replaceable move/rotate/scale operations,
groups, exact commit and one undo step. Each update restarts from the original
document transaction. Cancel also restores Draft proxy change lists, which live
outside the transaction snapshot. Recompute failures roll back the session.
Mixed documents, nested transactions and frozen recomputes are guarded.
Preview geometry is checked after recompute and before commit; non-finite
coordinates or quantities cancel the session and restore dependent state.

Scale retains the existing command's semantics: wire points scale; objects
without their own points have only their positions scaled. No GUI or general
solid-scaling implementation was added. The FreeCAD and Part stand-ins are unchanged.

## Changes made

Commits separate wall-height semantics, persistence, reporting, preview updates,
transaction handling, array behavior and the later review corrections. Tests are
committed with their corresponding changes.

Related fixes include ratio conversion, cutout snapshots, boundary duplication,
derived-run copying, empty wires, input validation and arithmetic guards. These
were included because they affected quantities or the reliability of the two
features. The root README supplies commands and links; package READMEs explain
the added behavior.

## Verification

Run from the repository root; no dependency installation is needed:

```sh
node --test coding-test/takeoff/test/*.test.js
python -B coding-test/cad/run_tests.py
git diff --check
```

Tested on Windows with Node.js 24.22.3 and Python 3.12.4.

- **Supplied tests:** 98 takeoff and 75 CAD tests passed before changes. They
  cover basic measurements, editing, document operations and placements but miss
  many zero, replacement, migration and dependency combinations.
- **Added tests:** 61 takeoff and 34 CAD tests. They check quantities and shape
  coordinates, persistence, reporting consistency, incomplete-order handling,
  atomic failure and undo/recompute sequences. Follow-up cases reproduce every
  defect identified during review.
- **Baseline experiment:** ran the expanded suites against a temporary extraction
  of the original ZIP using the earlier 145-test takeoff and 107-test CAD suites.
  Takeoff produced 99 passes and 46 failures; CAD produced
  28 assertion failures and 7 errors across tests/subtests. The updated code
  passes all 159 and 109 tests. The initial repository's 64 files also match the
  ZIP after newline normalization.
- **Independent expectations:** numerical assertions use explicit arithmetic
  and coordinates, not a second call to the implementation. Examples include
  30 ft × 12 ft = 360 SF; doubling scale gives 60 ft × 12 ft = 720 SF. A 90-degree
  turn about (10, 10) takes (10, 20) to (0, 10). Ring radius checks are independent
  of the base's starting offset.
- **Manual/UI checks:** none. Verification used command-line tests and scripted
  baseline experiments. Real FreeCAD integration and performance were not measured.

## Regressions considered

Tests cover ordinary inheritance alongside overrides, clearing after reload,
metric conversion, CSV column order, counts without calibration, non-wall roles,
fixed vertical legs, cutout removal and copies at sheet boundaries. Large finite
values remain valid when their results are representable; overflow failures
leave the session unchanged.

CAD coverage includes groups and duplicate selections, pending changes before
preview, existing undo/redo history, dependent arrays, zero transforms, scale
replacement and recompute failure. The follow-up undo test performs another edit
before recomputing, rather than checking only the state immediately after undo.

## Unresolved

| Item | Next step and estimate |
| --- | --- |
| Impossible saved measurements, such as positive area with zero length, need an operator decision. | Values are retained and flagged. Resolve against the drawing; roughly 30–60 minutes per affected project. |
| Arbitrary corrupt imports and polygon-topology recovery are outside the current validation pass. | Define rejection/repair rules and add corrupt-import fixtures; 2–4 hours for an initial pass, with polygon repair separate. |
| Real-kernel behavior and large-document performance were not exercised. | Run preview/undo integration checks and benchmark transaction snapshots/rebuilds; roughly a day once that environment is available. |

## Assumptions

- Preserving historical quantities on load takes precedence over silently
  adopting a different default or geometric length. Inferred heights and
  discrepancies are reported. This migration policy should be confirmed before shipping.
- Incomplete reports expose known subtotals and `complete: false`; consumers
  must check completeness before ordering. Supporting-material quantities are
  null for an incomplete condition, and its CSV order cell is blank.
- `lf` remains explicit linear-run length. `wall_lf` is separate, and a material's
  linear basis adds both within its condition. Both are multiplied once. Material
  coverage remains based on measured quantities before waste, as in the starter;
  the `_net` fields separately expose waste-adjusted quantities.
- A copied derived run becomes an independent floor-level run with zero
  rise/drop, without retaining source-room links.
- A preview owns its transaction until it ends. Unrelated edits must not be
  interleaved. Selecting a base and its array transforms both, matching the
  existing modification commands.
- Circular rings use the configured center; the base remains the first element.
  Non-positive counts produce empty arrays; a one-element polar array contains
  the base regardless of sweep angle.

## Confidence

| Claim | Confidence | Evidence or limitation |
| --- | --- | --- |
| Wall editing, persistence and reporting | High for tested contracts | Cross-operation tests include zero, missing calibration, conflicting history and metric output. |
| Recalibration, copying and quantity guards | High for tested contracts | Fixed numerical expectations, atomic-failure checks and baseline failures. |
| Historical interpretation and material accounting policy | Moderate | Implemented and tested explicitly; business semantics still deserve product review. |
| Preview lifecycle and arrays in the supplied environment | High for tested contracts | State and coordinate checks cover nested dependencies, deferred edits and undo/redo. |
| Real FreeCAD integration and performance | Unverified | Only the supplied stand-ins were exercised. |

## AI and tools

Codex assisted implementation and regression tests, particularly wall-height
persistence and CAD dependency/undo behavior. Placement-only preview restoration
was rejected in favor of transaction rollback because it missed downstream state.
Checks used fixed quantity and coordinate expectations, Node/Python test runners,
and comparison against the original ZIP. Historical migration and material
accounting assumptions are documented above.

## Anything else

The brief's directory names differ from the archive. The root README points to
the actual packages and commands. CSV additions are appended, and existing
linear-run fields retain their meaning. Consumers adopting the new report fields
should also handle incomplete quantities explicitly.
