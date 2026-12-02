# Handoff

## Summary

Both supplied suites passed at the start, but they missed several cases where
the displayed or stored result was wrong. Wall heights now retain their source
through edits, recalibration, persistence and reporting, including explicit zero.
CAD previews replace earlier updates, commit exactly what is displayed, and
cancel through a document transaction that restores dependent objects too.
The final suites contain 129 takeoff tests and 102 CAD tests, all passing in the
provided headless environment; limitations and migration decisions are below.

## Findings

| Finding | How it was found | How it was confirmed |
| --- | --- | --- |
| Zero wall height fell back to the condition. Clearing an override left an ambiguous zero. | Traced height resolution and the editing setters. | A 30 ft wall at an explicit 0 ft now has 0 SF and retains 30 LF; clearing it restores live inheritance. |
| Copies dropped zero heights and the height source; saved documents omitted the source. | Compared clipboard and document field lists with the model. | Copy/paste, duplicate, reassignment and JSON round-trip tests cover inherited, positive and zero heights. |
| Old saved areas could disagree with the current default. | Compared legacy records with geometry-based pricing. | Migration tests preserve stored areas, including zero, through reload, condition changes and duplication. |
| Recalibration scaled cached quantities rather than remeasuring geometry. Cutout snapshots retained old quantities. | Followed the path used when a previous scale was supplied. | Doubling scale quadruples a floor's area, doubles wall length, leaves vertical legs fixed, and updates the snapshot used when removing a cutout. |
| Reports quoted a condition height even when a wall used an override. Zero counts also displayed as one. | Compared readout, CSV, API and breakdown implementations. | Shared fixtures check actual height, source and area across each surface, including metric CSV and a zero count. |
| Preview updates accumulated, and commit applied the transformation again. | Read the placement composition in update and commit. | Successive moves, rotation after movement, scale replacement, zero transforms and exact before/after state comparisons. |
| Cancel restored selected placements but left dependent geometry and pending changes behind. | Followed recompute dependencies and transaction behavior. | Nested-array tests compare points, placements, counts, placement lists, touch state and later recomputes after cancel, undo and redo. |
| An array could skip rebuilding when its own placement and its base changed together. Restore also missed the superclass change-tracking cleanup. | Checked the placement-only shortcut and the early return during restore. | Combined base/array edits and both existing-property and legacy-property restore paths. |
| Empty arrays and wires retained old derived state; polar counts of zero or one were mishandled. | Checked returns before publishing geometry. | Populated-to-empty-to-populated tests, removal of the base, one-element partial sweeps, and empty wires. |
| Circular arrays mixed local and global rotation frames. Clockwise full polar sweeps repeated an endpoint. | Compared the documented placement contract with the array formulas. | Known coordinates for translated/rotated bases, an offset center, a horizontal axis and a clockwise full circle. |
| Imported ratio scales omitted the rendering factor. | Compared the three scale-entry paths. | Ratio metadata, labels and calibration now agree for 1:20, 1:50, 1:100 and 1:500. |
| Duplicating near a sheet edge clipped individual vertices and changed quantities. | Checked the same-sheet paste offset. | A 19 ft edge wall stays 19 ft; a floor and its hole translate together without changing area or perimeter. |
| The measurement API accepted unsupported roles and malformed coordinates, and retained caller-owned geometry. | Checked the input boundary before pricing. | Invalid-input tests assert no session mutation; a separate test mutates the caller's input after commit. |

## Root causes

- **Absence was represented by truthiness.** This affected zero height, copied
  height fields, load-time healing and count readouts. Height source is now
  explicit, and a measured zero is retained.
- **A cache was treated as authoritative during a geometry change.** Scaling
  rounded cached values cannot correctly handle floor area, fixed vertical
  legs or stale measurements. Recalibration now goes through geometry pricing.
- **The feature stopped at individual functions.** Persistence and reporting
  still followed the old condition-only model. Reporting now uses the same
  height resolver as pricing; saved records retain the source.
- **Preview state was treated as a sequence of edits.** Reapplying to the
  displayed placement accumulated transformations. Restoring only the selected
  objects missed derived state. Each update now starts from the original
  transaction snapshot; commit keeps that displayed state without replaying it.
- **Early returns confused an empty result with no work to do.** Arrays and
  wires now publish empty derived state. The array placement-only shortcut was
  removed because it could not rule out simultaneous dependency changes.
- **Coordinate systems and scale baselines were mixed.** Circular rotations
  now use global centers, and imported ratios use the same image-pixel baseline
  as scale labels and calibration.

## Feature implementation

### Assessment A — per-wall height

The model and editing entry points already existed. The changes connect them
through pricing, copying, reassignment, recalibration, saving/loading and every
wall-reporting surface. Explicit overrides survive condition changes; clearing
one restores inheritance. CSV keeps its existing columns and appends
`Height source`; API and breakdown rows also expose the source.

Legacy records without a source retain the old positive-height override and
zero-height fallback behavior. Where a saved area disagrees with the current
geometry/default, the loader infers a height from saved area divided by geometric
length, retains the cached quantities, and returns a migration note. It does not
round the inferred height. An impossible inference is reported rather than
invented. No historical saved scale is silently rewritten.

No UI was added; this package is the headless engine. Arbitrary corrupt imports
and more complex polygon validity checks are not fully covered.

### Assessment B — previewable placement

The starter could display a single move or rotation. Preview now supports
replacement updates, Scale, groups, zero transforms, exact commit, cancellation,
and one-step undo/redo. Mixed-document selections and overlapping transactions
are rejected before changes are made. A failed recompute aborts the preview.

The document transaction restores properties and dependent shapes. Draft proxy
change lists live outside that snapshot, so preview also saves and restores
those lists on restart/cancel. Array recomputation and empty-state publication
were fixed separately. The FreeCAD and Part stand-ins were not modified.

Scale follows the existing command: it scales wire points and only the position
of objects that do not own points. It does not introduce general solid scaling.

## Changes made

- Completed the wall-height behavior in three initial commits: inheritance,
  editing/recalibration, then persistence and migration.
- Added consistent wall reporting in a separate commit.
- Split CAD work into replacement previews, transaction lifecycle, and array
  recomputation commits.
- Fixed related numerical defects in ratio import and boundary duplication,
  then strengthened the measurement API input boundary.
- Added a repository README with runnable commands and ignored generated
  Python caches and `node_modules`.

The scale, cutout-snapshot, edge-copy, empty-wire and input-validation fixes go
beyond the two feature entry points. They were included because they could
silently produce incorrect quantities or leave geometry inconsistent.

## Verification

Tested with Node.js 24.22.3 and Python 3.12.4 on Windows. From the repository root:

```sh
node --test coding-test/takeoff/test/*.test.js
python -B coding-test/cad/run_tests.py
git diff --check
```

**Supplied tests:** 98 takeoff and 75 CAD tests passed before the changes. They
covered basic measurement, editing, document operations, placements and arrays,
but not the important zero, replacement, undo and dependency combinations.

**Added tests:** 31 takeoff and 27 CAD tests. The wall-height, persistence and
reporting files cover the feature across operations. Additions to the editing,
recalibration, scale and API suites cover the numerical and boundary defects.
The three new CAD test files cover replacement updates, transaction lifecycle,
and array regressions. Expectations include actual shape points and quantities,
not just whether a command returned successfully.

**Regression experiment:** the original ZIP was extracted into a temporary
directory and run with the final tests, without changing the working tree.
Takeoff produced 98 passes and 31 failures. CAD produced 22 assertion failures
and 6 errors across tests/subtests. The initial repository files were also
compared with the ZIP and matched after newline normalization. The final
implementation passes all 129 and 102 tests respectively.

**Independent calculations:** assertions use fixed expected quantities and
coordinates rather than invoking the same pricing or placement helper twice.
Examples: 30 ft × 12 ft = 360 SF; doubling the drawing scale gives 60 ft × 12 ft
= 720 SF; a 20 ft × 10 ft floor becomes 40 ft × 20 ft = 800 SF. A 90-degree
rotation about (10, 10) takes (10, 20) to (0, 10). For a 1:50 drawing, one paper
inch represents 50/12 ft across 144 rendered pixels.

No interactive CAD application or drawing UI was exercised. The checks above
were run through the command-line suites and temporary baseline experiment.

## Regressions considered

- Condition changes must not rewrite override records, including a zero override.
- Clearing a height must continue to inherit after saving and reopening.
- Recalibration must preserve vertices, counts, fixed heights, vertical legs
  and the ability to remove an earlier cutout correctly.
- CSV columns must stay in their existing order; metric conversion and quoted
  labels must continue to work.
- Cancellation must preserve pre-existing undo/redo history and changes that
  were pending before the preview began.
- Arrays must remain correct when their base, their own placement, or both
  change, including nested arrays and a later recompute after undo.
- Single objects and groups must behave the same when supplied inside a list.

These cases have regression coverage. Large-document performance has not been
benchmarked.

## Unresolved

| Item | Next step | Estimate |
| --- | --- | --- |
| A legacy wall with positive saved area and zero geometric length cannot yield a meaningful height. Its quantity is retained and a note is returned. | Inspect the source drawing with the operator and correct the trace or stored quantity. | 30–60 minutes per affected project, depending on access to the drawing. |
| Import validation remains structural. Arbitrary malformed condition/material values and invalid polygon topology need a broader policy. | Add corrupt-import fixtures and decide which records to reject, preserve with warnings, or repair. | 2–4 hours for the initial validation pass; polygon repair would be separate work. |
| Real FreeCAD behavior, GUI integration, assemblies and fused solids were not tested. | Exercise the same preview/undo scenarios against the actual application and kernel. | At least a day once that environment is available. |
| Each preview update restores a document transaction, and arrays now rebuild without the placement-only shortcut. | Benchmark representative large documents before introducing a dependency-aware optimization. | Half a day for initial measurements. |

## Assumptions

- An old unmarked zero height retains its previous condition fallback. Only an
  explicit `override` marker makes a new zero override unambiguous.
- Preserving a legacy saved area takes precedence over silently adopting a
  changed default. An inferred override is surfaced in loader notes. This
  migration policy should be confirmed with the product owner before shipping.
- A preview owns the document transaction until it ends. Unrelated edits should
  not be interleaved; cancellation restores the whole transaction.
- Selecting both a base and its array transforms both objects, as the existing
  modification commands do. The array's own placement applies on top of the
  placements derived from its base.
- Non-positive array element counts produce an empty array. A one-element
  polar array contains just the base, regardless of sweep angle.

## Confidence

| Claim | Confidence | Why |
| --- | --- | --- |
| Wall override, zero and inheritance behavior | High | Cross-operation tests cover editing, persistence and reporting. |
| Quantity preservation during recalibration and copying | High | Explicit numerical expectations cover floors, walls, vertical legs, cutouts and boundaries. |
| Interpretation of ambiguous legacy walls | Moderate | The mechanism is tested, but inferred intent still requires a product decision. |
| Preview lifecycle in the supplied environment | High | Full state comparisons cover replacement, cancel, commit, undo/redo and recompute failure. |
| CAD behavior in the real application | Moderate | The supplied stand-ins pass; the real kernel and GUI were not available for integration testing. |

## AI and tools

Codex assisted with implementation and test development. It was particularly
useful for tracing wall-height values through save/load and reporting, and for
checking how preview changes propagate through nested arrays.

One approach changed during that work: restoring only selected placements and
wire points was insufficient for cancellation. The final implementation uses
document transaction rollback and restores proxy change tracking so dependent
objects return to their original state too.

Verification used Node's test runner and Python unittest, with expected values
derived from arithmetic and coordinate examples rather than the implementation
under test. Running the new tests against the original ZIP confirmed that they
expose the defects. Legacy-height interpretation remains an explicit assumption,
and real FreeCAD integration still needs testing.

## Anything else

The original brief uses different directory names from the archive. The root
README points to the actual packages and commands. No dependencies or GUI
setup are needed for the included tests. The commits separate feature behavior,
related corrections and verification so each change can be reviewed on its own.
