import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FpsMeter } from '../src/domain/fps.js';

describe('Given an FpsMeter', () => {
  it('When fewer than two ticks are recorded Then fps is 0', () => {
    const meter = new FpsMeter({ windowMs: 1000 });
    assert.equal(meter.tick(0), 0);
  });

  it('When ticking every 50 ms Then fps is about 20', () => {
    const meter = new FpsMeter({ windowMs: 1000 });
    let fps = 0;
    for (let t = 0; t <= 2000; t += 50) fps = meter.tick(t);
    assert.ok(Math.abs(fps - 20) <= 1.5, `expected ~20 fps, got ${fps}`);
  });

  it('When no data has been recorded Then summary has null avg and min', () => {
    assert.deepEqual(new FpsMeter({ windowMs: 1000 }).summary(), { avg: null, min: null });
  });

  it('When ticking every 50 ms for more than 1 s Then summary avg and min are about 20', () => {
    const meter = new FpsMeter({ windowMs: 1000 });
    for (let t = 0; t <= 2000; t += 50) meter.tick(t);
    const { avg, min } = meter.summary();
    assert.ok(Math.abs(avg - 20) <= 1.5, `expected avg ~20, got ${avg}`);
    assert.ok(Math.abs(min - 20) <= 1.5, `expected min ~20, got ${min}`);
  });
});
