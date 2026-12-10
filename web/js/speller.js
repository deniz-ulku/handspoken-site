// Fingerspelling auto-correct: fixes one-letter slips in common words, keeps names intact.
export class Speller {
  constructor(words = [], names = []) {
    this.rank = new Map();
    words.forEach((w, i) => { w = w.trim().toUpperCase(); if (w && !this.rank.has(w)) this.rank.set(w, i); });
    this.setNames(names);
    this.enabled = true;
  }
  setNames(names) { this.names = new Set(names.filter(Boolean).map(n => n.trim().toUpperCase())); }
  static async load(url, names = []) {
    try { const t = await (await fetch(url)).text(); return new Speller(t.split(/\r?\n/), names); }
    catch { return new Speller([], names); }
  }
  isWord(w) { return this.rank.has(w); }
  /** Returns the display text for a spelled sequence (Title Case for names). */
  fix(raw) {
    const w = raw.toUpperCase();
    const pretty = s => this.rank.has(s) && !this.names.has(s) ? s.toLowerCase() : s.charAt(0) + s.slice(1).toLowerCase();
    if (!this.enabled || w.length < 3 || this.names.has(w) || this.rank.has(w)) return pretty(w);
    // names the user registered win first (edit distance 1)
    for (const n of this.names) if (ed1(w, n)) return pretty(n);
    if (w.length < 4) return pretty(w);
    let best = null, br = Infinity;
    // missed double letters are the most common fingerspelling slip (HELO -> HELLO)
    for (let i = 0; i < w.length; i++) { const c = w.slice(0, i + 1) + w[i] + w.slice(i + 1); const r = this.rank.get(c); if (r !== undefined && r < br) { br = r; best = c; } }
    if (best && br < 8000) return pretty(best);
    for (const c of candidates(w)) { const r = this.rank.get(c); if (r !== undefined && r < br) { br = r; best = c; } }
    // only accept corrections to reasonably common words
    return pretty(best && br < 5000 ? best : w);
  }
}

const AZ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function* candidates(w) {
  for (let i = 0; i <= w.length; i++) {
    if (i < w.length) yield w.slice(0, i) + w.slice(i + 1); // deletion (extra letter signed)
    for (const c of AZ) {
      yield w.slice(0, i) + c + w.slice(i); // insertion (missed letter, e.g. double letters)
      if (i < w.length && c !== w[i]) yield w.slice(0, i) + c + w.slice(i + 1); // substitution (look-alike letters)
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
