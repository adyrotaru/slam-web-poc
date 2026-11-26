# Domain contract

Pure ES modules, no browser or engine dependency. Units: metres, milliseconds, degrees.
Pose: `{ position: {x, y, z}, rotation: {x, y, z, w}, trackingStatus: 'NORMAL' | 'LIMITED', t }`.

## `src/domain/geometry.js`

- `horizontalDistance(a, b)` — distance on the x/z plane.
- `yawDegrees(q)` — heading around the vertical (y) axis from a unit quaternion, in `(-180, 180]`; identity → `0`.
- `unwrapDelta(prevDeg, nextDeg)` — smallest signed difference `next - prev`, in `(-180, 180]`.

## `src/domain/session.js` — `class SlamSession`

`new SlamSession({ startedAt, frame = 1, jumpThreshold = 1.0, trailStep = 0.05 })`

- `frame` — current coordinate-frame id (integer).
- `onPose(pose)` — ingests one pose:
  - first `NORMAL` pose sets `timeToNormalMs = pose.t - startedAt` (once);
  - `NORMAL → LIMITED` logs `{ type: 'tracking-lost', frame, t }`;
  - `LIMITED → NORMAL` logs `{ type: 'tracking-recovered', frame, t, durationMs }` (time since the matching loss); the frame is kept;
  - a horizontal jump `> jumpThreshold` from the previous pose calls `resetFrame('jump')` before the pose is applied;
  - updates `current` (`{ frame, x, z, yaw, trackingStatus, t }`);
  - appends `{ frame, x, z }` to `trail` when the horizontal move from the last trail point of the same frame is `>= trailStep` (the first pose of a frame is always appended);
  - feeds an active rotation test.
- `resetFrame(reason)` — `frame += 1`, logs `{ type: 'coordinate-reset', reason, fromFrame, toFrame, t }` (t = last pose time or `startedAt`), clears `current`, aborts an active rotation test.
- `markPoint()` — stores and returns `{ id: 'P<n>', frame, x, z, yaw, t }` from `current` (n starts at 1, keeps increasing across frames); returns `null` without a current pose.
- `checkReturn(id)` — unknown id or no current pose → `null`; same frame → `{ id, comparable: true, error }` (horizontal metres) and logs `{ type: 'return-check', id, frame, comparable: true, error, t }`; different frame → `{ id, comparable: false }` with no distance, logs `{ type: 'return-check', id, frame, comparable: false, t }`.
- `startRotationTest()` — needs a current pose, else returns `false`. Records the start position; tracks unwrapped cumulative yaw. Each pose updates `rotation = { active, cumulativeYaw, maxDrift, finalDrift }` (drift = horizontal distance from start). When `|cumulativeYaw| >= 360` the test completes: `active = false`, `finalDrift` = drift at that pose, result pushed to `rotationTests` as `{ frame, maxDrift, finalDrift, durationMs }`.
- `points`, `events`, `trail`, `rotationTests` — arrays.
- `toJSON()` — `{ schema: 1, startedAt, frame, timeToNormalMs, points, events, trail, rotationTests }`.
- `static restore(json, { startedAt })` — returns a session that keeps prior `points`, `events`, `trail`, `rotationTests`, sets `frame = json.frame + 1` and logs `{ type: 'coordinate-reset', reason: 'reload', fromFrame: json.frame, toFrame, t: startedAt }`. Points from the old frame are therefore never comparable.

## `src/domain/fps.js` — `class FpsMeter`

`new FpsMeter({ windowMs = 1000 })`, `tick(t)` returns frames per second over the last `windowMs` (`0` until two ticks).
