// Turns a stream of recognised signs (words + fingerspelled letters) into natural sentences.
import { wordText, phraseText, WH, VOCAB } from './i18n.js';
import { composeTR, tokenText as trText, TR_UPPER } from './tr.js';

const ME = ['me', 'i', 'my'];
const YOU = ['you', 'your'];
const ADJ = { hungry: 'ihungry', thirsty: 'ithirsty', tired: 'itired', sick: 'isick', happy: 'ihappy', sad: 'isad', busy: 'ibusy', fine: 'imfine', deaf: 'imdeaf' };

// Pattern elements: string (gloss), array (any of), 'X' (spelled word or a vocabulary noun), '?gloss' optional
const RULES = [
  { p: [ME, 'name', 'X'], id: 'myname' },
  { p: ['name', ME, 'X'], id: 'myname' },
  { p: [YOU, 'name', 'what'], id: 'whatname' },
  { p: ['what', YOU, 'name'], id: 'whatname' },
  { p: ['name', YOU, 'what'], id: 'whatname' },
  { p: ['what', 'name'], id: 'whatname' },
  { p: ['how', 'you'], id: 'howareyou' },
  { p: ['you', 'how'], id: 'howareyou' },
  { p: ['nice', 'meet', '?you'], id: 'nicemeet' },
  { p: ['meet', 'nice'], id: 'nicemeet' },
  { p: [ME, 'love', 'you'], id: 'iloveyou' },
  { p: ['love', 'you'], id: 'iloveyou' },
  { p: ['see', 'you', 'later'], id: 'seeyoulater' },
  { p: ['later', 'see', 'you'], id: 'seeyoulater' },
  { p: [ME, 'need', 'help'], id: 'ineedhelp' },
  { p: ['help', 'me'], id: 'ineedhelp' },
  { p: ['need', 'help'], id: 'ineedhelp' },
  { p: ['where', 'bathroom'], id: 'wherebathroom' },
  { p: ['bathroom', 'where'], id: 'wherebathroom' },
  { p: ['you', 'deaf'], id: 'areyoudeaf' },
  { p: ['?me', 'not', 'understand'], id: 'idontunderstand' },
  { p: ['understand', 'not'], id: 'idontunderstand' },
  { p: ['please', 'again'], id: 'pleaserepeat' },
  { p: ['again', 'please'], id: 'pleaserepeat' },
  { p: ['thankyou', 'many'], id: 'thankyouverymuch' },
  { p: ['good', 'morning'], id: 'goodmorning' },
  { p: ['good', 'night'], id: 'goodnight' },
  { p: [ME, 'want', 'X'], id: 'iwant' },
  { p: [ME, 'need', 'X'], id: 'ineed' },
  { p: [ME, 'like', 'X'], id: 'ilike' },
  { p: ['where', 'X'], id: 'wherex' },
  { p: ['X', 'where'], id: 'wherex' },
  ...Object.entries(ADJ).map(([a, id]) => ({ p: [ME, a], id })),
];

const NOUNISH = new Set(['water', 'home', 'school', 'work', 'friend', 'family', 'mother', 'father', 'sister', 'brother', 'baby', 'doctor', 'hospital', 'money', 'car', 'bus', 'book', 'phone', 'computer', 'movie', 'music', 'dog', 'cat', 'teacher', 'bathroom', 'class', 'help', 'more', 'time', 'sleep', 'eat', 'drink']);

function matchAt(toks, i, pat) {
  let j = i; let X = null;
  for (const el of pat) {
    const t = toks[j];
    if (typeof el === 'string' && el.startsWith('?')) { if (t && t.type === 'word' && t.gloss === el.slice(1)) j++; continue; }
    if (!t) return null;
    if (el === 'X') {
      if (t.type === 'spell' || (t.type === 'word' && NOUNISH.has(t.gloss))) { X = t; j++; continue; }
      return null;
    }
    if (t.type !== 'word') return null;
    if (Array.isArray(el) ? !el.includes(t.gloss) : t.gloss !== el) return null;
    j++;
  }
  return { end: j, X };
}

export function tokenText(t, lang) {
  return t.type === 'spell' ? t.text : wordText(t.gloss, lang);
}

/** tokens -> sentence string in lang */
export function compose(tokens, lang, opts = {}) {
  const noSpace = lang === 'ja' || lang === 'zh';
  const parts = []; let free = [];
  const flush = () => {
    if (!free.length) return;
    const q = free.some(t => t.type === 'word' && WH.has(t.gloss));
    let words = free.map(t => tokenText(t, lang));
    if (lang === 'en' && free[0].type === 'word' && free[0].gloss === 'me') words[0] = 'I';
    let s = words.join(noSpace ? '' : ' ');
    s = s.charAt(0).toUpperCase() + s.slice(1);
    s += noSpace ? (q ? '？' : '。') : (q ? '?' : '.');
    if (lang === 'fr' && q) s = s.replace(/\?$/, ' ?');
    parts.push(s); free = [];
  };
  let i = 0;
  while (i < tokens.length) {
    let hit = null;
    for (const r of RULES) { const m = matchAt(tokens, i, r.p); if (m && m.end > i) { hit = { r, m }; break; } }
    if (hit) {
      flush();
      const X = hit.m.X ? tokenText(hit.m.X, lang) : '';
      parts.push(phraseText(hit.r.id, lang, X));
      i = hit.m.end;
    } else { free.push(tokens[i]); i++; }
  }
  flush();
  return parts.join(noSpace ? '' : ' ');
}

export class Composer {
  constructor({ lang = 'en', speller = null } = {}) { this.lang = lang; this.speller = speller; this.clear(); }
  clear() { this.tokens = []; this.spell = ''; this.alts = []; }
  get empty() { return !this.tokens.length && !this.spell; }
  pushLetter(ch, alts = null) { this.spell += ch.toUpperCase(); this.alts.push(alts); }
  finishSpelling() {
    if (!this.spell) return null;
    let raw = this.spell; this.spell = '';
    const alts = this.alts.length === raw.length && this.alts.every(Boolean) ? this.alts : null; this.alts = [];
    const text = this.speller ? this.speller.fix(raw, alts) : raw;
    const tok = { type: 'spell', raw, text };
    this.tokens.push(tok);
    return tok;
  }
  pushWord(gloss) {
    this.finishSpelling();
    // ignore accidental immediate duplicates of the same sign
    this.tokens.push({ type: 'word', gloss });
  }
  /** remove the last n recognised letters (they were part of a word sign) */
  dropLetters(n) {
    while (n > 0 && this.spell) { this.spell = this.spell.slice(0, -1); this.alts.pop(); n--; }
    const last = this.tokens[this.tokens.length - 1];
    if (n > 0 && last?.type === 'spell' && last.raw.length <= n) this.tokens.pop();
  }
  replaceLastWord(gloss) {
    for (let i = this.tokens.length - 1; i >= 0; i--) if (this.tokens[i].type === 'word') { this.tokens[i] = { type: 'word', gloss }; return; }
  }
  backspace() {
    if (this.spell) { this.spell = this.spell.slice(0, -1); this.alts.pop(); return; }
    this.tokens.pop();
  }
  build(tokens = this.tokens) { return this.lang === 'tr' ? composeTR(tokens) : compose(tokens, this.lang); }
  glossOf(t) { return this.lang === 'tr' ? TR_UPPER(trText(t)) : (t.type === 'spell' ? t.text : t.gloss).toUpperCase(); }
  /** live preview: composed text + letters being spelled */
  preview() {
    return { text: this.build(), spelling: this.spell, glosses: this.tokens.map(t => this.glossOf(t)) };
  }
  finalize() {
    this.finishSpelling();
    if (!this.tokens.length) return null;
    const out = { text: this.build(), glosses: this.tokens.map(t => this.glossOf(t)), raw: this.tokens.map(t => t.type === 'word' ? t.gloss : '#' + t.text) };
    this.tokens = [];
    return out;
  }
}

export { VOCAB };
