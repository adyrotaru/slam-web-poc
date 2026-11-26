export class FpsMeter {
  constructor({ windowMs = 1000 } = {}) {
    this.windowMs = windowMs;
    this.ticks = [];
    this.firstT = null;
    this.lastT = null;
    this.count = 0;
    this.min = null;
  }

  tick(t) {
    if (this.firstT == null) this.firstT = t;
    this.lastT = t;
    this.count += 1;
    this.ticks.push(t);
    while (this.ticks.length > 2 && t - this.ticks[0] > this.windowMs) this.ticks.shift();
    if (this.ticks.length < 2) return 0;
    const span = t - this.ticks[0];
    const fps = span > 0 ? ((this.ticks.length - 1) * 1000) / span : 0;
    if (t - this.firstT >= this.windowMs) this.min = this.min == null ? fps : Math.min(this.min, fps);
    return fps;
  }

  summary() {
    const span = this.lastT - this.firstT;
    const avg = this.count >= 2 && span > 0 ? ((this.count - 1) * 1000) / span : null;
    return { avg, min: this.min };
  }
}
