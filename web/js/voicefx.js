// Voice personas from one neural voice: separate control of pitch (voice "height") and formants (vocal-tract
// "size"), so a child voice is not a chipmunk and an older voice is not just slow.
//   formant shift: resampling (moves pitch + formants + duration together)
//   pitch shift:   TD-PSOLA (moves pitch only, can also restore duration)
// Pure JS, no dependencies, runs in a worker or the page.

/** resample by factor f (>1 = higher/shorter). Cubic (Catmull-Rom) interpolation. */
export function resample(x, f) {
  const n = Math.max(1, Math.floor(x.length / f));
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i * f, k = Math.floor(t), u = t - k;
    const a = x[k - 1] ?? x[k] ?? 0, b = x[k] ?? 0, c = x[k + 1] ?? b, d = x[k + 2] ?? c;
    y[i] = b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)));
  }
  return y;
}

/** per-hop pitch period in samples (0 = unvoiced), normalised autocorrelation on a decimated copy */
export function trackPitch(x, sr, { fmin = 60, fmax = 450, hopMs = 5 } = {}) {
  const dec = Math.max(1, Math.round(sr / 12000));
  const xs = dec > 1 ? new Float32Array(Math.floor(x.length / dec)).map((_, i) => x[i * dec]) : x;
  const s = sr / dec, hop = Math.round(sr * hopMs / 1000), W = Math.round(s * 0.03);
  const lo = Math.floor(s / fmax), hi = Math.ceil(s / fmin);
  const out = new Float32Array(Math.ceil(x.length / hop));
  let prev = 0;
  for (let h = 0; h < out.length; h++) {
    const c = Math.floor(h * hop / dec) - (W >> 1);
    if (c < 0 || c + W + hi >= xs.length) continue;
    let e0 = 0; for (let i = 0; i < W; i++) e0 += xs[c + i] * xs[c + i];
    if (e0 < 1e-6 * W) { prev = 0; continue; }
    let best = 0, bl = 0;
    for (let L = lo; L <= hi; L++) {
      let r = 0, e1 = 0;
      for (let i = 0; i < W; i++) { r += xs[c + i] * xs[c + i + L]; e1 += xs[c + i + L] * xs[c + i + L]; }
      let v = r / Math.sqrt(e0 * e1 + 1e-12);
      if (prev) v += 0.06 * (1 - Math.min(1, Math.abs(L * dec - prev) / prev)); // continuity bonus
      if (v > best) { best = v; bl = L; }
    }
    out[h] = best > 0.55 ? bl * dec : 0;
    prev = out[h];
  }
  // median-of-3 cleanup
  const m = out.slice();
  for (let i = 1; i < out.length - 1; i++) { const a = [out[i - 1], out[i], out[i + 1]].sort((p, q) => p - q); m[i] = a[1]; }
  return { period: m, hop };
}

/** TD-PSOLA. pitch: factor on F0 (formants kept). time: output duration / input duration. */
export function psola(x, sr, pitch = 1, time = 1, track = null) {
  const { period, hop } = track || trackPitch(x, sr);
  const unv = Math.round(sr * 0.008);
  // analysis marks: one per period, aligned to local peaks in voiced parts
  const marks = [], per = [];
  let t = 0;
  while (t < x.length) {
    const P = period[Math.min(period.length - 1, Math.floor(t / hop))] || 0;
    const step = P || unv;
    let m = t;
    if (P) { let bv = -Infinity; for (let k = Math.max(0, t - (P >> 2)); k < Math.min(x.length, t + (P >> 2)); k++) if (x[k] > bv) { bv = x[k]; m = k; } }
    marks.push(m); per.push(P);
    t = Math.max(m, t) + step;
  }
  const n = Math.round(x.length * time);
  const y = new Float32Array(n), wsum = new Float32Array(n);
  let o = 0, guard = 0;
  while (o < n && guard++ < 1e7) {
    // nearest analysis mark for this output time
    const src = o / time;
    let lo = 0, hi = marks.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (marks[mid] <= src) lo = mid; else hi = mid; }
    const j = Math.abs(marks[hi] - src) < Math.abs(marks[lo] - src) ? hi : lo;
    const P = per[j] || unv, voiced = per[j] > 0;
    const half = P;                               // grain = 2 periods, Hann window
    const c = marks[j];
    for (let k = -half; k < half; k++) {
      const si = c + k, oi = Math.round(o) + k;
      if (si < 0 || si >= x.length || oi < 0 || oi >= n) continue;
      const w = 0.5 + 0.5 * Math.cos(Math.PI * k / half);
      y[oi] += x[si] * w; wsum[oi] += w;
    }
    o += voiced ? P / pitch : P;                    // unvoiced: keep spacing (noise stays noise)
  }
  for (let i = 0; i < n; i++) if (wsum[i] > 1e-3) y[i] /= Math.max(wsum[i], 0.5);
  return y;
}

// Persona recipes, on top of the female base voice (Ahenk Cep f022, F0 around 200 Hz).
//   formant: vocal-tract scale (resample), pitch: extra F0 factor (PSOLA), speed: speaking rate,
//   trem: slight age tremor (Hz, depth)
export const VOICE_RECIPES = {
  woman:      { formant: 1.00, pitch: 1.00, speed: 1.00 },
  girl:       { formant: 1.16, pitch: 1.22, speed: 1.04 },
  boy:        { formant: 1.10, pitch: 1.15, speed: 1.04 },
  olderwoman: { formant: 0.96, pitch: 0.88, speed: 0.90, trem: [5.5, 0.05] },
  man:        { formant: 0.85, pitch: 0.54, speed: 1.00 },
  olderman:   { formant: 0.83, pitch: 0.50, speed: 0.90, trem: [5, 0.05] },
};

/** base audio -> persona audio (same sample rate). Peak-normalised. */
export function applyPersona(x, sr, id) {
  const r = VOICE_RECIPES[id] || VOICE_RECIPES.woman;
  let y = x;
  if (r.formant !== 1) y = resample(y, r.formant);           // formants*f, pitch*f, duration/f
  const pitchLeft = r.pitch / r.formant;                      // remaining F0 change after resampling
  const time = r.formant;                                     // restore the original duration
  if (Math.abs(pitchLeft - 1) > 0.01 || Math.abs(time - 1) > 0.01) y = psola(y, sr, pitchLeft, time);
  if (r.trem) { const [hz, d] = r.trem; for (let i = 0; i < y.length; i++) y[i] *= 1 - d + d * Math.sin(2 * Math.PI * hz * i / sr); }
  let pk = 0; for (const v of y) pk = Math.max(pk, Math.abs(v));
  if (pk > 0) { const g = 0.89 / pk; for (let i = 0; i < y.length; i++) y[i] *= g; }
  return y;
}
