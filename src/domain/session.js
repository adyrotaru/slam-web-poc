import { horizontalDistance, yawDegrees, unwrapDelta } from './geometry.js';

export class SlamSession {
  constructor({ startedAt, frame = 1, jumpThreshold = 1.0, trailStep = 0.05 } = {}) {
    this.startedAt = startedAt;
    this.frame = frame;
    this.jumpThreshold = jumpThreshold;
    this.trailStep = trailStep;
    this.timeToNormalMs = null;
    this.current = null;
    this.rotation = null;
    this.points = [];
    this.events = [];
    this.trail = [];
    this.rotationTests = [];
    this.lastStatus = null;
    this.lostAt = null;
    this.lastT = null;
  }

  onPose({ position, rotation, trackingStatus, t }) {
    if (trackingStatus === 'NORMAL' && this.timeToNormalMs == null) this.timeToNormalMs = t - this.startedAt;

    if (this.lastStatus === 'NORMAL' && trackingStatus === 'LIMITED') {
      this.lostAt = t;
      this.events.push({ type: 'tracking-lost', frame: this.frame, t });
    } else if (this.lastStatus === 'LIMITED' && trackingStatus === 'NORMAL' && this.lostAt != null) {
      this.events.push({ type: 'tracking-recovered', frame: this.frame, t, durationMs: t - this.lostAt });
      this.lostAt = null;
    }
    this.lastStatus = trackingStatus;

    if (this.current && horizontalDistance(this.current, position) > this.jumpThreshold) {
      this.resetFrame('jump');
    }
    this.lastT = t;

    const yaw = yawDegrees(rotation);
    const prevYaw = this.current ? this.current.yaw : null;
    this.current = { frame: this.frame, x: position.x, z: position.z, yaw, trackingStatus, t };

    const lastTrail = this.trail[this.trail.length - 1];
    if (!lastTrail || lastTrail.frame !== this.frame || horizontalDistance(lastTrail, this.current) >= this.trailStep) {
      this.trail.push({ frame: this.frame, x: position.x, z: position.z });
    }

    if (this.rotation && this.rotation.active) this.#feedRotation(prevYaw, yaw, t);
  }

  #feedRotation(prevYaw, yaw, t) {
    const r = this.rotation;
    if (prevYaw != null) r.cumulativeYaw += unwrapDelta(prevYaw, yaw);
    const drift = horizontalDistance(r.start, this.current);
    r.maxDrift = Math.max(r.maxDrift, drift);
    if (Math.abs(r.cumulativeYaw) >= 360) {
      r.active = false;
      r.finalDrift = drift;
      this.rotationTests.push({ frame: this.frame, maxDrift: r.maxDrift, finalDrift: drift, durationMs: t - r.startedAt });
    }
  }

  resetFrame(reason) {
    const fromFrame = this.frame;
    this.frame += 1;
    this.events.push({ type: 'coordinate-reset', reason, fromFrame, toFrame: this.frame, t: this.lastT ?? this.startedAt });
    this.current = null;
    if (this.rotation && this.rotation.active) this.rotation.active = false;
  }

  markPoint() {
    if (!this.current) return null;
    const { frame, x, z, yaw, t } = this.current;
    const point = { id: `P${this.points.length + 1}`, frame, x, z, yaw, t };
    this.points.push(point);
    return point;
  }

  checkReturn(id) {
    const point = this.points.find((p) => p.id === id);
    if (!point || !this.current) return null;
    const { frame, t } = this.current;
    if (point.frame !== frame) {
      this.events.push({ type: 'return-check', id, frame, comparable: false, t });
      return { id, comparable: false };
    }
    const error = horizontalDistance(point, this.current);
    this.events.push({ type: 'return-check', id, frame, comparable: true, error, t });
    return { id, comparable: true, error };
  }

  startRotationTest() {
    if (!this.current) return false;
    this.rotation = {
      active: true,
      cumulativeYaw: 0,
      maxDrift: 0,
      finalDrift: null,
      start: { x: this.current.x, z: this.current.z },
      startedAt: this.current.t,
    };
    return true;
  }

  toJSON() {
    return {
      schema: 1,
      startedAt: this.startedAt,
      frame: this.frame,
      timeToNormalMs: this.timeToNormalMs,
      points: this.points,
      events: this.events,
      trail: this.trail,
      rotationTests: this.rotationTests,
    };
  }

  static restore(json, { startedAt }) {
    const s = new SlamSession({ startedAt, frame: json.frame + 1 });
    s.points = [...json.points];
    s.events = [...json.events];
    s.trail = [...json.trail];
    s.rotationTests = [...json.rotationTests];
    s.events.push({ type: 'coordinate-reset', reason: 'reload', fromFrame: json.frame, toFrame: s.frame, t: startedAt });
    return s;
  }
}
