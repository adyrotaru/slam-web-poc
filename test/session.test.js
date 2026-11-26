import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SlamSession } from '../src/domain/session.js';

const close = (actual, expected, eps = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${expected}, got ${actual}`);

const pose = (x, z, yawDeg, t, trackingStatus = 'NORMAL', trackingReason = null) => {
  const h = (yawDeg * Math.PI) / 360;
  return {
    position: { x, y: 1.5, z },
    rotation: { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) },
    trackingStatus,
    trackingReason,
    t,
  };
};
const limited = (x, z, yawDeg, t, reason = 'EXCESSIVE_MOTION') => pose(x, z, yawDeg, t, 'LIMITED', reason);

const newSession = () => new SlamSession({ startedAt: 1000 });
const eventsOf = (s, type) => s.events.filter((e) => e.type === type);
const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k]]));

describe('AC2 — Given a session receiving poses', () => {
  it('When a pose is ingested Then current exposes frame, x, z, yaw, trackingStatus, trackingReason and t', () => {
    const s = newSession();
    s.onPose(pose(1, 2, 90, 1100));
    assert.deepEqual(pick(s.current, ['frame', 'x', 'z', 'trackingStatus', 'trackingReason', 't']),
      { frame: 1, x: 1, z: 2, trackingStatus: 'NORMAL', trackingReason: null, t: 1100 });
    close(s.current.yaw, 90);
  });

  it('When moving less than trailStep Then the trail is not extended, and at >= trailStep it is', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1100));
    s.onPose(pose(0.01, 0, 0, 1200));
    s.onPose(pose(0.06, 0, 0, 1300));
    assert.deepEqual(s.trail, [{ frame: 1, x: 0, z: 0 }, { frame: 1, x: 0.06, z: 0 }]);
  });
});

describe('AC9 — Given tracking reasons from the engine', () => {
  it('When a LIMITED pose arrives Then trackingReason is stored in current and in tracking-lost', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1100));
    s.onPose(limited(0, 0, 0, 1200, 'EXCESSIVE_MOTION'));
    assert.equal(s.current.trackingReason, 'EXCESSIVE_MOTION');
    assert.deepEqual(eventsOf(s, 'tracking-lost'),
      [{ type: 'tracking-lost', frame: 1, t: 1200, trackingReason: 'EXCESSIVE_MOTION' }]);
    assert.equal(s.frame, 1);
  });

  it('When tracking recovers Then tracking-recovered carries the recovery pose trackingReason', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1100));
    s.onPose(limited(0, 0, 0, 1200));
    s.onPose(pose(0, 0, 0, 1700, 'NORMAL', 'NONE'));
    assert.equal(eventsOf(s, 'tracking-recovered')[0].trackingReason, 'NONE');
  });
});

describe('AC10 — Given a position jump larger than jumpThreshold', () => {
  it('When the jump happens in NORMAL Then position-jump is logged, frame unchanged and points stay comparable', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1100));
    s.markPoint();
    s.onPose(pose(2, 0, 0, 1200));
    assert.equal(s.frame, 1);
    assert.equal(eventsOf(s, 'coordinate-reset').length, 0);
    const [jump] = eventsOf(s, 'position-jump');
    assert.deepEqual(pick(jump, ['frame', 't', 'trackingStatus', 'trackingReason']),
      { frame: 1, t: 1200, trackingStatus: 'NORMAL', trackingReason: null });
    close(jump.distance, 2);
    const r = s.checkReturn('P1');
    assert.equal(r.comparable, true);
    assert.equal(r.conclusive, true);
    close(r.error, 2);
  });

  it('When the jump happens during LIMITED Then position-jump records LIMITED and its reason, frame unchanged', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1100));
    s.onPose(limited(2, 0, 0, 1200, 'EXCESSIVE_MOTION'));
    assert.equal(s.frame, 1);
    const [jump] = eventsOf(s, 'position-jump');
    assert.equal(jump.trackingStatus, 'LIMITED');
    assert.equal(jump.trackingReason, 'EXCESSIVE_MOTION');
    close(jump.distance, 2);
  });
});

describe('AC11 — Given coordinate-reset hypotheses', () => {
  it('When a NORMAL pose lands at the origin after NORMAL poses > 0.5 m away Then an unconfirmed inferred reset increments the frame', () => {
    const s = newSession();
    s.onPose(pose(0.8, 0, 0, 1100));
    s.onPose(pose(0.9, 0, 0, 1200));
    s.onPose(pose(0, 0, 0, 1300));
    assert.equal(s.frame, 2);
    assert.equal(s.current.frame, 2);
    const resets = eventsOf(s, 'coordinate-reset');
    assert.equal(resets.length, 1);
    assert.deepEqual(pick(resets[0], ['reason', 'confirmed', 'fromFrame', 'toFrame']),
      { reason: 'inferred', confirmed: false, fromFrame: 1, toFrame: 2 });
  });

  it('When a NORMAL pose lands at the origin and lastNormal was within 0.5 m Then no reset happens', () => {
    const s = newSession();
    s.onPose(pose(0.3, 0, 0, 1100));
    s.onPose(pose(0, 0, 0, 1200));
    assert.equal(s.frame, 1);
    assert.equal(eventsOf(s, 'coordinate-reset').length, 0);
  });

  it('When a session is restored from JSON Then frame is +1 and a confirmed reload reset is logged, prior points kept', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1100));
    const p1 = s.markPoint();
    const r = SlamSession.restore(JSON.parse(JSON.stringify(s.toJSON())), { startedAt: 5000 });
    assert.equal(r.frame, 2);
    assert.deepEqual(r.points, [p1]);
    assert.deepEqual(r.events.at(-1),
      { type: 'coordinate-reset', reason: 'reload', confirmed: true, fromFrame: 1, toFrame: 2, t: 5000 });
  });
});

describe('AC12 — Given tracking lost then recovered', () => {
  const recover = (to) => {
    const s = newSession();
    s.onPose(pose(2, 1, 0, 1100));
    s.onPose(limited(2, 1, 0, 1200));
    s.onPose(pose(to.x, to.z, to.yaw, 1700));
    return { s, rec: eventsOf(s, 'tracking-recovered')[0] };
  };

  it('When recovering with a small move Then outcome is same-frame with durationMs, displacement and yawDelta', () => {
    const { s, rec } = recover({ x: 2.1, z: 1, yaw: 10 });
    assert.equal(rec.outcome, 'same-frame');
    assert.equal(rec.durationMs, 500);
    assert.equal(rec.t, 1700);
    assert.equal(rec.frame, 1);
    close(rec.displacement, 0.1);
    close(rec.yawDelta, 10);
    assert.equal(s.frame, 1);
  });

  it('When recovering with a move > jumpThreshold away from the origin Then outcome is jumped and frame unchanged', () => {
    const { s, rec } = recover({ x: 4, z: 1, yaw: 0 });
    assert.equal(rec.outcome, 'jumped');
    close(rec.displacement, 2);
    assert.equal(s.frame, 1);
  });

  it('When recovery lands at the origin Then outcome is reset-inferred and the frame increments', () => {
    const { s, rec } = recover({ x: 0, z: 0, yaw: 0 });
    assert.equal(rec.outcome, 'reset-inferred');
    close(rec.displacement, Math.hypot(2, 1));
    assert.equal(s.frame, 2);
  });
});

describe('AC3/AC13 — Given point marking', () => {
  it('When there is no current pose or it is LIMITED Then markPoint returns null', () => {
    const s = newSession();
    assert.equal(s.markPoint(), null);
    s.onPose(limited(0, 0, 0, 1100));
    assert.equal(s.markPoint(), null);
  });

  it('When marking points across frames Then ids are P1, P2 with the current frame and pose', () => {
    const s = newSession();
    s.onPose(pose(1, 2, 0, 1100));
    const p1 = s.markPoint();
    s.resetFrame('manual', { confirmed: true });
    s.onPose(pose(3, 4, 0, 1200));
    const p2 = s.markPoint();
    assert.deepEqual(pick(p1, ['id', 'frame', 'x', 'z', 't']), { id: 'P1', frame: 1, x: 1, z: 2, t: 1100 });
    assert.deepEqual(pick(p2, ['id', 'frame', 'x', 'z', 't']), { id: 'P2', frame: 2, x: 3, z: 4, t: 1200 });
    assert.deepEqual(s.points, [p1, p2]);
  });
});

describe('AC4/AC13 — Given a marked point P1 at the start', () => {
  const marked = () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1100));
    s.markPoint();
    return s;
  };

  it('When returning cleanly in the same frame Then the check is comparable, conclusive, with error, and logged', () => {
    const s = marked();
    s.onPose(pose(0.3, 0.4, 0, 1300));
    const r = s.checkReturn('P1');
    assert.deepEqual(pick(r, ['id', 'comparable', 'conclusive']), { id: 'P1', comparable: true, conclusive: true });
    close(r.error, 0.5);
    assert.deepEqual(eventsOf(s, 'return-check'), [{ type: 'return-check', frame: 1, t: 1300, ...r }]);
  });

  it('When the current pose is LIMITED Then the check is inconclusive with cause tracking-limited', () => {
    const s = marked();
    s.onPose(limited(0.3, 0.4, 0, 1300));
    assert.deepEqual(s.checkReturn('P1'),
      { id: 'P1', comparable: false, conclusive: false, cause: 'tracking-limited' });
  });

  it('When tracking was lost after marking in the same frame Then the check is comparable but inconclusive with error', () => {
    const s = marked();
    s.onPose(limited(0.1, 0, 0, 1200));
    s.onPose(pose(0.3, 0.4, 0, 1300));
    const r = s.checkReturn('P1');
    assert.deepEqual(pick(r, ['id', 'comparable', 'conclusive', 'cause']),
      { id: 'P1', comparable: true, conclusive: false, cause: 'tracking-lost-between' });
    close(r.error, 0.5);
  });

  it('When the frame changed by reload Then the check is frame-changed with resetConfirmed true', () => {
    const r = SlamSession.restore(JSON.parse(JSON.stringify(marked().toJSON())), { startedAt: 5000 });
    r.onPose(pose(0, 0, 0, 5100));
    const res = r.checkReturn('P1');
    assert.deepEqual(res, { id: 'P1', comparable: false, conclusive: false, cause: 'frame-changed', resetConfirmed: true });
    assert.equal('error' in res, false);
  });

  it('When the frame changed by an inferred reset Then the check is frame-changed with resetConfirmed false', () => {
    const s = newSession();
    s.onPose(pose(1, 0, 0, 1100));
    s.markPoint();
    s.onPose(pose(0, 0, 0, 1200));
    assert.deepEqual(s.checkReturn('P1'),
      { id: 'P1', comparable: false, conclusive: false, cause: 'frame-changed', resetConfirmed: false });
  });
});

describe('AC5/AC13 — Given a rotation test away from the origin', () => {
  const cx = 5;
  const cz = 5;
  // Rotate in 10° steps; last step goes to 361° to cross 360 robustly. x creeps 1 mm/step, z wobbles 2 cm on odd steps.
  const rotate = (s, { limitedAt = [], jumpAt, resetAt } = {}) => {
    for (let i = 1; i <= 36; i++) {
      const yaw = i === 36 ? 361 : i * 10;
      const t = 1000 + i * 100;
      if (i === resetAt) { s.onPose(pose(0, 0, 0, t)); continue; }
      const dx = jumpAt && i >= jumpAt ? 2 : 0;
      const p = [cx + dx + 0.001 * i, cz + (i % 2 ? 0.02 : 0), yaw, t];
      s.onPose(limitedAt.includes(i) ? limited(...p) : pose(...p));
    }
  };
  const started = () => {
    const s = newSession();
    s.onPose(pose(cx, cz, 0, 1000));
    assert.notEqual(s.startRotationTest(), false);
    return s;
  };

  it('When there is no current pose or it is LIMITED Then startRotationTest returns false', () => {
    const s = newSession();
    assert.equal(s.startRotationTest(), false);
    s.onPose(limited(cx, cz, 0, 1100));
    assert.equal(s.startRotationTest(), false);
  });

  it('When rotating cleanly through 360° Then the test completes conclusive with correct drift', () => {
    const s = started();
    rotate(s);
    const expectedMax = Math.hypot(0.035, 0.02);
    assert.equal(s.rotation.active, false);
    assert.ok(Math.abs(s.rotation.cumulativeYaw) >= 360);
    close(s.rotation.maxDrift, expectedMax);
    close(s.rotation.finalDrift, 0.036);
    assert.equal(s.rotationTests.length, 1);
    const [r] = s.rotationTests;
    assert.deepEqual(pick(r, ['frame', 'completed', 'conclusive', 'durationMs']),
      { frame: 1, completed: true, conclusive: true, durationMs: 3600 });
    close(r.maxDrift, expectedMax);
    close(r.finalDrift, 0.036);
  });

  it('When LIMITED poses occur during the test Then it completes but is not conclusive', () => {
    const s = started();
    rotate(s, { limitedAt: [10, 11] });
    assert.equal(s.rotation.affected, true);
    assert.equal(s.rotationTests.length, 1);
    assert.deepEqual(pick(s.rotationTests[0], ['completed', 'conclusive']), { completed: true, conclusive: false });
  });

  it('When a position jump occurs during the test Then the test is not aborted and completes', () => {
    const s = started();
    rotate(s, { jumpAt: 18 });
    assert.equal(eventsOf(s, 'position-jump').length, 1);
    assert.equal(s.rotationTests.length, 1);
    assert.equal(s.rotationTests[0].completed, true);
  });

  it('When an inferred reset occurs during the test Then it aborts with abortedReason inferred', () => {
    const s = started();
    rotate(s, { resetAt: 10 });
    assert.equal(s.rotation.active, false);
    assert.equal(s.rotation.abortedReason, 'inferred');
    assert.equal(s.rotationTests.length, 1);
    assert.deepEqual(pick(s.rotationTests[0], ['frame', 'completed', 'conclusive', 'abortedReason']),
      { frame: 1, completed: false, conclusive: false, abortedReason: 'inferred' });
  });
});

describe('Given session lifecycle data', () => {
  it('When the first NORMAL pose arrives Then timeToNormalMs is set once', () => {
    const s = newSession();
    s.onPose(limited(0, 0, 0, 1200));
    s.onPose(pose(0, 0, 0, 1500));
    s.onPose(limited(0, 0, 0, 2000));
    s.onPose(pose(0, 0, 0, 3000));
    assert.equal(s.timeToNormalMs, 500);
  });

  it('When serialised Then toJSON has the schema 2 shape', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1500));
    const j = s.toJSON();
    assert.deepEqual(Object.keys(j).sort(),
      ['events', 'frame', 'points', 'rotationTests', 'schema', 'startedAt', 'timeToNormalMs', 'trail'].sort());
    assert.deepEqual(pick(j, ['schema', 'startedAt', 'frame', 'timeToNormalMs']),
      { schema: 2, startedAt: 1000, frame: 1, timeToNormalMs: 500 });
    for (const k of ['points', 'events', 'trail', 'rotationTests']) assert.ok(Array.isArray(j[k]), k);
  });
});
