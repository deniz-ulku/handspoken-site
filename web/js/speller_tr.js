// Turkish fingerspelling auto-correct.
// The TİD letter model sees 22 static letters (A B C Ç D E F G H I K L M N O P R S T U V Z).
// Ğ İ J Ö Ş Ü Y involve movement or dots and can't be read reliably, so every word is indexed by a
// "signable key": diacritics folded (Ç→C, Ğ→G, İ→I, Ö→O, Ş→S, Ü→U) and Y/J removed. A spelled
// sequence is folded the same way and looked up, which restores the real Turkish word:
// COCUK → çocuk, SEKER → şeker, AE (A-[Y]-Ş-E) → ayşe if registered as a name.
import { TR_UPPER, TR_LOWER } from './tr.js';

const FOLD = { 'Ç': 'C', 'Ğ': 'G', 'İ': 'I', 'Ö': 'O', 'Ş': 'S', 'Ü': 'U', 'Â': 'A', 'Î': 'I', 'Û': 'U' };
export function signKey(w) {
  let k = '';
  for (const ch of TR_UPPER(w.trim())) {
    if (ch === 'Y' || ch === 'J') continue;
    const c = FOLD[ch] || ch;
    if (c >= 'A' && c <= 'Z') k += c;
  }
  return k;
}
const ALPHA = 'ABCDEFGHIKLMNOPRSTUVZ';
export const titleTR = s => s ? TR_UPPER(s.charAt(0)) + TR_LOWER(s.slice(1)) : s;

export class TrSpeller {
  constructor(words = [], names = [], proper = []) {
    this.byKey = new Map();          // key -> {w, r}
    this.proper = new Map();         // key -> "İstanbul" (cities, common first/last names)
    for (const p of proper) { const t = p.trim(); const k = signKey(t); if (k && !this.proper.has(k)) this.proper.set(k, t); }
    words.forEach((w, r) => {
      w = TR_LOWER(w.trim()); if (!w) return;
      const k = signKey(w);
      if (k && !this.byKey.has(k)) this.byKey.set(k, { w, r });
    });
    this.setNames(names);
    this.enabled = true;
    this.prefixes = null;            // built on first use (decode with letter alternatives)
  }
  buildPrefixes() {
    const P = new Set();
    const add = k => { for (let i = 1; i <= k.length; i++) P.add(k.slice(0, i)); };
    for (const [k, h] of this.byKey) if (h.r < 20000) add(k);
    for (const k of this.proper.keys()) add(k);
    for (const k of this.names.keys()) add(k);
    this.prefixes = P;
  }
  /** log prior of a known key: registered names > common words > cities/names list > rare words */
  prior(k) {
    if (this.names.has(k)) return 0;
    const h = this.byKey.get(k), pr = this.proper.has(k);
    let best = -Infinity;
    if (h && h.r < 20000 && (k.length >= 3 || h.r < 400)) best = -0.35 * Math.log(h.r + 50);
    if (pr) best = Math.max(best, -0.35 * Math.log(2000));
    return best;
  }
  /** alts: per letter [[letter, prob], ...] (top 3, averaged over the hold).
   *  Finds the known word whose letters are jointly most likely, if it is not much less likely than the
   *  letters as read. Returns the folded key or null. */
  decode(alts) {
    if (!this.prefixes) this.buildPrefixes();
    let beam = [{ k: '', lp: 0 }];
    for (const a of alts) {
      const next = [];
      for (const b of beam) for (const [L, p] of a) {
        if (p < 0.02) continue;
        const k = b.k + signKey(L);
        if (this.prefixes.has(k)) next.push({ k, lp: b.lp + Math.log(p) });
      }
      next.sort((x, y) => y.lp - x.lp);
      beam = next.slice(0, 60);
      if (!beam.length) return null;
    }
    const top1 = alts.reduce((s, a) => s + Math.log(Math.max(a[0][1], 1e-4)), 0);
    let best = null;
    for (const b of beam) {
      const pr = this.prior(b.k);
      if (pr === -Infinity) continue;
      const sc = b.lp + pr;
      if (b.lp - top1 > -4.5 && (!best || sc > best.sc)) best = { k: b.k, sc };
    }
    return best?.k ?? null;
  }
  static async load(url, names = [], properUrl = null) {
    const get = async u => { try { return (await (await fetch(u)).text()).split(/\r?\n/); } catch { return []; } };
    const [words, proper] = await Promise.all([get(url), properUrl ? get(properUrl) : []]);
    return new TrSpeller(words, names, proper);
  }
  setNames(names) {
    this.names = new Map();
    for (const n of names.filter(Boolean)) for (const part of n.trim().split(/\s+/)) { const k = signKey(part); if (k) this.names.set(k, titleTR(part)); }
  }
  /** raw: letters as recognised (e.g. "COCUK", "ÇOCUK") -> display text */
  fix(raw, alts = null) {
    if (alts && this.enabled && alts.length === raw.length && alts.length >= 2) {
      const k2 = this.decode(alts);
      if (k2 && k2 !== signKey(raw)) return this.fix(k2);
    }
    const k = signKey(raw);
    if (!k) return raw;
    const asIs = guessCase(raw);
    if (!this.enabled) return asIs;
    if (this.names.has(k)) return this.names.get(k);
    const hit = this.byKey.get(k), prop = this.proper.get(k);
    if (hit && (k.length >= 3 || (k.length === 2 && hit.r < 400))) {
      // a city/name that is rare as an ordinary word -> proper form (ankara -> Ankara, but deniz stays "deniz")
      if (prop && TR_LOWER(prop) === hit.w && hit.r > 3000) return prop;
      return hit.w;
    }
    if (prop && k.length >= 2) return prop;
    if (k.length < 3) return asIs;
    for (const [nk, n] of this.names) if (nk.length >= 3 && ed1(k, nk)) return n;
    if (k.length < 4) return asIs;
    let best = null;
    for (const c of candidates(k)) { const h = this.byKey.get(c); if (h && (!best || h.r < best.r)) best = h; }
    if (best && best.r < 12000) return best.w;
    for (const c of candidates(k)) { const p = this.proper.get(c); if (p) return p; }
    return asIs;
  }
}

/** unknown word: Title Case, and the letter I read as İ or ı by vowel harmony (ZEINEP -> Zeinep, KIRAN -> Kıran) */
function guessCase(raw) {
  const U = TR_UPPER(raw);
  const front = /[EÖÜİ]/.test(U), back = /[AOU]/.test(U);
  const dotted = front || !back;
  let s = '';
  for (const ch of U) s += ch === 'I' ? (dotted ? 'İ' : 'I') : ch;
  return titleTR(s);
}

function* candidates(w) {
  for (let i = 0; i <= w.length; i++) {
    if (i < w.length) yield w.slice(0, i) + w.slice(i + 1);
    for (const c of ALPHA) {
      yield w.slice(0, i) + c + w.slice(i);
      if (i < w.length && c !== w[i]) yield w.slice(0, i) + c + w.slice(i + 1);
    }
    if (i < w.length - 1) yield w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2);
  }
}
function ed1(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  for (const c of candidates(a)) if (c === b) return true;
  return false;
}
