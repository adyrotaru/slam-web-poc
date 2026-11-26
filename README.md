# slam-web-poc

Minimal browser page that runs the 8th Wall engine's SLAM on a phone and shows:

- tracking status, time to `NORMAL`, fps;
- current position (x/z, metres) and heading (yaw);
- the walked trail on a 2D map;
- simulated points (`P1`, `P2`, …) and the horizontal error when you return to one;
- an in-place 360° rotation test (maximum and final position drift);
- an event log that separates **tracking loss**, **position jumps** (logged, frame kept), **confirmed resets** (page reload) and **inferred resets** (hypothesis: pose snaps back to the origin), plus the outcome of each recovery to `NORMAL`. Positions from different frames are never compared; measurements affected by tracking loss are flagged inconclusive.

Session data stays on the phone (`localStorage`, optional JSON export with fps summary and a manually entered device model). Reloading the page starts a new coordinate frame.

## Run

Static files, no build. Serve over HTTPS (camera and motion sensors require it), e.g. GitHub Pages, and open on iOS Safari or Android Chrome.

```
npm test   # domain unit tests (Node 22+)
```

Layout: `src/domain` (pure logic, tested), `src/adapters/xr8.js` (engine pipeline module), `src/ui`, `src/app.js` (wiring). See `docs/CONTRACT.md`.

## Engine and licence

The engine binary is **not** included in this repository; `index.html` loads `@8thwall/engine-binary@1.0.0` from jsDelivr, unmodified.

This product includes the XR Engine software developed by Niantic Spatial, Inc. Copyright © 2026 Niantic Spatial, Inc. All rights reserved. The engine is used under the [XR Engine License Agreement](https://github.com/8thwall/engine/blob/main/LICENSE).

The code in this repository (excluding the engine) is MIT licensed — see `LICENSE`.
