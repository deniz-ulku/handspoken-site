// Sign recognition off the main thread: the models' math can never freeze the video, the points or the page.
import { Recognizer } from './recognizer.js';
import { Model } from './nn.js';

let rec = null, pending = { opts: {}, personal: null };   // settings that arrive while the models still load
self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      const [lm, wms] = await Promise.all([
        Model.load(data.letters),
        Promise.all(data.words.map(u => Model.load(u))).catch(() => null),
      ]);
      rec = new Recognizer({ letterModel: lm, wordModel: wms?.[0] || null, extraWordModels: wms?.slice(1) || [], opts: { ...data.opts, ...pending.opts } });
      if (pending.personal) rec.setPersonal(pending.personal);
      for (const ev of ['letter', 'retractLetter', 'spellEnd', 'word', 'dropLetters', 'replaceWord', 'wordCandidate', 'sentenceEnd', 'frame', 'teachSample'])
        rec.on(ev, d => self.postMessage({ type: 'ev', ev, d }));
      self.postMessage({ type: 'ready', words: !!wms?.[0] });
    } catch (e) { self.postMessage({ type: 'error', message: String(e?.message || e) }); }
  } else if (data.type === 'push') {
    const t0 = performance.now();
    // an error in one frame must never stop recognition: report it, always answer 'done'
    try { if (rec) rec.push(data.det, data.t); }
    catch (e) { self.postMessage({ type: 'ev', ev: 'error', d: { message: String(e?.message || e), stack: String(e?.stack || '').slice(0, 600) } }); }
    finally { self.postMessage({ type: 'done', ms: performance.now() - t0 }); }
  } else if (data.type === 'set') { if (rec) rec.set(data.opts); else Object.assign(pending.opts, data.opts); }
  else if (data.type === 'wordModel') {   // bad camera: swap to the model trained on dark/blurry/low-res video
    try { const m = await Model.load(data.url); if (rec) { if (data.keep) rec.wmExtra = [rec.wm, ...(rec.wmExtra || [])]; rec.wm = m; rec.T = m.meta?.T || 24; } self.postMessage({ type: 'ev', ev: 'wordModel', d: { ok: true } }); }
    catch (e) { self.postMessage({ type: 'ev', ev: 'wordModel', d: { ok: false, message: String(e?.message || e) } }); }
  }
  else if (data.type === 'personal') { if (rec) rec.setPersonal(data.list); else pending.personal = data.list; }
};
