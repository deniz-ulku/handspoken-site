// Streaming per-frame word features (mirrors training/features.py video_features).
import { bodyRef, frameFeatures, handRef, resampleIdx, WORD_DIM } from './features.js';

export class FeatureStream {
  constructor() { this.reset(); }
  reset() { this.ref = null; }
  /** hands: [{lm,label}], pose: 33x[x,y,z,vis] | null. Returns {f, active, sides} or null if no ref yet. */
  push(hands, pose) {
    const r = bodyRef(pose);
    if (r) this.ref = r;
    else if (!this.ref && hands.length) this.ref = handRef(hands[0].lm);
    if (!this.ref) return { f: new Float32Array(WORD_DIM), active: false, sides: [null, null] };
    return frameFeatures(hands, pose, this.ref);
  }
}

/** Fast movement blurs the hand and the tracker loses it for a few frames. Inside a finished sign we know where the hand
 *  was before and after, so short gaps (<= maxGap s) are filled by linear interpolation. Returns new frames; input untouched. */
export function fillHandGaps(frames, maxGap = 0.3) {
  let out = null;
  for (let k = 0; k < 2; k++) {
    const o = k * 106;
    let a = -1;
    for (let i = 0; i < frames.length; i++) {
      if (!frames[i].f[o + 105]) continue;
      if (a >= 0 && i - a > 1 && frames[i].t - frames[a].t <= maxGap) {
        out ||= frames.map(x => ({ ...x }));
        const fa = frames[a].f, fb = frames[i].f, ta = frames[a].t, span = frames[i].t - ta;
        for (let j = a + 1; j < i; j++) {
          if (out[j].f === frames[j].f) out[j].f = Float32Array.from(frames[j].f);
          const u = (frames[j].t - ta) / span, g = out[j].f;
          for (let d = 0; d < 105; d++) g[o + d] = fa[o + d] + (fb[o + d] - fa[o + d]) * u;
          g[o + 105] = 1;
        }
      }
      a = i;
    }
  }
  return out || frames;
}

/** Resample a list of {t, f} frames between t0..t1 to n frames -> Float32Array(n*WORD_DIM)
 *  interp: blend the two frames around each sample time (low frame rates: smooth motion like the 30 fps training
 *  videos instead of repeated frames). Hands/body missing in either frame => nearest frame, as without interp. */
export function buildWindow(frames, t0, t1, n, interp = false) {
  const ts = frames.map(x => x.t);
  const idx = resampleIdx(ts, t0, t1, n);
  const out = new Float32Array(n * WORD_DIM);
  for (let i = 0; i < n; i++) {
    out.set(frames[idx[i]].f, i * WORD_DIM);
    if (!interp) continue;
    const tt = t0 + (t1 - t0) * (n > 1 ? i / (n - 1) : 0);
    let a = idx[i]; if (ts[a] > tt && a > 0) a--;
    const b = a + 1;
    if (b >= frames.length || ts[a] > tt || ts[b] < tt || ts[b] - ts[a] < 1e-6) continue;
    const u = (tt - ts[a]) / (ts[b] - ts[a]), fa = frames[a].f, fb = frames[b].f, o = i * WORD_DIM;
    for (let k = 0; k < 2; k++) {
      const h = k * 106;
      if (!fa[h + 105] || !fb[h + 105]) continue;
      for (let d = 0; d < 105; d++) out[o + h + d] = fa[h + d] + (fb[h + d] - fa[h + d]) * u;
    }
    let pa = false, pb = false;
    for (let d = 212; d < WORD_DIM; d++) { if (fa[d]) pa = true; if (fb[d]) pb = true; }
    if (pa && pb) for (let d = 212; d < WORD_DIM; d++) out[o + d] = fa[d] + (fb[d] - fa[d]) * u;
  }
  return out;
}

/** Mirror a window in feature space (left-handed signer <-> right-handed). Matches training/train_words.py mirror_feats */
const PM = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9];
export function mirrorWindow(x, n) {
  const out = new Float32Array(x.length);
  for (let t = 0; t < n; t++) {
    const o = t * WORD_DIM;
    for (let k = 0; k < 2; k++) {
      const src = o + k * 106, dst = o + (1 - k) * 106;
      for (let i = 0; i < 21; i++) { out[dst + i * 2] = -x[src + i * 2]; out[dst + i * 2 + 1] = x[src + i * 2 + 1]; }
      for (let i = 0; i < 21; i++) { out[dst + 42 + i * 3] = -x[src + 42 + i * 3]; out[dst + 42 + i * 3 + 1] = x[src + 42 + i * 3 + 1]; out[dst + 42 + i * 3 + 2] = x[src + 42 + i * 3 + 2]; }
      out[dst + 105] = x[src + 105];
    }
    for (let i = 0; i < 11; i++) { out[o + 212 + PM[i] * 2] = -x[o + 212 + i * 2]; out[o + 213 + PM[i] * 2] = x[o + 213 + i * 2]; }
  }
  return out;
}
