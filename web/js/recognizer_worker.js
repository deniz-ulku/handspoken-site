// Sign recognition off the main thread: the models' math can never freeze the video, the points or the page.
import { Recognizer } from './recognizer.js';
import { Model } from './nn.js';

let rec = null;
self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      const [lm, wms] = await Promise.all([
        Model.load(data.letters),
        Promise.all(data.words.map(u => Model.load(u))).catch(() => null),
      ]);
      rec = new Recognizer({ letterModel: lm, wordModel: wms?.[0] || null, extraWordModels: wms?.slice(1) || [], opts: data.opts });
      for (const ev of ['letter', 'retractLetter', 'spellEnd', 'word', 'dropLetters', 'replaceWord', 'wordCandidate', 'sentenceEnd', 'frame'])
        rec.on(ev, d => self.postMessage({ type: 'ev', ev, d }));
      self.postMessage({ type: 'ready', words: !!wms?.[0] });
    } catch (e) { self.postMessage({ type: 'error', message: String(e?.message || e) }); }
  } else if (data.type === 'push') {
    const t0 = performance.now();
    if (rec) rec.push(data.det, data.t);
    self.postMessage({ type: 'done', ms: performance.now() - t0 });
  } else if (data.type === 'set') rec?.set(data.opts);
};
