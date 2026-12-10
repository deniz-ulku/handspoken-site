// Feature extraction. MUST stay identical to training/features.py (checked by tests/unit.mjs).
// Landmarks are in "square units": x and z are multiplied by the frame aspect (w/h).

export const LETTER_DIM = 273;
export const WORD_DIM = 234;
export const ACT_Y = 1.6;
const PALM = [5, 9, 13, 17];
const POSE_IDX = [0, 2, 5, 9, 10, 11, 12, 13, 14, 15, 16];

/** lm: array of 21 [x,y,z] -> Float32Array(63) wrist-centred, palm-normalised */
export function handNorm(lm) {
  const w = lm[0];
  let s = 0;
  for (const k of PALM) {
    const dx = lm[k][0] - w[0], dy = lm[k][1] - w[1], dz = lm[k][2] - w[2];
    s += Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  s = Math.max(s / 4, 1e-6);
  const q = new Float32Array(63);
  for (let i = 0; i < 21; i++) {
    q[i * 3] = (lm[i][0] - w[0]) / s;
    q[i * 3 + 1] = (lm[i][1] - w[1]) / s;
    q[i * 3 + 2] = (lm[i][2] - w[2]) / s;
  }
  return q;
}

export function letterFeatures(lm) {
  const q = handNorm(lm);
  const f = new Float32Array(LETTER_DIM);
  f.set(q, 0);
  let o = 63;
  for (let i = 0; i < 21; i++) {
    for (let j = i + 1; j < 21; j++) {
      const dx = q[i * 3] - q[j * 3], dy = q[i * 3 + 1] - q[j * 3 + 1], dz = q[i * 3 + 2] - q[j * 3 + 2];
      f[o++] = Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
  }
  return f;
}

/** Mirror landmarks horizontally (left <-> right hand) in square units. */
export function mirrorLm(lm) {
  return lm.map(p => [-p[0], p[1], p[2]]);
}

/** pose: 33 x [x,y,z,vis] -> {cx,cy,s} | null */
export function bodyRef(pose) {
  if (!pose) return null;
  const L = pose[11], R = pose[12];
  if (L[3] < 0.3 || R[3] < 0.3) return null;
  const s = Math.hypot(L[0] - R[0], L[1] - R[1]);
  if (s < 1e-3) return null;
  return { cx: (L[0] + R[0]) / 2, cy: (L[1] + R[1]) / 2, s };
}

/** hands: [{lm, label}] (max 2). Returns [rightLm|null, leftLm|null] (the person's own sides). */
export function assignHands(hands, pose, hasPose) {
  const out = [null, null];
  if (!hands.length) return out;
  if (hasPose) {
    const pr = pose[16], pl = pose[15];
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (hands.length === 1) {
      const w = hands[0].lm[0];
      out[d(w, pr) <= d(w, pl) ? 0 : 1] = hands[0].lm;
    } else {
      const a = hands[0].lm[0], b = hands[1].lm[0];
      if (d(a, pr) + d(b, pl) <= d(a, pl) + d(b, pr)) { out[0] = hands[0].lm; out[1] = hands[1].lm; }
      else { out[0] = hands[1].lm; out[1] = hands[0].lm; }
    }
    return out;
  }
  for (const h of hands.slice(0, 2)) {
    let k = h.label === 'Left' ? 0 : 1;
    if (out[k] === null) out[k] = h.lm;
    else if (out[1 - k] === null) out[1 - k] = h.lm;
  }
  return out;
}

/** One frame -> {f: Float32Array(WORD_DIM), active, sides:[R,L]} ; ref = {cx,cy,s} */
export const POSE_ACT = { on: false };
export function frameFeatures(hands, pose, ref) {
  const { cx, cy, s } = ref;
  const hasPose = bodyRef(pose) !== null;
  const rl = assignHands(hands, pose, hasPose);
  const f = new Float32Array(WORD_DIM);
  let active = false;
  for (let k = 0; k < 2; k++) {
    const lm = rl[k];
    if (!lm) continue;
    const o = k * 106;
    for (let i = 0; i < 21; i++) {
      f[o + i * 2] = (lm[i][0] - cx) / s;
      f[o + i * 2 + 1] = (lm[i][1] - cy) / s;
    }
    f.set(handNorm(lm), o + 42);
    f[o + 105] = 1;
    if (f[o + 1] < ACT_Y) active = true;
  }
  // bad cameras lose the hand while the body tracker still sees the wrist: a raised body wrist also means signing
  if (!active && !rl[0] && !rl[1] && hasPose && POSE_ACT.on) for (const [w, e] of [[15, 13], [16, 14]]) { const p = pose[w], q = pose[e]; if (p && q && (p[3] ?? 1) > 0.6 && p[1] < q[1]) active = true; }
  if (hasPose) {
    for (let i = 0; i < POSE_IDX.length; i++) {
      const p = pose[POSE_IDX[i]];
      f[212 + i * 2] = (p[0] - cx) / s;
      f[213 + i * 2] = (p[1] - cy) / s;
    }
  }
  return { f, active, sides: rl };
}

/** Fallback reference when no body has ever been seen: derived from a hand. */
export function handRef(lm) {
  let ps = 0;
  for (const k of PALM) ps += Math.hypot(lm[k][0] - lm[0][0], lm[k][1] - lm[0][1]);
  ps /= 4;
  return { cx: lm[0][0], cy: lm[0][1] - 2 * ps, s: 4 * ps };
}

/** Nearest-frame resampling indices (identical to python resample_idx). */
export function resampleIdx(ts, t0, t1, n) {
  const out = new Int32Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const tt = t0 + (t1 - t0) * (n > 1 ? i / (n - 1) : 0);
    while (j + 1 < ts.length && Math.abs(ts[j + 1] - tt) <= Math.abs(ts[j] - tt)) j++;
    out[i] = j;
  }
  return out;
}

// ---------------- TİD (Turkish) two-hand letter features (= training/features.py tid_letter_features) ----------------
export const TID_DIM = 290;
const TID_FAR = 3.5;
const TID_KEY = [0, 4, 8, 12, 16, 20];
export function palmSize3(lm) {
  let s = 0;
  for (const k of PALM) s += Math.hypot(lm[k][0] - lm[0][0], lm[k][1] - lm[0][1], lm[k][2] - lm[0][2]);
  return s / 4;
}
const centroid = h => { const c = [0, 0, 0]; for (const p of h) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; } return c.map(v => v / h.length); };

/** hands: array of landmark arrays (0..2). Returns the hands forming the letter, ordered left->right in the image. */
export function tidSelect(hands) {
  let hs = hands.slice(0, 2);
  if (hs.length === 2) {
    const ps = (palmSize3(hs[0]) + palmSize3(hs[1])) / 2;
    const ca = centroid(hs[0]), cb = centroid(hs[1]);
    if (Math.hypot(ca[0] - cb[0], ca[1] - cb[1]) > TID_FAR * Math.max(ps, 1e-6)) hs = [ca[1] <= cb[1] ? hs[0] : hs[1]];
  }
  return hs.slice().sort((a, b) => a[0][0] - b[0][0]);
}

export function tidLetterFeatures(hands) {
  const hs = tidSelect(hands);
  const f = new Float32Array(TID_DIM);
  if (!hs.length) return f;
  const c = centroid(hs.flat());
  const s = Math.max(hs.reduce((a, h) => a + palmSize3(h), 0) / hs.length, 1e-6);
  hs.forEach((h, k) => {
    for (let i = 0; i < 21; i++) for (let d = 0; d < 3; d++) f[k * 63 + i * 3 + d] = (h[i][d] - c[d]) / s;
    f.set(handNorm(h), 126 + k * 63);
    f[252 + k] = 1;
  });
  if (hs.length === 2) {
    let o = 254;
    for (const i of TID_KEY) for (const j of TID_KEY) {
      const a = hs[0][i], b = hs[1][j];
      f[o++] = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / s;
    }
  }
  return f;
}
