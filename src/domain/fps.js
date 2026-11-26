export class FpsMeter {
  constructor({ windowMs = 1000 } = {}) {
    this.windowMs = windowMs;
    this.ticks = [];
  }

  tick(t) {
    this.ticks.push(t);
    while (this.ticks.length > 2 && t - this.ticks[0] > this.windowMs) this.ticks.shift();
    if (this.ticks.length < 2) return 0;
    const span = t - this.ticks[0];
    return span > 0 ? ((this.ticks.length - 1) * 1000) / span : 0;
  }
}
