# Domain contract (schema 2)

Pure ES modules, no browser or engine dependency. Units: metres, milliseconds, degrees.
Pose: `{ position: {x, y, z}, rotation: {x, y, z, w}, trackingStatus: 'NORMAL' | 'LIMITED', trackingReason, t }`.

Principle: the tool only observes. Jumps are logged, never corrected. Inferred resets are hypotheses (`confirmed: false`). Measurements affected by tracking loss are reported but flagged `conclusive: false`.

## `src/domain/geometry.js`

- `horizontalDistance(a, b)` — distance on the x/z plane.
- `yawDegrees(q)` — `atan2(2(wy + xz), 1 − 2(y² + x²))` in degrees, in `(-180, 180]`; identity → `0`.
- `unwrapDelta(prevDeg, nextDeg)` — smallest signed difference `next − prev`, in `(-180, 180]`.

## `src/domain/session.js` — `class SlamSession`

`new SlamSession({ startedAt, frame = 1, jumpThreshold = 1.0, trailStep = 0.05, originEps = 0.02, originYawEps = 5, resetMinDistance = 0.5 })`

- `frame` — current coordinate-frame id (integer).
- `lastNormal` — last NORMAL pose of the current frame `{ x, z, yaw, t }` or `null`.
- `onPose(pose)`, in this order:
  1. first `NORMAL` pose sets `timeToNormalMs = pose.t − startedAt` (once).
  2. **Jump:** if `current` exists and the horizontal move from `current` is `> jumpThreshold`, log `{ type: 'position-jump', frame, t, distance, trackingStatus, trackingReason }`. The frame does not change.
  3. **Inferred reset (hypothesis):** if the pose is `NORMAL`, lies within `originEps` of `(0, 0)` horizontally, `|yaw| <= originYawEps`, and `lastNormal` exists at more than `resetMinDistance` from `(0, 0)`, call `resetFrame('inferred', { confirmed: false })`.
  4. **Tracking transitions:**
     - `NORMAL → LIMITED` logs `{ type: 'tracking-lost', frame, t, trackingReason }`.
     - `LIMITED → NORMAL` (after a loss) logs `{ type: 'tracking-recovered', frame, t, durationMs, trackingReason, displacement, yawDelta, outcome }`.
       - `displacement` and `yawDelta` (from `unwrapDelta`) are measured against the last NORMAL pose before the loss.
       - `outcome` is `'reset-inferred'` when step 3 fired on this pose, `'jumped'` when `displacement > jumpThreshold`, else `'same-frame'`.
       - When `outcome` is `'reset-inferred'`, `displacement` and `yawDelta` are still computed against the pre-loss pose, for information only.
  5. Updates `current` = `{ frame, x, z, yaw, trackingStatus, trackingReason, t }`; when `NORMAL`, updates `lastNormal`.
  6. Appends `{ frame, x, z }` to `trail` when the move from the last trail point of the same frame is `>= trailStep`. The first pose of a frame is always appended.
  7. Feeds an active rotation test.
- `resetFrame(reason, { confirmed })`:
  - increments `frame`;
  - logs `{ type: 'coordinate-reset', reason, confirmed, fromFrame, toFrame, t }`, where `t` is the last pose time or `startedAt`;
  - clears `current` and `lastNormal`;
  - aborts an active rotation test with `abortedReason = reason`.
- `markPoint()` — needs a `NORMAL` current pose, else `null`. Stores and returns `{ id: 'P<n>', frame, x, z, yaw, t }`; `n` starts at 1 and keeps increasing across frames.
- `checkReturn(id)` — returns `null` for an unknown id or no current pose. Otherwise returns a result and logs `{ type: 'return-check', frame, t, ...result }`:
  - current pose `LIMITED` → `{ id, comparable: false, conclusive: false, cause: 'tracking-limited' }`;
  - different frame → `{ id, comparable: false, conclusive: false, cause: 'frame-changed', resetConfirmed }`, where `resetConfirmed` is true if any `coordinate-reset` between the point's frame and the current frame is confirmed;
  - same frame, with a `tracking-lost` event in this frame after the point's `t` → `{ id, comparable: true, conclusive: false, cause: 'tracking-lost-between', error }`;
  - otherwise → `{ id, comparable: true, conclusive: true, error }`.
  - `error` is horizontal metres.
- `startRotationTest()` — needs a `NORMAL` current pose, else `false`.
  - Records the start position. Only NORMAL poses accumulate unwrapped yaw (against the previous NORMAL yaw) and update drift (horizontal distance from start).
  - Any LIMITED pose during the test sets `affected = true`.
  - `rotation = { active, cumulativeYaw, maxDrift, finalDrift, affected, abortedReason }`.
  - When `|cumulativeYaw| >= 360`, the test completes and pushes `{ frame, completed: true, conclusive: !affected, maxDrift, finalDrift, durationMs }` to `rotationTests`.
  - An abort pushes `{ frame, completed: false, conclusive: false, abortedReason, maxDrift, durationMs }`.
- `points`, `events`, `trail`, `rotationTests` — arrays.
- `toJSON()` — `{ schema: 2, startedAt, frame, timeToNormalMs, points, events, trail, rotationTests }`.
- `static restore(json, { startedAt })` — returns a session that:
  - keeps the prior `points`, `events`, `trail` and `rotationTests`;
  - sets `frame = json.frame + 1`;
  - logs `{ type: 'coordinate-reset', reason: 'reload', confirmed: true, fromFrame: json.frame, toFrame, t: startedAt }`.

## `src/domain/fps.js` — `class FpsMeter`

`new FpsMeter({ windowMs = 1000 })`:
- `tick(t)` returns frames per second over the last `windowMs`; `0` until two ticks.
- `summary()` → `{ avg, min }`:
  - `avg` = `(ticks − 1) × 1000 / (lastT − firstT)` over all ticks;
  - `min` = lowest `tick` value once at least `windowMs` has elapsed since the first tick;
  - both are `null` before enough data.
