// Same API as Recognizer (on / push / set), but the work runs in recognizer_worker.js.
// Falls back to running on the page if workers are unavailable.
import { Recognizer } from './recognizer.js';
import { Model } from './nn.js';

export function slimDet(det) {   // only what recognition needs (small, cheap to send every frame)
  return { hands: det.hands.map(h => ({ lm: h.lm, label: h.label, score: h.score })), pose: det.pose };
}

export class RecognizerClient {
  /** urls: { letters, words: [] } (absolute or relative to the page) */
  constructor(urls, opts) {
    this.listeners = {}; this.inFlight = 0; this.ms = 0; this.dropped = 0; this.local = null;
    const abs = u => new URL(u, location.href).href;
    const init = { type: 'init', letters: abs(urls.letters), words: urls.words.map(abs), opts };
    this.ready = new Promise((res, rej) => {
      let w;
      try {
        const wurl = new URL('./recognizer_worker.js', import.meta.url);
        try { w = new Worker(wurl, { type: 'module' }); }
        catch { w = new Worker(URL.createObjectURL(new Blob([`import '${wurl.href}';`], { type: 'text/javascript' })), { type: 'module' }); }
      } catch { return this.startLocal(urls, opts).then(res, rej); }
      this.worker = w;
      w.onmessage = ({ data }) => {
        if (data.type === 'ev') this.emit(data.ev, data.d);
        else if (data.type === 'done') { this.inFlight--; this.ms = 0.9 * this.ms + 0.1 * data.ms; }
        else if (data.type === 'ready') { this.hasWords = data.words; res(this); }
        else if (data.type === 'error') { w.terminate(); this.worker = null; this.startLocal(urls, opts).then(res, rej); }
      };
      w.onerror = () => { if (!this.hasWords && !this.local) { w.terminate(); this.worker = null; this.startLocal(urls, opts).then(res, rej); } };
      w.postMessage(init);
    });
  }
  async startLocal(urls, opts) {
    const [lm, wms] = await Promise.all([Model.load(urls.letters), Promise.all(urls.words.map(u => Model.load(u))).catch(() => null)]);
    this.local = new Recognizer({ letterModel: lm, wordModel: wms?.[0] || null, extraWordModels: wms?.slice(1) || [], opts });
    for (const ev of ['letter', 'retractLetter', 'spellEnd', 'word', 'dropLetters', 'replaceWord', 'wordCandidate', 'sentenceEnd', 'frame', 'teachSample', 'error', 'dbg'])
      this.local.on(ev, d => this.emit(ev, d));
    this.hasWords = !!wms?.[0];
    return this;
  }
  on(ev, fn) { (this.listeners[ev] ||= []).push(fn); return this; }
  emit(ev, d) { for (const f of this.listeners[ev] || []) f(d); }
  push(det, t) {
    if (this.local) return this.local.push(det, t);
    if (!this.worker) return;
    // while the worker reads a long stretch of signing it is busy for a moment: keep up to ~2 s of frames queued
    // (each is cheap) instead of dropping them, or the pause after a sentence is lost and words come late or never
    if (this.inFlight > 60) { this.dropped++; return; }
    this.inFlight++; this.worker.postMessage({ type: 'push', det: slimDet(det), t });
  }
  set(opts) { if (this.local) this.local.set(opts); else this.worker?.postMessage({ type: 'set', opts }); }
  async setWordModel(url, keep = false) {
    url = new URL(url, location.href).href;
    if (this.local) { const m = await Model.load(url); if (keep) this.local.wmExtra = [this.local.wm, ...(this.local.wmExtra || [])]; this.local.wm = m; this.local.T = m.meta?.T || 24; return; }
    this.worker?.postMessage({ type: 'wordModel', url, keep });
  }
  setPersonal(list) { if (this.local) this.local.setPersonal(list); else this.worker?.postMessage({ type: 'personal', list }); }
}
