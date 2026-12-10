// One Euro filter for landmark lists: strong smoothing while a point is still (kills camera jitter), almost none while it
// moves fast (no lag). MediaPipe Tasks has no landmark smoothing of its own, so body points shake on phone cameras.
// Casiez et al. 2012. Units: coordinates per second; minCutoff/dCutoff in Hz.
const alpha = (cutoff, dt) => { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); };

export class PointsFilter {
  constructor({ minCutoff = 1.2, beta = 4, dCutoff = 1 } = {}) { Object.assign(this, { minCutoff, beta, dCutoff }); this.reset(); }
  reset() { this.x = null; this.dx = null; this.t = null; }
  /** pts: array of [x, y, ...rest] (or {x,y,...}); t in seconds. Returns a new smoothed array of the same shape.
   *  lead (s): also move each point ahead along its velocity, e.g. by the tracking delay, so drawn dots sit on the
   *  live video instead of trailing behind it. */
  filter(pts, t, lead = 0) {
    if (!pts) { this.reset(); return pts; }
    const obj = !Array.isArray(pts[0]);
    const cur = pts.map(p => obj ? [p.x, p.y, p.z ?? 0] : p.slice(0, 3));
    if (!this.x || this.x.length !== cur.length || t <= this.t || t - this.t > 0.5) {
      this.x = cur; this.dx = cur.map(p => p.map(() => 0)); this.t = t; return pts;
    }
    const dt = t - this.t; this.t = t;
    const ad = alpha(this.dCutoff, dt);
    for (let i = 0; i < cur.length; i++) {
      // one cutoff per point from its 2D speed, so x and y stay consistent
      let sp = 0;
      for (let j = 0; j < 3; j++) { const d = (cur[i][j] - this.x[i][j]) / dt; this.dx[i][j] += ad * (d - this.dx[i][j]); if (j < 2) sp += this.dx[i][j] ** 2; }
      const a = alpha(this.minCutoff + this.beta * Math.sqrt(sp), dt);
      for (let j = 0; j < 3; j++) this.x[i][j] += a * (cur[i][j] - this.x[i][j]);
    }
    const X = lead > 0 ? this.x.map((q, i) => [q[0] + this.dx[i][0] * lead, q[1] + this.dx[i][1] * lead, q[2]]) : this.x;
    return pts.map((p, i) => obj ? { ...p, x: X[i][0], y: X[i][1], z: X[i][2] } : [X[i][0], X[i][1], X[i][2], ...p.slice(3)]);
  }
}

/** Up to two hands: each new hand is matched to the filter that last saw a hand nearest to its wrist. */
export class HandsFilter {
  constructor(opts) { this.f = [new PointsFilter(opts), new PointsFilter(opts)]; this.last = [null, null]; }
  filter(hands, t, lead = 0, key = 'raw') {
    const used = [false, false];
    return hands.map(h => {
      const w = Array.isArray(h[key][0]) ? h[key][0] : [h[key][0].x, h[key][0].y];
      let best = -1, bd = 0.15;
      for (let k = 0; k < 2; k++) if (!used[k] && this.last[k]) { const d = Math.hypot(w[0] - this.last[k][0], w[1] - this.last[k][1]); if (d < bd) { bd = d; best = k; } }
      if (best < 0) { best = used[0] ? 1 : this.last[0] && !this.last[1] ? 1 : 0; if (used[best]) best = 1 - best; this.f[best].reset(); }
      used[best] = true; this.last[best] = w;
      return { ...h, [key]: this.f[best].filter(h[key], t, lead) };
    }).concat(this.forget(used));
  }
  forget(used) { for (let k = 0; k < 2; k++) if (!used[k]) { this.last[k] = null; this.f[k].reset(); } return []; }
}
