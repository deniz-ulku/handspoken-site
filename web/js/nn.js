// Tiny dependency-free neural network runtime (runs on any device, no WebGL/WASM needed).
// Supports the layer types exported by training/export.py: dense, conv1d, meanmax pooling,
// LayerNorm + GELU, residual connections. Weights are base64 float32 or float16.

function b64ToBytes(b64) {
  if (typeof atob === 'function') {
    const s = atob(b64); const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

function f16ToF32(u16) {
  const out = new Float32Array(u16.length);
  for (let i = 0; i < u16.length; i++) {
    const h = u16[i], s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, m = h & 0x3ff;
    out[i] = e === 0 ? s * m * 5.960464477539063e-8 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * Math.pow(2, e - 15);
  }
  return out;
}

export function decode(t, dtype) {
  if (t == null) return null;
  const b = b64ToBytes(t);
  if (dtype === 'f16') return f16ToF32(new Uint16Array(b.buffer, b.byteOffset, b.byteLength / 2));
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}

// erf approximation (max err 1.5e-7) for exact GELU like PyTorch
function erf(x) {
  const s = x < 0 ? -1 : 1; x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}
const gelu = x => 0.5 * x * (1 + erf(x * Math.SQRT1_2));

function layerNormAct(v, off, n, ln, act) {
  if (ln) {
    let m = 0; for (let i = 0; i < n; i++) m += v[off + i]; m /= n;
    let va = 0; for (let i = 0; i < n; i++) { const d = v[off + i] - m; va += d * d; } va /= n;
    const inv = 1 / Math.sqrt(va + ln.eps);
    for (let i = 0; i < n; i++) v[off + i] = (v[off + i] - m) * inv * ln.g[i] + ln.b[i];
  }
  if (act === 'gelu') for (let i = 0; i < n; i++) v[off + i] = gelu(v[off + i]);
  else if (act === 'relu') for (let i = 0; i < n; i++) if (v[off + i] < 0) v[off + i] = 0;
}

function dot(a, ao, b, bo, n) {
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, i = 0;
  for (; i + 3 < n; i += 4) { s0 += a[ao + i] * b[bo + i]; s1 += a[ao + i + 1] * b[bo + i + 1]; s2 += a[ao + i + 2] * b[bo + i + 2]; s3 += a[ao + i + 3] * b[bo + i + 3]; }
  for (; i < n; i++) s0 += a[ao + i] * b[bo + i];
  return (s0 + s1) + (s2 + s3);
}

export class Model {
  constructor(json) {
    const dt = json.dtype || 'f32';
    this.meta = json;
    this.mean = decode(json.mean, dt);
    this.std = decode(json.std, dt);
    this.layers = json.layers.map(L => ({
      ...L, W: decode(L.W, dt), b: decode(L.b, dt),
      ln: L.ln ? { g: decode(L.ln.g, dt), b: decode(L.ln.b, dt), eps: L.ln.eps } : null,
    }));
    this.labels = json.labels;
    for (const L of this.layers) if (L.type === 'conv1d') {
      const { cin, cout, k } = L, Wt = new Float32Array(cout * k * cin);
      for (let c = 0; c < cout; c++) for (let kk = 0; kk < k; kk++) for (let i = 0; i < cin; i++) Wt[(c * k + kk) * cin + i] = L.W[c * cin * k + i * k + kk];
      L.Wt = Wt;
    }
  }

  static async load(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error('model load failed ' + url);
    return new Model(await r.json());
  }

  /** x: Float32Array of length T*F (T=1 for vector models). Returns Float32Array logits. */
  forward(x, T = 1, upto = this.layers.length) {
    let F = x.length / T;
    let h = new Float32Array(x.length);
    for (let t = 0; t < T; t++) for (let i = 0; i < F; i++) h[t * F + i] = (x[t * F + i] - this.mean[i]) / this.std[i];
    for (const L of this.layers.slice(0, upto)) {
      if (L.type === 'dense') {
        const o = new Float32Array(T * L.out), W = L.W, n = L.in;
        for (let t = 0; t < T; t++) {
          const ho = t * n;
          for (let j = 0; j < L.out; j++) o[t * L.out + j] = L.b[j] + dot(W, j * n, h, ho, n);
          layerNormAct(o, t * L.out, L.out, L.ln, L.act);
        }
        if (L.residual) for (let i = 0; i < o.length; i++) o[i] += h[i];
        h = o; F = L.out;
      } else if (L.type === 'conv1d') {
        const { cin, cout, k } = L; const dil = L.dilation || 1; const pad = ((k - 1) * dil) >> 1, Wt = L.Wt;
        const o = new Float32Array(T * cout);
        for (let t = 0; t < T; t++) {
          for (let c = 0; c < cout; c++) {
            let s = L.b[c];
            for (let kk = 0; kk < k; kk++) {
              const tt = t + kk * dil - pad;
              if (tt < 0 || tt >= T) continue;
              s += dot(Wt, (c * k + kk) * cin, h, tt * cin, cin);
            }
            o[t * cout + c] = s;
          }
          layerNormAct(o, t * cout, cout, L.ln, L.act);
        }
        if (L.residual) for (let i = 0; i < o.length; i++) o[i] += h[i];
        h = o; F = cout;
      } else if (L.type === 'meanmax') {
        const o = new Float32Array(2 * F);
        for (let i = 0; i < F; i++) { let m = 0, mx = -Infinity; for (let t = 0; t < T; t++) { const v = h[t * F + i]; m += v; if (v > mx) mx = v; } o[i] = m / T; o[F + i] = mx; }
        h = o; T = 1; F = 2 * F;
      }
    }
    return h;
  }

  /** logits + the sign's fingerprint (input of the last layer: what the model 'thinks' the sign looks like) */
  run(x, T = 1) {
    const e = this.forward(x, T, this.layers.length - 1), L = this.layers.at(-1), z = new Float32Array(L.out);
    for (let j = 0; j < L.out; j++) z[j] = L.b[j] + dot(L.W, j * L.in, e, 0, L.in);
    return { z, e };
  }

  predict(x, T = 1) {
    const z = this.forward(x, T);
    let mx = -Infinity; for (const v of z) if (v > mx) mx = v;
    let s = 0; const p = new Float32Array(z.length);
    for (let i = 0; i < z.length; i++) { p[i] = Math.exp(z[i] - mx); s += p[i]; }
    for (let i = 0; i < z.length; i++) p[i] /= s;
    return p;
  }
}

export function topk(p, labels, k = 3) {
  return Array.from(p).map((v, i) => [labels[i], v]).sort((a, b) => b[1] - a[1]).slice(0, k);
}
