# PipeNetwork Visual Demo Implementation Plan

> **For agentic workers:** Use subagent-driven-development for bounded work and independent review. Do not initialize Git, commit, push, download dependencies, or edit the preserved VTK files.

**Goal:** Build a local, visually polished Three.js effects demo with exterior stress/strain, interior flow/pressure, labels and charts.

**Architecture:** A buildless browser demo under `web/`, using local Three.js ESM files, a procedural industrial pipe network and synthetic animated fields. A small Node static server provides a localhost preview; no backend or engineering solver.

**Tech Stack:** HTML/CSS, browser ES modules, Three.js, SVG charts, Node built-in HTTP server.

## Execution

- [x] Locate an existing local Three.js distribution and copy only its required ESM files, OrbitControls and license into `web/vendor/`; do not fetch dependencies.
- [x] Create `web/index.html`, `web/styles.css` and `web/ui.js`: Chinese industrial interface, mode/field controls, pipe list, selection data, SVG curves, labels, timeline and view controls. Use a shared state object and custom events for scene integration.
- [x] Create `web/network.js` and `web/main.js`: procedural pipes, rounded elbows, fittings, pump, supports, floor and lighting; exterior color/strain/deformation display; interior shells, velocity/pressure fields and animated particles; shared selection, labels, focus and reset.
- [x] Create `web/server.mjs`, `web/Start-Demo.cmd` and `web/README.md` for local preview with no installation. Verify JS syntax and HTTP delivery; review server path restrictions.
- [x] Inspect both modes in the real browser, exercise controls and record actual results. Independently review new JS and preserve four original source hashes. Update the design status and `docs/HANDOFF.md` with real verification and remaining limits.

The user's latest clarification supersedes the earlier formal-project scope: only an effects demo is needed. No production interfaces, backend, CFD/FEA computation, extensive unit-test suite or deployment workflow is required. Validation centers on browser appearance and interactions, plus source integrity and script syntax.
