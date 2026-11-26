import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SlamSession } from '../src/domain/session.js';

const close = (actual, expected, eps = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${expected}, got ${actual}`);

const pose = (x, z, yawDeg, t, trackingStatus = 'NORMAL') => {
  const h = (yawDeg * Math.PI) / 360;
  return {
    position: { x, y: 1.5, z },
    rotation: { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) },
    trackingStatus,
    t,
  };
};

const newSession = () => new SlamSession({ startedAt: 1000 });
const eventsOf = (s, type) => s.events.filter((e) => e.type === type);

describe('AC2 — Given a session receiving poses', () => {
  it('When a pose is ingested Then current exposes frame, x, z, yaw, trackingStatus and t', () => {
    const s = newSession();
    s.onPose(pose(1, 2, 90, 1100));
    const { frame, x, z, yaw, trackingStatus, t } = s.current;
    assert.deepEqual({ frame, x, z, trackingStatus, t }, { frame: 1, x: 1, z: 2, trackingStatus: 'NORMAL', t: 1100 });
    close(yaw, 90);
  });

  it('When moving less than trailStep Then the trail is not extended, and at >= trailStep it is', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1100));
    s.onPose(pose(0.01, 0, 0, 1200));
    s.onPose(pose(0.06, 0, 0, 1300));
    assert.deepEqual(s.trail, [
      { frame: 1, x: 0, z: 0 },
      { frame: 1, x: 0.06, z: 0 },
    ]);
  });
});

describe('AC3 — Given a session', () => {
  it('When marking a point without a current pose Then markPoint returns null', () => {
    assert.equal(newSession().markPoint(), null);
  });

  it('When marking points Then ids are P1, P2 with the current frame and pose', () => {
    const s = newSession();
    s.onPose(pose(1, 2, 0, 1100));
    const p1 = s.markPoint();
    s.resetFrame('manual');
    s.onPose(pose(3, 4, 0, 1200));
    const p2 = s.markPoint();
    assert.deepEqual(p1, { id: 'P1', frame: 1, x: 1, z: 2, yaw: p1.yaw, t: 1100 });
    assert.deepEqual(p2, { id: 'P2', frame: 2, x: 3, z: 4, yaw: p2.yaw, t: 1200 });
    close(p1.yaw, 0);
    assert.deepEqual(s.points, [p1, p2]);
  });
});

describe('AC4 — Given a marked point P1', () => {
  it('When returning in the same frame Then checkReturn gives the horizontal error and logs it', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1100));
    s.markPoint();
    s.onPose(pose(0.3, 0.4, 0, 1200));
    const r = s.checkReturn('P1');
    assert.equal(r.id, 'P1');
    assert.equal(r.comparable, true);
    close(r.error, 0.5);
    const [e] = eventsOf(s, 'return-check');
    assert.deepEqual({ ...e, error: undefined }, { type: 'return-check', id: 'P1', frame: 1, comparable: true, error: undefined, t: 1200 });
    close(e.error, 0.5);
  });

  it('When returning in a different frame Then checkReturn is not comparable, has no error, and is logged', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1100));
    s.markPoint();
    s.resetFrame('manual');
    s.onPose(pose(0.3, 0.4, 0, 1200));
    const r = s.checkReturn('P1');
    assert.deepEqual(r, { id: 'P1', comparable: false });
    assert.equal('error' in r, false);
    assert.deepEqual(eventsOf(s, 'return-check'), [
      { type: 'return-check', id: 'P1', frame: 2, comparable: false, t: 1200 },
    ]);
  });
});

describe('AC5 — Given a rotation test', () => {
  it('When there is no current pose Then startRotationTest returns false', () => {
    assert.equal(newSession().startRotationTest(), false);
  });

  it('When rotating in place through 360° in 10° steps with small wobble Then the test completes with correct drift', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1000));
    assert.notEqual(s.startRotationTest(), false);
    // x creeps 1 mm per step; z wobbles 2 cm on odd steps. Last step goes to 361° to cross 360 robustly.
    for (let i = 1; i <= 36; i++) {
      const yaw = i === 36 ? 361 : i * 10;
      s.onPose(pose(0.001 * i, i % 2 ? 0.02 : 0, yaw, 1000 + i * 100));
      if (i === 18) assert.equal(s.rotation.active, true);
    }
    const expectedMax = Math.hypot(0.035, 0.02);
    assert.equal(s.rotation.active, false);
    assert.ok(Math.abs(s.rotation.cumulativeYaw) >= 360);
    close(s.rotation.maxDrift, expectedMax);
    close(s.rotation.finalDrift, 0.036);
    assert.equal(s.rotationTests.length, 1);
    const [result] = s.rotationTests;
    assert.equal(result.frame, 1);
    assert.equal(result.durationMs, 3600);
    close(result.maxDrift, expectedMax);
    close(result.finalDrift, 0.036);
  });
});

describe('AC6 — Given tracking and coordinate-frame changes', () => {
  it('When tracking goes NORMAL → LIMITED Then tracking-lost is logged and the frame is kept', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1100));
    s.onPose(pose(0, 0, 0, 1200, 'LIMITED'));
    assert.deepEqual(eventsOf(s, 'tracking-lost'), [{ type: 'tracking-lost', frame: 1, t: 1200 }]);
    assert.equal(s.frame, 1);
  });

  it('When tracking goes LIMITED → NORMAL Then tracking-recovered is logged with durationMs in the same frame', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1100));
    s.onPose(pose(0, 0, 0, 1200, 'LIMITED'));
    s.onPose(pose(0, 0, 0, 1700));
    assert.deepEqual(eventsOf(s, 'tracking-recovered'), [
      { type: 'tracking-recovered', frame: 1, t: 1700, durationMs: 500 },
    ]);
    assert.equal(s.frame, 1);
  });

  it('When the pose jumps more than jumpThreshold Then the frame is reset with reason jump and old points are not comparable', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1100));
    s.markPoint();
    s.onPose(pose(2, 0, 0, 1200));
    assert.equal(s.frame, 2);
    assert.deepEqual(eventsOf(s, 'coordinate-reset'), [
      { type: 'coordinate-reset', reason: 'jump', fromFrame: 1, toFrame: 2, t: 1100 },
    ]);
    assert.equal(s.current.frame, 2);
    assert.deepEqual(s.checkReturn('P1'), { id: 'P1', comparable: false });
  });

  it('When a session is restored from JSON Then frame is +1, a reload reset is logged and prior points are kept but not comparable', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1100));
    const p1 = s.markPoint();
    const json = JSON.parse(JSON.stringify(s.toJSON()));
    const r = SlamSession.restore(json, { startedAt: 5000 });
    assert.equal(r.frame, 2);
    assert.deepEqual(r.points, [p1]);
    assert.deepEqual(r.events.at(-1), { type: 'coordinate-reset', reason: 'reload', fromFrame: 1, toFrame: 2, t: 5000 });
    r.onPose(pose(0, 0, 0, 5100));
    assert.deepEqual(r.checkReturn('P1'), { id: 'P1', comparable: false });
  });

  it('When the first NORMAL pose arrives Then timeToNormalMs is set once', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1200, 'LIMITED'));
    s.onPose(pose(0, 0, 0, 1500));
    s.onPose(pose(0, 0, 0, 2000, 'LIMITED'));
    s.onPose(pose(0, 0, 0, 3000));
    assert.equal(s.timeToNormalMs, 500);
  });

  it('When serialised Then toJSON has the schema 1 shape', () => {
    const s = newSession();
    s.onPose(pose(0, 0, 0, 1500));
    const j = s.toJSON();
    assert.deepEqual(Object.keys(j).sort(), ['events', 'frame', 'points', 'rotationTests', 'schema', 'startedAt', 'timeToNormalMs', 'trail'].sort());
    assert.equal(j.schema, 1);
    assert.equal(j.startedAt, 1000);
    assert.equal(j.frame, 1);
    assert.equal(j.timeToNormalMs, 500);
    for (const k of ['points', 'events', 'trail', 'rotationTests']) assert.ok(Array.isArray(j[k]), k);
  });
});
