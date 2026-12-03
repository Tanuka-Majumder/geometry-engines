# Geometry engines

This repository contains a JavaScript engine for construction measurements and
quantity reporting, and a Python subsystem for CAD placement previews and
parametric arrays. Both projects run without third-party dependencies.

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
