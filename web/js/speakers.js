// Speaker tracking for call captions:
//  * voice fingerprint (log-spectrum + pitch statistics) => "who is talking" clustering, fully offline
//  * automatic naming: "my name is Sam" / "I'm Sam" / "this is Sam" / "benim adım Sam" ... => that voice becomes "Sam"
//  * addressed names: "Sam, what about you?" => next unknown voice that answers is likely Sam (low-confidence guess)

const STOP = new Set(['fine', 'good', 'ok', 'okay', 'here', 'there', 'sorry', 'sure', 'not', 'so', 'just', 'back', 'done', 'ready', 'going', 'happy', 'tired', 'hungry', 'busy', 'from', 'a', 'an', 'the', 'very', 'really', 'also', 'still', 'in', 'on', 'at', 'with', 'glad', 'great', 'well', 'muted', 'sharing', 'thinking', 'trying', 'iyi', 'evet', 'burada', 'merhaba', 'selam', 'tamam', 'hayır', 'peki', 'şey', 'yani', 'hocam', 'abi', 'abla', 'arkadaşlar', 'geldim', 'buradayım', 'hazırım', 'iyiyim', 'yorgunum', 'bien', 'aqui', 'aquí', 'là', 'hier', 'da']);
const NAME = "([A-ZÀ-ÖØ-ÞĞİŞÇÜÖ][\\p{L}'\\-]{1,20})";
const INTRO = [
  new RegExp(`\\bmy name(?:'s| is)\\s+${NAME}`, 'iu'),
  new RegExp(`\\b(?:[Ii] am|[Ii]['’]m|[Ii]m)\\s+${NAME}\\b`, 'u'),          // case-sensitive: "I'm Sam" yes, "I'm fine" no
  new RegExp(`\\b(?:this is|it's|it is)\\s+${NAME}\\s+(?:here|speaking|talking)`, 'iu'),
  new RegExp(`\\b(?:[Tt]his is)\\s+${NAME}\\b`, 'u'),
  new RegExp(`\\bcall me\\s+${NAME}`, 'iu'),
  new RegExp(`^${NAME}\\s+here\\b`, 'u'),
  new RegExp(`\\b(?:benim )?ad[ıi]m\\s+${NAME}`, 'iu'),             // Turkish
  new RegExp(`(?:^|\\s)(?:[Bb]enim )?[iİ]smim\\s+${NAME}`, 'iu'),
  new RegExp(`\\b[Bb]en\\s+${NAME}(?:'?(?:y[ıi]m|yum|im|ım|um|üm))?\\b`, 'u'),
  new RegExp(`\\bme llamo\\s+${NAME}`, 'iu'), new RegExp(`\\bmi nombre es\\s+${NAME}`, 'iu'), new RegExp(`\\bsoy\\s+${NAME}\\b`, 'u'),
  new RegExp(`\\bje m'appelle\\s+${NAME}`, 'iu'), new RegExp(`\\bc'est\\s+${NAME}\\b`, 'u'),
  new RegExp(`\\bich hei(?:ß|ss)e\\s+${NAME}`, 'iu'), new RegExp(`\\bmein name ist\\s+${NAME}`, 'iu'), new RegExp(`\\bich bin\\s+${NAME}\\b`, 'u'),
  new RegExp(`\\bmeu nome é\\s+${NAME}`, 'iu'), new RegExp(`\\bmi chiamo\\s+${NAME}`, 'iu'), new RegExp(`\\bменя зовут\\s+${NAME}`, 'iu'),
];
const ADDRESS = [
  new RegExp(`^${NAME},\\s+\\S`, 'u'),                                        // "Sam, what about you?"
  new RegExp(`\\b(?:what about you|how about you|your turn|go ahead|over to you|what do you think)[,\\s]+${NAME}\\s*[?.!]?$`, 'iu'),
  new RegExp(`,\\s*${NAME}\\s*\\?$`, 'u'),                                     // "...right, Sam?"
  new RegExp(`\\b(?:sıra sende|söz sende|sen ne dersin|sen ne düşünüyorsun|peki sen|ya sen)[,\\s]+${NAME}\\s*[?.!]?$`, 'iu'),  // Turkish
];

export function extractIntroName(text) {
  const t = text.trim();
  for (const re of INTRO) {
    const m = t.match(re);
    const n = m && m[1].split(/['’]/)[0];
    if (n && n.length > 1 && !STOP.has(n.toLocaleLowerCase('tr-TR'))) return cap(n);
  }
  return null;
}
export function extractAddressedName(text, known = []) {
  const t = text.trim();
  for (const re of ADDRESS) {
    const m = t.match(re);
    if (m && !STOP.has(m[1].toLowerCase()) && !/^(yes|no|well|so|okay|ok|and|but|hey|hi|hello|oh|um|uh|right|now|thanks|please)$/i.test(m[1])) return cap(m[1]);
  }
  const low = t.toLowerCase();
  for (const n of known) if (new RegExp(`(^|[\\s,])${n.toLowerCase()}[,?!.]`).test(low)) return n;
  return null;
}
const cap = s => s.charAt(0).toLocaleUpperCase('tr-TR') + s.slice(1).toLocaleLowerCase('tr-TR');

function cos(a, b) { let d = 0, na = 0, nb = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return d / Math.sqrt(na * nb + 1e-12); }

export class SpeakerTracker {
  constructor({ threshold = 0.86, knownNames = [] } = {}) {
    this.speakers = []; this.threshold = threshold; this.knownNames = knownNames; this.pendingAddress = null; this.lastId = null;
  }
  /** emb: Float32Array voice fingerprint (or null if unknown). text: final transcript. Returns speaker object. */
  assign(emb, text) {
    let sp = null;
    if (emb) {
      let best = -1, bs = null;
      for (const s of this.speakers) { const c = cos(emb, s.emb); if (c > best) { best = c; bs = s; } }
      if (bs && best >= this.threshold) {
        sp = bs; for (let i = 0; i < emb.length; i++) sp.emb[i] = 0.85 * sp.emb[i] + 0.15 * emb[i];
      }
    } else if (this.lastId !== null) sp = this.speakers.find(s => s.id === this.lastId);
    if (!sp) {
      sp = { id: this.speakers.length, name: `Konuşmacı ${this.speakers.length + 1}`, named: false, guessed: false, emb: emb ? Float32Array.from(emb) : new Float32Array(1) };
      this.speakers.push(sp);
    }
    // naming
    const intro = extractIntroName(text);
    if (intro) { this.rename(sp, intro, false); }
    else if (!sp.named && this.pendingAddress && sp.id !== this.pendingAddress.by) {
      this.rename(sp, this.pendingAddress.name, true);
    }
    const addr = extractAddressedName(text, this.speakers.filter(s => s.named).map(s => s.name).concat(this.knownNames));
    this.pendingAddress = addr && addr !== sp.name ? { name: addr, by: sp.id } : null;
    this.lastId = sp.id;
    return sp;
  }
  rename(sp, name, guessed) {
    if (sp.named && !sp.guessed && guessed) return;
    const other = this.speakers.find(s => s !== sp && s.name === name && s.guessed);
    if (other) { other.name = `Konuşmacı ${other.id + 1}`; other.named = false; }
    sp.name = name; sp.named = true; sp.guessed = guessed;
  }
}

/** Streaming voice fingerprint from an AnalyserNode: 24 log-band energies + pitch stats, voiced frames only. */
export class VoicePrint {
  constructor(analyser) {
    this.an = analyser; this.buf = new Float32Array(analyser.fftSize); this.spec = new Float32Array(analyser.frequencyBinCount);
    this.reset();
  }
  reset() { this.sum = new Float32Array(26); this.n = 0; }
  tick() {
    const an = this.an, sr = an.context.sampleRate;
    an.getFloatTimeDomainData(this.buf);
    let rms = 0; for (const v of this.buf) rms += v * v; rms = Math.sqrt(rms / this.buf.length);
    if (rms < 0.01) return;
    an.getFloatFrequencyData(this.spec);
    const nb = this.spec.length, f = new Float32Array(26);
    // 24 mel-ish bands 80..7600 Hz
    const mel = h => 2595 * Math.log10(1 + h / 700), imel = m => 700 * (10 ** (m / 2595) - 1);
    const lo = mel(80), hi = mel(7600);
    let tot = 0;
    for (let b = 0; b < 24; b++) {
      const f0 = imel(lo + (hi - lo) * b / 24), f1 = imel(lo + (hi - lo) * (b + 1) / 24);
      const i0 = Math.floor(f0 / (sr / 2) * nb), i1 = Math.max(i0 + 1, Math.floor(f1 / (sr / 2) * nb));
      let e = 0; for (let i = i0; i < i1 && i < nb; i++) e += 10 ** (this.spec[i] / 10);
      f[b] = Math.log(e / (i1 - i0) + 1e-10); tot += f[b];
    }
    for (let b = 0; b < 24; b++) f[b] -= tot / 24; // loudness independent
    // pitch via autocorrelation 70..400 Hz
    let bestLag = 0, best = 0;
    for (let lag = Math.floor(sr / 400); lag < Math.floor(sr / 70); lag++) {
      let c = 0; for (let i = 0; i + lag < this.buf.length; i += 2) c += this.buf[i] * this.buf[i + lag];
      if (c > best) { best = c; bestLag = lag; }
    }
    const pitch = bestLag ? sr / bestLag : 0;
    f[24] = pitch ? Math.log(pitch) * 3 : 0; f[25] = pitch ? 1 : 0;
    for (let i = 0; i < 26; i++) this.sum[i] += f[i];
    this.n++;
  }
  /** fingerprint since last reset, or null if too little voiced audio */
  take() {
    if (this.n < 5) { this.reset(); return null; }
    const e = this.sum.map(v => v / this.n); this.reset(); return e;
  }
}
