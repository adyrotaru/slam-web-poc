import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { horizontalDistance, yawDegrees, unwrapDelta } from '../src/domain/geometry.js';

const close = (actual, expected, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${expected}, got ${actual}`);

describe('Given two positions', () => {
  it('When measuring horizontalDistance Then only x/z are used', () => {
    close(horizontalDistance({ x: 0, y: 0, z: 0 }, { x: 3, y: 10, z: 4 }), 5);
  });
});

// Sign convention: yaw = atan2(2*(w*y + x*z), 1 - 2*(y*y + x*x)) in degrees.
describe('Given a unit quaternion', () => {
  it('When it is the identity Then yawDegrees is 0', () => {
    close(yawDegrees({ x: 0, y: 0, z: 0, w: 1 }), 0);
  });

  it('When it is a +90° rotation about y Then yawDegrees is +90', () => {
    const h = Math.PI / 4;
    close(yawDegrees({ x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) }), 90, 1e-6);
  });
});

describe('Given two headings across the ±180° seam', () => {
  it('When unwrapDelta(170, -170) Then the delta is +20', () => {
    close(unwrapDelta(170, -170), 20);
  });

  it('When unwrapDelta(-170, 170) Then the delta is -20', () => {
    close(unwrapDelta(-170, 170), -20);
  });
});
