import { horizontalDistance, yawDegrees, unwrapDelta } from './geometry.js';

const ORIGIN = { x: 0, z: 0 };

export class SlamSession {
  constructor({
    startedAt,
    frame = 1,
    jumpThreshold = 1.0,
    trailStep = 0.05,
    originEps = 0.02,
    originYawEps = 5,
    resetMinDistance = 0.5,
  } = {}) {
    Object.assign(this, { startedAt, frame, jumpThreshold, trailStep, originEps, originYawEps, resetMinDistance });
    this.timeToNormalMs = null;
    this.current = null;
    this.lastNormal = null;
    this.rotation = null;
    this.points = [];
    this.events = [];
    this.trail = [];
    this.rotationTests = [];
    this.lastStatus = null;
    this.loss = null;
    this.lastT = null;
  }

  onPose({ position, rotation, trackingStatus, trackingReason, t }) {
    const normal = trackingStatus === 'NORMAL';
    const yaw = yawDegrees(rotation);
    if (normal && this.timeToNormalMs == null) this.timeToNormalMs = t - this.startedAt;

    if (this.current) {
      const distance = horizontalDistance(this.current, position);
      if (distance > this.jumpThreshold) {
        this.events.push({ type: 'position-jump', frame: this.frame, t, distance, trackingStatus, trackingReason });
      }
    }

    let inferredReset = false;
    if (
      normal &&
      this.lastNormal &&
      horizontalDistance(position, ORIGIN) <= this.originEps &&
      Math.abs(yaw) <= this.originYawEps &&
      horizontalDistance(this.lastNormal, ORIGIN) > this.resetMinDistance
    ) {
      this.lastT = t;
      this.resetFrame('inferred', { confirmed: false });
      inferredReset = true;
    }
    this.lastT = t;

    if (this.lastStatus === 'NORMAL' && !normal) {
      this.loss = { t, before: this.lastNormal ? { ...this.lastNormal } : null };
      this.events.push({ type: 'tracking-lost', frame: this.frame, t, trackingReason });
    } else if (this.lastStatus === 'LIMITED' && normal && this.loss) {
      const before = this.loss.before;
      const displacement = before ? horizontalDistance(before, position) : null;
      const yawDelta = before ? unwrapDelta(before.yaw, yaw) : null;
      const outcome = inferredReset
        ? 'reset-inferred'
        : displacement != null && displacement > this.jumpThreshold ? 'jumped' : 'same-frame';
      this.events.push({
        type: 'tracking-recovered', frame: this.frame, t, durationMs: t - this.loss.t,
        trackingReason, displacement, yawDelta, outcome,
      });
      this.loss = null;
    }
    this.lastStatus = trackingStatus;

    this.current = { frame: this.frame, x: position.x, z: position.z, yaw, trackingStatus, trackingReason, t };
    if (normal) this.lastNormal = { x: position.x, z: position.z, yaw, t };

    const lastTrail = this.trail[this.trail.length - 1];
    if (!lastTrail || lastTrail.frame !== this.frame || horizontalDistance(lastTrail, this.current) >= this.trailStep) {
      this.trail.push({ frame: this.frame, x: position.x, z: position.z });
    }

    if (this.rotation && this.rotation.active) this.#feedRotation(normal, yaw, t);
  }

  #feedRotation(normal, yaw, t) {
    const r = this.rotation;
    if (!normal) {
      r.affected = true;
      return;
    }
    r.cumulativeYaw += unwrapDelta(r.prevYaw, yaw);
    r.prevYaw = yaw;
    const drift = horizontalDistance(r.start, this.current);
    r.maxDrift = Math.max(r.maxDrift, drift);
    if (Math.abs(r.cumulativeYaw) >= 360) {
      r.active = false;
      r.finalDrift = drift;
      this.rotationTests.push({
        frame: this.frame, completed: true, conclusive: !r.affected,
        maxDrift: r.maxDrift, finalDrift: drift, durationMs: t - r.startedAt,
      });
    }
  }

  resetFrame(reason, { confirmed } = { confirmed: true }) {
    const fromFrame = this.frame;
    const t = this.lastT ?? this.startedAt;
    if (this.rotation && this.rotation.active) {
      const r = this.rotation;
      r.active = false;
      r.abortedReason = reason;
      this.rotationTests.push({
        frame: fromFrame, completed: false, conclusive: false, abortedReason: reason,
        maxDrift: r.maxDrift, durationMs: t - r.startedAt,
      });
    }
    this.frame += 1;
    this.events.push({ type: 'coordinate-reset', reason, confirmed, fromFrame, toFrame: this.frame, t });
    this.current = null;
    this.lastNormal = null;
  }

  markPoint() {
    if (!this.current || this.current.trackingStatus !== 'NORMAL') return null;
    const { frame, x, z, yaw, t } = this.current;
    const point = { id: `P${this.points.length + 1}`, frame, x, z, yaw, t };
    this.points.push(point);
    return point;
  }

  checkReturn(id) {
    const point = this.points.find((p) => p.id === id);
    if (!point || !this.current) return null;
    const { frame, t } = this.current;
    let result;
    if (this.current.trackingStatus !== 'NORMAL') {
      result = { id, comparable: false, conclusive: false, cause: 'tracking-limited' };
    } else if (point.frame !== frame) {
      const resetConfirmed = this.events.some(
        (e) => e.type === 'coordinate-reset' && e.confirmed && e.fromFrame >= point.frame && e.toFrame <= frame,
      );
      result = { id, comparable: false, conclusive: false, cause: 'frame-changed', resetConfirmed };
    } else {
      const error = horizontalDistance(point, this.current);
      const lost = this.events.some((e) => e.type === 'tracking-lost' && e.frame === frame && e.t > point.t);
      result = lost
        ? { id, comparable: true, conclusive: false, cause: 'tracking-lost-between', error }
        : { id, comparable: true, conclusive: true, error };
    }
    this.events.push({ type: 'return-check', frame, t, ...result });
    return result;
  }

  startRotationTest() {
    if (!this.current || this.current.trackingStatus !== 'NORMAL') return false;
    this.rotation = {
      active: true,
      cumulativeYaw: 0,
      maxDrift: 0,
      finalDrift: null,
      affected: false,
      abortedReason: null,
      prevYaw: this.current.yaw,
      start: { x: this.current.x, z: this.current.z },
      startedAt: this.current.t,
    };
    return true;
  }

  toJSON() {
    return {
      schema: 2,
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
    s.events.push({ type: 'coordinate-reset', reason: 'reload', confirmed: true, fromFrame: json.frame, toFrame: s.frame, t: startedAt });
    return s;
  }
}
