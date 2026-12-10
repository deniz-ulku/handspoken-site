// "İşaret Kamerası" + "İşaret Mikrofonu": the app's recognition as two media tracks any call page can use.
// Used by the browser extension (extension/inject.js); everything runs on this device, nothing is installed.
//   camera(constraints, gum) -> video track: your camera + a caption of what you signed (OutputFeed)
//   mic(constraints, gum)    -> audio track: your microphone + the Turkish voice of what you signed
import { Vision } from './vision.js';
import { Recognizer } from './recognizer.js';
import { Composer } from './composer.js';
import { OutputFeed } from './output.js';
import { Speaker } from './speech.js';
import { Model } from './nn.js';
import { TrSpeller } from './speller_tr.js';

const base = new URL('..', import.meta.url).href;
let E = null;
export function engine(settings = {}) { return E ||= create(settings); }

async function create(settings) {
  const S = { voice: 'woman', name: '', corner: 'bottom-left', ...settings };
  const [lm, wm, sp] = await Promise.all([
    Model.load(base + 'models/tid_letters.json'),
    Model.load(base + 'models/words_tr_full.json'),
    TrSpeller.load(base + 'data/words_tr.txt', [], base + 'data/names_tr.txt'),
  ]);
  sp.setNames([S.name]);
  const vision = new Vision();
  await vision.init({ usePose: true, preferGPU: true });
  const composer = new Composer({ lang: 'tr', speller: sp });
  const rec = new Recognizer({ letterModel: lm, wordModel: wm });
  const speaker = new Speaker(); speaker.set('tr-TR', S.voice); speaker.muted = false;
  for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => speaker.unlock(), { capture: true });
  const video = document.createElement('video'); video.muted = true; video.playsInline = true;
  const output = new OutputFeed(video); output.name = S.name; output.corner = S.corner;
  const preview = () => { const p = composer.preview(); output.setText(null, [p.text.replace(/[.?!]$/, ''), p.spelling].filter(Boolean).join(' ')); };
  rec.on('letter', d => { composer.pushLetter(d.letter, d.alts); preview(); });
  rec.on('retractLetter', () => { if (composer.spell) composer.backspace(); preview(); });
  rec.on('spellEnd', () => { composer.finishSpelling(); preview(); });
  rec.on('word', d => { composer.pushWord(d.word); preview(); });
  rec.on('dropLetters', d => { composer.dropLetters(d.n); preview(); });
  rec.on('replaceWord', d => { composer.replaceLastWord(d.word); preview(); });
  rec.on('sentenceEnd', () => {
    const r = composer.finalize(); if (!r) return;
    output.setText(r.text, ''); speaker.speak(r.text);
    dispatchEvent(new CustomEvent('isaret:sentence', { detail: r.text }));
  });

  let camStream = null, running = false;
  function loop() {
    const next = cb => video.requestVideoFrameCallback ? video.requestVideoFrameCallback(cb) : requestAnimationFrame(cb);
    const step = () => {
      if (!running) return;
      try {
        if (video.readyState >= 2 && video.videoWidth) {
          const now = performance.now();
          rec.push(vision.detect(video, now), now / 1000);
          output.draw();
        }
      } catch (e) { console.warn('[işaret]', e); }
      next(step);
    };
    next(step);
  }
  return {
    async camera(constraints, gum) {
      if (!camStream) {
        camStream = await gum({ video: constraints === true ? { width: 1280, height: 720 } : constraints });
        video.srcObject = camStream; await video.play();
        running = true; loop();
      }
      output.draw();
      const track = output.canvas.captureStream(30).getVideoTracks()[0];
      track.addEventListener('ended', () => {});
      const stop = track.stop.bind(track);
      track.stop = () => { stop(); running = false; camStream?.getTracks().forEach(t => t.stop()); camStream = null; };
      return track;
    },
    async mic(constraints, gum) {
      const mic = await gum({ audio: constraints === true ? { echoCancellation: true, noiseSuppression: true } : constraints });
      speaker.localPlayback = false;                    // the voice goes into the call, not out of your speakers
      const track = speaker.callStream(mic).getAudioTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => { stop(); mic.getTracks().forEach(t => t.stop()); speaker.endCall(); };
      return track;
    },
  };
}
