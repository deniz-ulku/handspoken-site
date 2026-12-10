// Real-time sign recogniser: fingerspelled letters (per-frame model + hold detection)
// and whole-word signs (sequence model over motion segments). Emits events, no UI here.
import { letterFeatures, tidLetterFeatures, tidSelect, mirrorLm, POSE_ACT } from './features.js';
import { FeatureStream, buildWindow, mirrorWindow, fillHandGaps } from './wordseq.js';

export const DEFAULTS = {
  poseAct: true,           // runs29-31 (wrist above elbow): bad webcams 13.7 -> 24.0%, good 79.0 -> 82.3%, fast sentences 33 -> 41%. A raised body wrist counts as signing even when the hand is not found (bad cameras)
  mode: 'auto',            // 'auto' | 'words' | 'letters'
  letterHold: 0.25,        // seconds a letter must be held steady (while spelling)
  firstLetterHold: 0.6,    // first letter of a spelled word
  letterConf: 0.55,
  letterSwitchFrames: 3,   // frames another letter must win in a row to replace the held one (1 = old behaviour)
  letterMaxSpeed: 2.2,     // palm-sizes per second; faster = moving, not spelling
  wordConf: 0.35,          // calibrated on validation signers (training/calibrate_words.py)
  wordMargin: 0.1,         // ...and must beat the runner-up by this much
  segGap: 0.30,            // seconds of rest/pause that end a sign
  pauseSpeed: 0.6,         // shoulder-widths/s below which hands count as paused
  minSeg: 0.35, maxSeg: 2.6,
  spellGap: 0.9,           // hands down this long after the last letter => spelled word complete
  spellTimeout: 3.0,       // hands still up but no new letter this long => spelled word complete
  sentenceGap: 0.8,        // seconds with hands down => sentence complete (1.3 -> 0.8: spoken 0.5 s sooner, same accuracy on 250 real sentences)
  timeSmooth: true,        // hand-speed smoothing and frame-count rules by time (same behaviour at 12/15/30 fps)
  letterSmooth: 0,         // seconds: time constant for averaging letter probabilities over frames (0 = off)
  interp: false,           // low frame rates: interpolate between frames when building the word model input
  fillGaps: 0,             // seconds: hand lost this briefly inside a sign (motion blur) => interpolated (0 = off)
  dynLetters: true,        // TİD moving letters (İ Ş Ö Ü Ğ = base shape I S O U G + a snap/shake): the shape kept while moving counts once
  dynHold: 0.3,            // seconds the same base shape must be seen (moving) before it counts
  split: true,             // continuous signing (no pause between signs): long motion is split where the word model is surest
  splitAbove: 1.5,         // seconds: motion longer than this is tried as 2+ signs
  splitMin: 0.45, splitMax: 2.4,   // allowed sign length when splitting
  splitBonus: 0.2,         // log-probability bonus per sign (higher = more willing to split); .3 -> .2 with streaming: real sentences 47.3 -> 54.7% exact, fast 54 -> 57%
  stream: true, streamAt: 1.6, streamEvery: 0.6, streamLag: 0.3, streamKeep: 0.9,   // continuous signing: say finished signs while signing goes on
  splitMaxSeg: 6.0,        // with splitting, motion can run this long before it is cut (it is split afterwards)
  splitConf: 0.5,          // a piece of split motion must be at least this sure to be said
  splitCuts: 6, splitFast: true,   // split search budget: candidate cut points; quick single model runs while searching
  splitKeep: 0.6,          // the whole motion read as one sign this surely (and not too long) => no split
  personalBeta: 4, personalTau: 0.75,   // the user's own signs (personal_eval.py)
  dropUnnamed: 0,          // an unnamed moving sign this long (s) takes its 1-2 stray letters with it (0 = off)
};
function softmax(z) { let mx = -Infinity; for (const v of z) mx = Math.max(mx, v); const p = new Float32Array(z.length); let s = 0; for (let i = 0; i < z.length; i++) s += (p[i] = Math.exp(z[i] - mx)); for (let i = 0; i < p.length; i++) p[i] /= s; return p; }
const normalizeE = e => normalize(e);
function normalize(e) { let n = 0; for (const v of e) n += v * v; n = Math.sqrt(n) || 1; return Float32Array.from(e, v => v / n); }
/** best cosine similarity per word between a fingerprint and the user's saved examples [{label, e}] */
export function personalSims(emb, mine) {
  const e = normalize(emb), out = new Map();
  for (const m of mine) { let d = 0; for (let i = 0; i < e.length; i++) d += e[i] * m.e[i]; if (d > (out.get(m.label) ?? -1)) out.set(m.label, d); }
  return out;
}
// base shapes whose movement makes another letter: one letter, never a double, while the shape stays the same
const DYN_BASE = new Set(['I', 'S', 'O', 'U', 'G']);

const PALM = [5, 9, 13, 17];
const palmSize = lm => PALM.reduce((s, k) => s + Math.hypot(lm[k][0] - lm[0][0], lm[k][1] - lm[0][1]), 0) / 4;

export class Recognizer {
  constructor({ letterModel, wordModel, extraWordModels, opts = {} }) {
    this.lm = letterModel; this.wm = wordModel; this.wmExtra = extraWordModels || [];
    this.o = { ...DEFAULTS, ...opts };
    POSE_ACT.on = this.o.poseAct;
    this.T = wordModel?.meta?.T || 24;
    this.listeners = {};
    this.reset();
  }
  on(ev, fn) { (this.listeners[ev] ||= []).push(fn); return this; }
  emit(ev, d) { for (const f of this.listeners[ev] || []) f(d); }
  set(opts) {
    // switching teaching on/off: a sign in progress belongs to the old mode, start fresh
    if ('teach' in opts && !!opts.teach !== !!this.o.teach) { this.seg = null; this.prevSeg = null; this.spelling = false; this.spellCount = 0; }
    Object.assign(this.o, opts);
  }
  /** the user's own signs: [{label, e: number[]}] (fingerprints from 'teachSample') */
  setPersonal(list) { this.personal = (list || []).map(m => ({ label: m.label, e: Float32Array.from(m.e) })); }

  reset() {
    this.fs = new FeatureStream();
    this.frames = [];           // {t, f, active, speed}
    this.seg = null;            // {t0, lastActive, letters, pauseStart}
    this.lastLetterAt = -1e9; this.lastActiveAt = -1e9; this.pendingSentence = false; this.spelling = false;
    this.cand = null; this.candSince = 0; this.lastCommitted = null; this.released = true;
    this.prevWrist = null; this.speed = 0; this.prevBody = null; this.bodySpeed = 0;
    this.letterProbs = null; this.lastWord = null;
    this.spellCount = 0; this.lastWordAt = -1e9; this.prevSeg = null;
  }

  /** feed one frame. det = Vision.detect() result, t = seconds */
  push(det, t) {
    const o = this.o;
    const hands = det.hands;
    const r = this.fs.push(hands, det.pose);
    const ref = this.fs.ref;
    // body-relative hand speed (for pauses/segments)
    let bs = 0;
    if (ref && this.prevBody && t > this.prevBody.t) {
      for (let k = 0; k < 2; k++) {
        const a = r.sides[k], b = this.prevBody.sides[k];
        if (a && b) bs = Math.max(bs, Math.hypot(a[0][0] - b[0][0], a[0][1] - b[0][1]) / ref.s / (t - this.prevBody.t));
      }
    }
    // (timeSmooth: same smoothing time at any frame rate; 0.6/0.4 per frame at 30 fps)
    const wb = o.timeSmooth && this.prevBody && t > this.prevBody.t ? 1 - Math.exp(-Math.min(0.5, t - this.prevBody.t) / 0.0654) : 0.4;
    this.bodySpeed = (1 - wb) * this.bodySpeed + wb * bs;
    this.prevBody = { t, sides: r.sides };
    const fr = { t, f: r.f, active: r.active, speed: this.bodySpeed };
    const lastT = this.frames.length ? this.frames[this.frames.length - 1].t : t;
    if (t > lastT) this.dt = this.dt ? 0.9 * this.dt + 0.1 * Math.min(0.5, t - lastT) : Math.min(0.5, t - lastT);
    this.frames.push(fr);
    while (this.frames.length && t - this.frames[0].t > 6) this.frames.shift();
    if (r.active) this.lastActiveAt = t;

    // ---------- letters ----------
    let letterInfo = null;
    if (hands.length) this.lastHandsAt = t;
    const handsGone = !hands.length && t - (this.lastHandsAt ?? -1e9) > 0.4;   // brief tracking dropouts are ignored
    if (o.mode !== 'words' && hands.length) letterInfo = this.letters(hands, r, t);
    else if (o.mode === 'words' || handsGone) { this.cand = null; this.letterProbs = null; this.pSmooth = null; if (handsGone) { this.released = true; this.wristHist = null; this.speed = 0; this.run = null; } }

    // ---------- word segments ----------
    if (o.mode !== 'letters') this.segments(fr, t);

    // spelled word complete?
    // spelled word complete: hands dropped, or no new letter for a while (moving between letters is not an end)
    if (this.spelling && ((handsGone && t - this.lastLetterAt > o.spellGap) || t - this.lastLetterAt > o.spellTimeout)) {
      this.endSpelling(t);
    }
    // sentence complete?
    if (this.pendingSentence && t - this.lastActiveAt > o.sentenceGap && !this.seg) {
      this.pendingSentence = false;
      if (this.spelling) this.endSpelling(t);
      this.emit('sentenceEnd', { t });
    }
    this.emit('frame', { t, active: r.active, letter: letterInfo, speed: this.bodySpeed, seg: !!this.seg });
  }

  letters(hands, r, t) {
    const o = this.o;
    const tid = String(this.lm.meta?.feature || '').startsWith('tid');
    const lms = hands.map(h => h.lm);
    // the spelling hand(s): TİD letters can use both hands; one-hand alphabets use the raised hand
    const sel = tid ? tidSelect(lms) : [lms.reduce((a, b) => b[0][1] < a[0][1] ? b : a)];
    const lm = sel.reduce((a, b) => b[0][1] < a[0][1] ? b : a);
    // hand speed in palm-sizes per second, measured over ~150 ms of smoothed hand-centre positions:
    // frame-to-frame tracking noise averages out, real movement does not
    // centre of all spelling hands (following one of two hands at similar height would jump between them)
    const ps = Math.max(...sel.map(palmSize));
    let cx = 0, cy = 0;
    for (const h of sel) for (const k of [0, 5, 9, 13, 17]) { cx += h[k][0] / (5 * sel.length); cy += h[k][1] / (5 * sel.length); }
    if (this.wristHist?.length && this.wristHist.at(-1).n !== sel.length) { this.wristHist = null; this.pSmooth = null; }   // hand count changed
    const hist = this.wristHist || (this.wristHist = []);
    hist.push({ x: cx, y: cy, t, n: sel.length });
    // (low frame rates: shorter window, otherwise it stretches to 0.25 s+ and a finished move still counts as moving)
    const extra = o.timeSmooth ? Math.max(0, (this.dt || 1 / 30) - 1 / 30) : 0;
    const win = Math.max(0.08, 0.15 - 1.5 * extra);
    while (hist.length > 2 && t - hist[1].t >= win) hist.shift();
    const h0 = hist[0];
    const span = t - h0.t;
    const sp = span >= 0.05 ? Math.hypot(cx - h0.x, cy - h0.y) / Math.max(ps, 1e-4) / span : 0;
    // smoothing by time, not frames (= 0.6/0.4 per frame at 30 fps): on a 12-15 fps phone the hand counts as still
    // just as quickly after a move, otherwise short letter holds of fast signers never qualify
    const fdt = Math.min(0.5, Math.max(0, t - (this.lastLetterT ?? t))) || 1 / 30;
    this.lastLetterT = t;
    const wNew = o.timeSmooth ? 1 - Math.exp(-fdt / 0.0654) : 0.4;
    this.speed = (1 - wNew) * this.speed + wNew * sp;
    // frame-count rules expressed in 30 fps frames, converted to this device's frame rate
    const perFrame = o.timeSmooth ? Math.max(1, (this.dt || 1 / 30) * 30) : 1;
    const switchN = Math.max(2, Math.round(o.letterSwitchFrames / perFrame)), awayN = Math.max(3, Math.round(8 / perFrame));
    // mirror test-time augmentation => left and right hands behave identically
    const feat = tid ? x => tidLetterFeatures(x) : x => letterFeatures(x[0]);
    const src = tid ? lms : [lm];
    const p1 = this.lm.predict(feat(src));
    const p2 = this.lm.predict(feat(src.map(mirrorLm)));
    let p = p1.map((v, i) => (v + p2[i]) / 2);
    // noisy cameras: blend with the previous frames' probabilities while the hand is not moving fast
    // (the weight per frame is scaled by the frame interval, so 10 fps and 30 fps smooth over the same time)
    const a = o.letterSmooth > 0 && this.pSmooth && this.speed < o.letterMaxSpeed * 1.5
      ? Math.exp(-(this.dt || 1 / 30) / o.letterSmooth) : 0;
    if (a) p = p.map((v, i) => (1 - a) * v + a * this.pSmooth[i]);
    this.pSmooth = p;
    let bi = 0; for (let i = 1; i < p.length; i++) if (p[i] > p[bi]) bi = i;
    const L = this.lm.labels[bi], conf = p[bi];
    this.letterProbs = p;
    // shape run: the same letter shape seen frame after frame, whether the hand is still or moving (a snapped İ)
    const run = this.run;
    if (conf >= 0.45) {
      // (movement only counts once the shape is formed: the glide INTO a letter is not a snap)
      if (run && run.L === L) { run.last = t; run.n++; run.sum += conf; for (let i = 0; i < p.length; i++) run.ps[i] += p[i]; if (t - run.t0 > 0.12) run.maxSp = Math.max(run.maxSp, this.speed); }
      else if (!(run && t - run.last < 0.12)) this.run = { L, t0: t, last: t, n: 1, sum: conf, ps: Float32Array.from(p), maxSp: 0, done: false };   // one odd frame does not break a run
    } else if (run && t - run.last >= 0.12) this.run = null;
    const steady = this.speed < o.letterMaxSpeed;
    // releasing: the hand clearly moved, or another/no letter showed for a few frames => the same letter may be
    // signed again (double letters like KK). One noisy frame is not a release.
    // (a flicker to a look-alike letter is not a release; the hand bouncing or no readable letter for ~0.25 s is)
    const away = conf < 0.35 || this.speed > o.letterMaxSpeed;
    this.awayFrames = away ? (this.awayFrames || 0) + 1 : 0;
    if (this.speed > o.letterMaxSpeed * 1.5 || this.awayFrames >= awayN) this.released = true;
    // the hold clock starts once the hand shape is readable and the hand is slowing down; committing needs it still
    const settling = this.speed < o.letterMaxSpeed * 2;
    if (conf >= o.letterConf && settling) {
      // a different letter must win a few frames in a row before it replaces the one being held: a one-frame flicker to a
      // look-alike (Ç->G, O->I) would otherwise restart the hold clock and the letter would never be committed
      if (this.cand && this.cand !== L) {
        if (this.other !== L) { this.other = L; this.otherSince = t; this.otherN = 0; }
        if (++this.otherN < (o.letterSwitchFrames > 1 ? switchN : 1)) return { letter: this.cand, conf, steady, hold: Math.min(1, (t - this.candSince) / o.letterHold) };
      }
      if (!this.cand || this.cand !== L) { const since = this.cand && this.other === L ? this.otherSince : t; this.cand = L; this.candSince = since; this.holdSum = Float32Array.from(p); this.holdN = 1; this.other = null; }
      else {
        this.other = null;
        for (let i = 0; i < p.length; i++) this.holdSum[i] += p[i];
        this.holdN++;
        // the first letter of a word needs a longer hold (word signs pass through letter-like shapes);
        // once someone is spelling, following letters come at the signer's own pace
        // (letters-only mode has no word signs to confuse, so the first letter needs no longer hold there)
        const need = this.spelling || (o.mode === 'letters' && o.timeSmooth) ? o.letterHold : Math.max(o.letterHold, o.firstLetterHold);
        // a frame stands for its whole interval: on a 15 fps camera 6 frames are 0.4 s of holding, not 0.33 s
        const inRun = o.dynLetters && DYN_BASE.has(L) && this.run?.L === L && this.run.done;   // already said during this shape run
        if (steady && t - this.candSince + extra >= need && (this.released || L !== this.lastCommitted) && !inRun) {
          const avg = Array.from(this.holdSum, v => v / this.holdN);
          const alts = Array.from(avg.keys()).sort((a, b) => avg[b] - avg[a]).slice(0, 3).map(i => [this.lm.labels[i], +avg[i].toFixed(4)]);
          this.commitLetter(L, conf, t, alts);
          if (this.run?.L === L) this.run.done = true;
        }
      }
    } else if (!settling) { this.cand = null; }
    // moving letter: the base shape held for dynHold while the hand snaps/shakes (too fast for the steady rule)
    const sr = this.run;
    if (o.dynLetters && o.mode !== 'words' && sr && !sr.done && DYN_BASE.has(sr.L) && sr.L === L && sr.maxSp >= o.letterMaxSpeed
        && t - sr.t0 + extra >= o.dynHold && sr.sum / sr.n >= 0.6 && (this.spelling || o.mode === 'letters' || t - sr.t0 >= o.firstLetterHold)) {
      const avg = Array.from(sr.ps, v => v / sr.n);
      const alts = Array.from(avg.keys()).sort((a, b) => avg[b] - avg[a]).slice(0, 3).map(i => [this.lm.labels[i], +avg[i].toFixed(4)]);
      sr.done = true; this.commitLetter(L, sr.sum / sr.n, t, alts); this.lastDyn = t;
    }
    return { letter: L, conf, steady, hold: this.cand === L ? Math.min(1, (t - this.candSince) / o.letterHold) : 0 };
  }

  commitLetter(L, conf, t, alts = null) {
    this.lastCommitted = L; this.released = false; this.lastLetterAt = t; this.spelling = true; this.pendingSentence = true;
    this.candSince = t + 0.25; // require a short re-hold for the same letter
    this.spellCount++;
    if (this.seg) this.seg.letters++;
    this.emit('letter', { letter: L, conf, t, alts });
  }

  endSpelling(t) {
    // a single letter right next to a word sign is that sign's handshape, not fingerspelling
    if (this.o.mode === 'auto' && this.spellCount === 1 && Math.abs(this.lastLetterAt - this.lastWordAt) < 2.5) this.emit('retractLetter', {});
    this.spelling = false; this.spellCount = 0;
    this.emit('spellEnd', { t });
  }

  segments(fr, t) {
    // slow devices: a pause must last a few frames, not one, before it ends a sign
    const gm = this.o.segGapFrames ?? 2.5, o = (this.dt || 0) * gm > this.o.segGap ? { ...this.o, segGap: this.dt * gm } : this.o;
    if (fr.active) {
      if (!this.seg) this.seg = { t0: t, lastActive: t, letters: 0, pauseStart: null, moved: false };
      this.seg.lastActive = t;
      if (fr.speed > o.pauseSpeed * 1.5) this.seg.moved = true;
      // pause inside continuous signing => cut here
      if (fr.speed < o.pauseSpeed) { this.seg.pauseStart ??= t; } else this.seg.pauseStart = null;
      const dur = t - this.seg.t0;
      if (o.split && o.stream && this.wm && !o.teach && dur > o.streamAt && t - (this.seg.lastTry ?? -1e9) >= o.streamEvery
          && !(o.mode === 'auto' && this.seg.letters >= 3)) this.streamCommit(t);
      if ((this.seg.pauseStart !== null && t - this.seg.pauseStart >= o.segGap && this.seg.moved && dur >= o.minSeg + o.segGap) || dur > (o.split ? o.splitMaxSeg : o.maxSeg)) {
        this.closeSegment(t, true);
      }
    } else if (this.seg && t - this.seg.lastActive >= o.segGap) {
      this.closeSegment(t, false);
    }
  }

  /** continuous signing without a pause: say the signs already finished now (not when the hands finally stop).
   *  The motion so far is split; every piece but the last (still being signed) is committed. */
  streamCommit(t) {
    const sg = this.seg; sg.lastTry = t;
    // the motion so far is surely ONE sign (a long single sign): do not cut it, wait for its end
    if (t - sg.t0 <= this.o.maxSeg) { const whole = this.classify(sg.t0 - 0.1, t + 0.1, true); if (whole && whole.conf >= this.o.streamKeep) return; }
    const pieces = this.split(sg.t0, t);
    if (pieces.length < 2) return;
    const done = pieces.slice(0, -1).filter(pc => t - pc.t1 >= this.o.streamLag);
    if (!done.length) return;
    this.dropSegLetters(sg.letters); sg.letters = 0;
    for (const pc of done) {
      this.emit('wordCandidate', { ...pc.res, t0: pc.t0, t1: pc.t1, letters: 0, split: true, stream: true });
      if (this.accept(pc.res) && pc.res.conf >= this.o.splitConf && pc.res.label.length > 1) this.emitWord(pc.res, { t0: pc.t0, letters: 0 }, t);
    }
    const last = done.at(-1);
    sg.t0 = last.t1;
    this.prevSeg = null;   // the open remainder must not be merged back into a word already said
  }

  closeSegment(t, continuing) {
    const s = this.seg; this.seg = null;
    const t1 = continuing ? t : s.lastActive;
    const dur = t1 - s.t0;
    if (continuing) this.seg = { t0: t, lastActive: t, letters: 0, pauseStart: null, moved: false };
    if (!this.wm) return;
    if (this.o.debug) this.emit('dbg', { dur: +dur.toFixed(2), letters: s.letters, moved: s.moved, spelling: this.spelling, spellCount: this.spellCount, mode: this.o.mode, teach: !!this.o.teach });
    const prev = this.prevSeg;
    const adjacent = prev && s.t0 - prev.t1 < 0.25 && t1 - prev.t0 < this.o.maxSeg + 0.8;
    if (dur < this.o.minSeg && !adjacent) return;
    // teaching one of the user's own signs: every sign made is a sample, nothing is said
    if (this.o.teach) {
      const e = dur >= this.o.minSeg ? this.embed(s.t0 - 0.1, t1 + 0.1) : null;
      if (e) { const r = this.classify(s.t0 - 0.1, t1 + 0.1); this.emit('teachSample', { label: r?.label, conf: r?.conf, e: Array.from(e), t0: s.t0, t1 }); }
      return;
    }
    // real fingerspelling (3+ letters) owns the motion; 1-2 "letters" inside a sign are usually its handshape
    if (this.o.mode === 'auto' && (s.letters >= 3 || (this.spelling && this.spellCount >= 3 && !s.moved))) return;
    const whole = this.o.split && dur > this.o.splitAbove ? this.classify(s.t0 - 0.1, t1 + 0.1) : null;
    if (whole && !(whole.conf >= this.o.splitKeep && dur <= this.o.maxSeg)) {
      const pieces = this.split(s.t0, t1);
      if (pieces.length > 1) {
        // a long run of signs: its 1-2 held "letters" are handshapes of those signs, whichever piece is named
        this.dropSegLetters(s.letters);
        for (const pc of pieces) {
          this.emit('wordCandidate', { ...pc.res, t0: pc.t0, t1: pc.t1, letters: 0, split: true });
          if (this.accept(pc.res) && pc.res.conf >= this.o.splitConf && pc.res.label.length > 1) this.emitWord(pc.res, { t0: pc.t0, letters: 0 }, t);
        }
        const last = pieces.at(-1);
        this.prevSeg = { t0: last.t0, t1: last.t1, label: last.res.label, conf: last.res.conf, emitted: this.accept(last.res), letters: 0 };
        return;
      }
    }
    const res = dur >= this.o.minSeg ? this.classify(s.t0 - 0.1, t1 + 0.1) : null;
    // a sign cut in pieces by a short hold inside it: if both pieces together explain the motion better, they are one sign
    if (adjacent) {
      const u = this.classify(prev.t0 - 0.1, t1 + 0.1);
      const sameish = res && (u?.label === prev.label || u?.label === res.label) && u.conf >= Math.min(prev.conf, res.conf);
      if (u && (u.conf >= Math.max(prev.conf, res?.conf ?? 0) - 0.02 || sameish)) {
        const merged = { t0: prev.t0, t1, label: u.label, conf: u.conf, emitted: prev.emitted, letters: prev.letters + s.letters };
        this.prevSeg = merged;
        this.emit('wordCandidate', { ...u, t0: prev.t0, t1, letters: merged.letters, merged: true });
        if (!this.accept(u)) return;
        if (prev.emitted) { if (prev.label !== u.label) this.emit('replaceWord', { word: u.label, conf: u.conf, top: u.top, t }); }
        else this.emitWord(u, { t0: prev.t0, letters: s.letters }, t);
        return;
      }
    }
    if (!res) return;
    this.emit('wordCandidate', { ...res, t0: s.t0, t1, letters: s.letters });
    this.prevSeg = { t0: s.t0, t1, label: res.label, conf: res.conf, emitted: false, letters: s.letters };
    if (!this.accept(res)) {
      // a long moving sign we could not name: a held letter inside it was its handshape, not spelling
      if (this.o.dropUnnamed && this.o.mode === 'auto' && s.moved && dur >= this.o.dropUnnamed) this.dropSegLetters(s.letters);
      return;
    }
    if (res.label.length === 1) { // dynamic letters (ASL J / Z)
      if (this.o.mode !== 'words') this.commitLetter(res.label.toUpperCase(), res.conf, t);
      return;
    }
    if (s.letters > 0 && res.conf < 0.5) return;   // unsure word vs. a held letter: keep the letter
    this.emitWord(res, s, t);
  }

  dropSegLetters(n) {
    if (!n || this.o.mode !== 'auto') return;
    this.emit('dropLetters', { n });
    this.spellCount = Math.max(0, this.spellCount - n);
    if (!this.spellCount) this.spelling = false;
  }

  accept(r) { return r.label !== '_none' && r.conf >= this.o.wordConf && r.conf - (r.top[1]?.[1] ?? 0) >= this.o.wordMargin; }

  emitWord(res, s, t) {
    // the same word again right after itself (one sign cut at a short hold) is the same sign: say it once
    if (this.o.split && this.lastWord?.label === res.label && s.t0 - (this.lastWordEnd ?? -1e9) < 0.5) { this.lastWordEnd = t; return; }
    this.lastWordEnd = t;
    // letters that were really this sign's handshape
    let n = s.letters || 0;
    if (!n && this.spelling && this.spellCount === 1 && this.lastLetterAt >= s.t0 - 0.5) n = 1;
    if (n) {
      this.emit('dropLetters', { n });
      this.spellCount = Math.max(0, this.spellCount - n);
      if (!this.spellCount) this.spelling = false;
    }
    this.pendingSentence = true;
    if (this.spelling) this.endSpelling(t);
    this.lastWord = { label: res.label, t }; this.lastWordAt = t;
    if (this.prevSeg) this.prevSeg.emitted = true;
    // the sign's fingerprint goes with the word: if the user corrects it, the app learns their way of signing it
    this.emit('word', { word: res.label, conf: res.conf, top: res.top, t, e: res.e ? Array.from(normalizeE(res.e), v => Math.round(v * 1e4) / 1e4) : null });
  }

  /** best split of [t0, t1] into signs: cuts at slow points, scored by the word model (sum of log-prob + bonus per sign) */
  split(t0, t1) {
    const o = this.o, fr = this.frames.filter(f => f.t >= t0 && f.t <= t1);
    let cuts = [];
    for (let i = 1; i < fr.length - 1; i++) {
      const f = fr[i];
      if (f.speed <= fr[i - 1].speed && f.speed <= fr[i + 1].speed && f.t - t0 >= o.splitMin && t1 - f.t >= o.splitMin) cuts.push(f);
    }
    // keep the slowest points, at least 0.2 s apart, at most splitCuts (each extra point costs model runs)
    cuts.sort((a, b) => a.speed - b.speed);
    const kept = []; for (const c of cuts) { if (kept.every(k => Math.abs(k.t - c.t) >= 0.2)) kept.push(c); if (kept.length >= o.splitCuts) break; }
    const pts = [t0, ...kept.map(c => c.t).sort((a, b) => a - b), t1], n = pts.length, memo = new Map();
    const score = (i, j) => {
      const k = i * 100 + j; if (memo.has(k)) return memo.get(k);
      const d = pts[j] - pts[i];
      // searching: one quick model run per piece (no mirror, no extra models); the chosen pieces are read in full below
      const r = (d < o.splitMin || (d > o.splitMax && !(i === 0 && j === n - 1))) ? null : this.classify(pts[i] - 0.05, pts[j] + 0.05, o.splitFast);
      const v = r ? { r, s: Math.log(Math.max(r.conf, 1e-4)) + o.splitBonus } : null; memo.set(k, v); return v;
    };
    const best = new Array(n).fill(-Infinity), back = new Array(n).fill(-1); best[0] = 0;
    for (let j = 1; j < n; j++) for (let i = 0; i < j; i++) {
      if (best[i] === -Infinity) continue; const sc = score(i, j); if (!sc) continue;
      if (best[i] + sc.s > best[j]) { best[j] = best[i] + sc.s; back[j] = i; }
    }
    if (best[n - 1] === -Infinity) return [];
    const out = []; for (let j = n - 1; j > 0; j = back[j]) { const i = back[j]; out.unshift({ t0: pts[i], t1: pts[j], res: score(i, j).r }); }
    if (o.splitFast) for (const pc of out) pc.res = this.classify(pc.t0 - 0.05, pc.t1 + 0.05) || pc.res;
    // one sign cut in two reads as the same word twice: join neighbours with the same label
    const merged = [];
    for (const pc of out) {
      const prev = merged.at(-1);
      if (prev && prev.res.label === pc.res.label) { prev.t1 = pc.t1; if (pc.res.conf > prev.res.conf) prev.res = pc.res; }
      else merged.push({ ...pc });
    }
    return merged;
  }

  classify(t0, t1, quick = false) {
    let fr = this.frames.filter(f => f.t >= t0 && f.t <= t1);
    if (fr.length < 3) return null;
    if (this.o.fillGaps > 0) fr = fillHandGaps(fr, this.o.fillGaps);
    // interpolate only when frames are sparse (below ~20 fps); at 30 fps the input stays exactly as in training
    const x = buildWindow(fr, fr[0].t, fr[fr.length - 1].t, this.T, this.o.interp && (this.dt || 0) > 0.05);
    // every model sees the sign as made and mirrored (left-handed signers); probabilities are averaged
    if (quick) { const q = this.wm.predict(x, this.T); let b = 0; for (let i = 1; i < q.length; i++) if (q[i] > q[b]) b = i; return { label: this.wm.labels[b], conf: q[b], top: [[this.wm.labels[b], q[b]]] }; }
    const xm = mirrorWindow(x, this.T), models = [this.wm, ...(this.wmExtra || [])];
    const C = this.wm.labels.length, p = new Float32Array(C), mine = this.personal?.length ? this.personal : null;
    let emb = null;
    for (const m of models) for (const xx of [x, xm]) {
      let q;
      if (m === this.wm) {
        const r = m.run(xx, this.T); q = softmax(r.z);
        if (!emb) emb = new Float32Array(r.e.length);
        for (let i = 0; i < emb.length; i++) emb[i] += r.e[i];
      } else q = m.predict(xx, this.T);
      for (let i = 0; i < C; i++) p[i] += q[i] / (2 * models.length);
    }
    if (!mine) {
      const idx = Array.from(p.keys()).sort((a, b) => p[b] - p[a]);
      return { label: this.wm.labels[idx[0]], conf: p[idx[0]], top: idx.slice(0, 5).map(i => [this.wm.labels[i], p[i]]), e: emb };
    }
    // the user's own signs: the nearest saved example of each word pulls that word up (or adds a word the model never learned)
    const sc = new Map(); this.wm.labels.forEach((l, i) => sc.set(l, Math.log(p[i] + 1e-6)));
    const sim = personalSims(emb, mine), o = this.o;
    for (const [l, v] of sim) if (v >= o.personalTau) sc.set(l, (sc.get(l) ?? Math.log(1 / C)) + o.personalBeta * 10 * (v - o.personalTau));
    let mx = -Infinity; for (const v of sc.values()) mx = Math.max(mx, v);
    let tot = 0; for (const v of sc.values()) tot += Math.exp(v - mx);
    const top = [...sc].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([l, v]) => [l, Math.exp(v - mx) / tot]);
    let best = ['', -1]; for (const [l, v] of sim) if (v > best[1]) best = [l, v];
    return { label: top[0][0], conf: top[0][1], top, mine: sim.get(top[0][0]) ?? 0, mineBest: best, e: emb };
  }

  /** fingerprint of a recorded stretch of signing (to save as one of the user's own signs) */
  embed(t0, t1) {
    let fr = this.frames.filter(f => f.t >= t0 && f.t <= t1);
    if (fr.length < 3 || !this.wm) return null;
    if (this.o.fillGaps > 0) fr = fillHandGaps(fr, this.o.fillGaps);
    const x = buildWindow(fr, fr[0].t, fr[fr.length - 1].t, this.T, this.o.interp && (this.dt || 0) > 0.05);
    const a = this.wm.run(x, this.T).e, b = this.wm.run(mirrorWindow(x, this.T), this.T).e;
    return normalize(a.map((v, i) => v + b[i]));
  }
}
