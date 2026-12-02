# Geometry engines

Two small, dependency-free projects: a construction takeoff engine in JavaScript
and a CAD placement subsystem in Python.

- [Handoff](coding-test/HANDOFF.md): findings, changes, verification and remaining limitations.
- [Assessment brief](coding-test/task-specification.md): the original requirements.
- [Takeoff engine](coding-test/takeoff/README.md): measurements, wall heights, scales and reporting.
- [CAD subsystem](coding-test/cad/README.md): placement previews and parametric arrays.

## Run the tests

Requires Node.js 20+ and Python 3.9+. No package installation is needed.
From the repository root:

```sh
node --test coding-test/takeoff/test/*.test.js
python -B coding-test/cad/run_tests.py
```

Alternatively, run `npm test` inside `coding-test/takeoff`. On systems where
Python is named `python3`, substitute that command above.

The brief's `assessment_opentakeoff` and `assessment_freecad` directories are
named `coding-test/takeoff` and `coding-test/cad` in this archive.
