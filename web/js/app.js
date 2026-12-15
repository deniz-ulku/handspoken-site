import { Vision } from './vision.js';
import { Model } from './nn.js';
import { Recognizer } from './recognizer.js';
import { RecognizerClient } from './recognizer_client.js';
import { Composer } from './composer.js';
import { TrSpeller } from './speller_tr.js';
import { Speaker, PERSONAS, SPOKEN } from './speech.js';
import { Captions } from './captions.js';
import { Call, newRoomCode, roomLink } from './call.js';
import { OutputFeed } from './output.js';
import { Practice, drawBody } from './practice.js';
import { SIGNS } from './tr.js';
import { PointsFilter, HandsFilter } from './smooth.js';
import { mountOnboard } from './onboard.js';
import { startTrace } from './trace.js';
import { handsBad } from './camwatch.js';
let stopTrace = null;

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const TEST = params.has('test');

// ---------------- settings ----------------
const DEFAULTS = { lang: 'tr', voice: 'woman', name: '', names: '', hold: 0.25, gap: 0.8, speakMode: 'sentence', autocorrect: true, skel: true, corner: 'bottom-left', text: 1, perf: 'auto', mode: 'auto', muted: false, talk: true, sink: '' };
const S = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('handspoken') || '{}') };
if (S.gap === 1.3) S.gap = 0.8;   // old default (never changed by the user): speak 0.5 s sooner, measured equally accurate
if (TEST) { Object.assign(S, DEFAULTS, { muted: true }); for (const [k, v] of params) if (k in DEFAULTS) S[k] = typeof DEFAULTS[k] === 'number' ? +v : typeof DEFAULTS[k] === 'boolean' ? v === '1' : v; }
const save = () => { if (!TEST) localStorage.setItem('handspoken', JSON.stringify(S)); };
// Turkish only for now (TİD). Other languages come back once Turkish is solid.
S.lang = 'tr';
const BCP = 'tr-TR';
const wordText = g => SIGNS[g]?.[0] ?? g;

const SAMPLE = 'Merhaba, bu benim sesim.';

// ---------------- test hooks ----------------
const SV = window.__sv = { events: [], ready: false, S, stats: { frames: 0, ms: 0, fps: 0 }, error: null };
const log = (type, d = {}) => { SV.events.push({ type, ...d, at: performance.now() / 1000 }); };

// ---------------- state ----------------
const speaker = new Speaker();
let speller, composer, recognizer, vision, output, captions, letterModel, wordModel, wordModelsExtra = [];
// phones: a portrait frame cuts raised hands off, so 'hands lost' falsely switched on bad-camera mode (slower, worse
// model), and the extra zoom tracker cost memory (the tab got reloaded). Phones keep only the darkness switch.
const PHONE = /Android|iPhone|iPad/i.test(navigator.userAgent);
const WORD_MODEL_FILES = 'words_tr_js';   // runs53-54: trained with the app's own JS landmarks too; singles 84.7/83.7 vs 83.7/83.0, fast 43 vs 42, sentences 52.0 vs 51.3; // + words_tr_full2 ensemble measured only +0.3 pt live (noise); try ?words=words_tr_full,words_tr_full2
// word model for bad cameras. tools/build_deploy.sh reads both names above/here to decide which models are shipped.
const BADCAM_MODEL_FILE = 'words_tr_harsh2';
let lastToks = [];
let running = false, lastSpoken = null, callWin = null, call = null, myVoice = null;
const ROOM = (params.get('oda') || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12);

// ======================================================================
// SETUP SCREEN
// ======================================================================
// one question at a time, shared with the start page (web/js/onboard.js). Errors (camera blocked...) show on its last step.
let ob = null;
function renderSetup() {
  if (ob) return ob;
  if (ROOM) $('entryLede').textContent = 'Bir görüntülü görüşmeye davet edildin. Karşı tarafın işaretleri sana sesli okunur ve yazılır.';
  ob = mountOnboard($('ob'), {
    kind: ROOM ? 'guest' : 'start',
    play: v => { speaker.unlock(); speaker.muted = false; speaker.set(BCP, v); return speaker.speak(SAMPLE, { interrupt: true }); },
    go: a => {
      Object.assign(S, JSON.parse(localStorage.getItem('handspoken') || '{}')); speaker.unlock(); speaker.set(BCP, S.voice);
      start({ kind: 'camera', then: a === 'call' ? 'call' : a === 'try' ? 'try' : null });
    },
  });
  return ob;
}
$('fileInput').onchange = e => { const f = e.target.files[0]; if (f) start({ kind: 'file', file: f }); };

// ======================================================================
// START
// ======================================================================
async function openCamera() {
  const video = $('video');
  const size = S.perf === 'low' ? { width: { ideal: 480 }, height: { ideal: 360 } } : S.perf === 'high' ? { width: { ideal: 1280 }, height: { ideal: 720 } } : { width: { ideal: 640 }, height: { ideal: 480 } };
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('no camera API'), { name: isSecureContext ? 'NoApiError' : 'InsecureError' });
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', ...size, frameRate: { ideal: 30 } }, audio: false });
  video.srcObject = stream;
  await video.play();
}

async function start(src) {
  ob?.error(''); ob?.busy(true);
  const video = $('video');
  try {
    if (src.kind === 'file') {
      video.srcObject = null; video.muted = true;
      if (src.file) { video.src = URL.createObjectURL(src.file); video.loop = true; await video.play(); }   // (no file: tests feed clips)
      $('stage').classList.add('no-mirror');
    } else {
      await openCamera();
    }
  } catch (e) {
    const msg = e.name === 'NotAllowedError' ? 'Kamera erişimi engellendi. Tarayıcının site ayarlarından kameraya izin verip tekrar dene.'
      : e.name === 'NotFoundError' ? 'Kamera bulunamadı. Bir kamera bağla ya da bunun yerine video dosyası kullan.'
      : e.name === 'NoApiError' ? 'Bu tarayıcı kameraya erişemiyor. Sayfayı Safari, Chrome ya da Firefox’ta aç (uygulama içi tarayıcılar kamerayı engelleyebilir).'
      : e.name === 'InsecureError' ? 'Kamera için sayfanın güvenli (https) adresten açılması gerekir.'
      : e.name === 'NotReadableError' ? 'Kamera başka bir uygulamada açık. O uygulamayı kapatıp tekrar dene.'
      : 'Kamera açılamadı: ' + e.message;
    $('setup').hidden = false; renderSetup().busy(false); ob.last(); ob.error(msg); stopTrace ??= startTrace(document.body);
    SV.error = msg; log('error', { msg });
    return;
  }
  $('setup').hidden = true; $('live').hidden = false; stopTrace?.(); stopTrace = null;
  applyLiveSettings();
  setStatus('El takibi hazırlanıyor…', 'warn'); showLoad(early?.progress || 0);
  try { await loadModels(); }
  catch (e) { setStatus('Tanıma yüklenemedi: ' + e.message, 'warn'); SV.error = String(e); log('error', { msg: String(e) }); return; }
  setStatus('Hazır. İşaret yapmaya başla.', 'ok');
  SV.ready = true; log('ready');
  setTimeout(() => speaker.warm(), 500);     // the offline voice downloads only now, after recognition
  if (!TEST && BADCAM !== '0') cacheBadCamModel();
  if (ROOM) startCall(ROOM);
  else if (params.has('yeni') || src.then === 'call') { startCall(newRoomCode()).then(() => $('callCopy').focus()); }
  else if (src.then === 'try') setPractice(true);
}

// Bad-camera mode may start later without internet: put its model in the offline cache once the app is running.
// (Not in the sw.js install list: that would delay the first start by 2.5 MB.)
async function cacheBadCamModel() {
  const sw = navigator.serviceWorker; if (!sw) return;
  if (!sw.controller) await new Promise(res => sw.addEventListener('controllerchange', res, { once: true }));
  fetch(`models/${BADCAM_MODEL_FILE}.json`).catch(() => {});   // sw.js stores big files it fetches
}

// Everything starts downloading the moment the page opens (before the camera is even allowed):
// hand tracking first, then sign models and body tracking alongside, the voice last.
let early = null;
// tests: ?ro={"fillGaps":0.3} overrides recognizer options
const LETTER_MODEL = `models/${/^[\w-]+$/.test(params.get('lm') || '') ? params.get('lm') : 'tid_letters'}.json`;   // tests: ?lm=other_model
const REC_OPTS = (() => { try { return JSON.parse(params.get('ro') || '{}'); } catch { return {}; } })();
function preload() {
  if (early) return early;
  const WORD_MODELS = (params.get('words') || WORD_MODEL_FILES).split(',');
  early = { progress: 0 };
  navigator.serviceWorker?.addEventListener('message', e => { if (e.data?.type === 'sw-progress' && !SV.ready) { early.progress = e.data.f * 0.95; showLoad(early.progress); } });
  // if the start page already began the offline download, let it finish instead of downloading the same files twice
  const swDone = (async () => {
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration().catch(() => null);
    if (!reg || navigator.serviceWorker.controller || !(reg.installing || reg.waiting)) return;
    await new Promise(res => { navigator.serviceWorker.addEventListener('controllerchange', res, { once: true }); setTimeout(res, 90000); });
  })();
  Object.assign(early, {
    vision: swDone.then(async () => { const v = new Vision(); v.simFail = +(params.get('nohand') || 0); v.zoomScale = +(params.get('zscale') || 1);
      // wrist zoom only for bad cameras (runs39/40: good cameras singles 82.7 vs 82.3, fast sentences 45 vs 36% without it)
      if (params.get('zoom') !== '1') v.zoomOff = true;
      // Android Chrome: some phones' GPUs (seen on a Galaxy Z Fold 7) give the hand tracker blank camera frames when it
      // reads the <video> directly; a canvas copy avoids that. Start there; the watcher can still move to the CPU.
      if (params.get('canvas') === '1' || (params.get('canvas') !== '0' && /Android/i.test(navigator.userAgent))) { v.handViaCanvas = true; v.fbStep = 1; } await v.init({ usePose: true, preferGPU: params.get('gpu') !== '0',
      ...(params.has('hconf') ? { handConf: +params.get('hconf') } : {}),
      ...(params.get('hand') === 'lite' ? { handModel: 'models/hand_landmarker_lite.task' } : {}),
      poseWorker: params.get('posew') === '1',
      zoom: params.get('zoom') === '1' || (params.get('zoom') !== '0' && !PHONE), ...(params.has('zconf') ? { zoomConf: +params.get('zconf') } : {}),
      onProgress: f => { early.progress = f; showLoad(f); } });
      // phones: check once that the GPU tracks correctly (else move tracking to the CPU) - no user action needed
      if (params.get('selftest') === '1' || (params.get('selftest') !== '0' && /Android/i.test(navigator.userAgent))) {
        v.simGpuBad = params.get('gpubad') === '1';
        v.selfTest().then(r => log('selfTest', { r, off: v.selfTestOff })).catch(e => log('selfTest', { error: String(e) }));
      }
      return v; }),
    // recognition models load straight into the background worker (?recworker=0: on the page, for debugging)
    rec: swDone.then(() => params.get('recworker') === '0' ? null
      : new RecognizerClient({ letters: LETTER_MODEL, words: WORD_MODELS.map(n => `models/${n}.json`) },
        { mode: S.mode, letterHold: S.hold, sentenceGap: S.gap, ...REC_OPTS }).ready),
    models: swDone.then(() => Promise.all([
      params.get('recworker') === '0' ? Model.load(LETTER_MODEL) : null,
      params.get('recworker') === '0' ? Promise.all(WORD_MODELS.map(n => Model.load(`models/${n}.json`))).catch(() => null) : null,
      TrSpeller.load('data/words_tr.txt', [], 'data/names_tr.txt'),
    ])),
  });
  early.vision.catch(() => {}); early.models.catch(() => {}); early.rec.catch(() => {});
  return early;
}
preload();

function showLoad(f) {
  const bar = $('loadBar'); if (!bar) return;
  if (f >= 1) { bar.hidden = true; return; }
  if ($('live').hidden) return;
  bar.hidden = false; bar.style.setProperty('--p', f.toFixed(3));
  setStatus(`El takibi hazırlanıyor · %${Math.round(f * 100)}`, 'warn');
}

async function loadModels() {
  const pre = preload();
  vision = await pre.vision;
  if (S.perf === 'low') vision.poseEvery = 2;
  // body tracking's first run also freezes the page for ~1 s: let it finish first (at most 2.5 s) so the points never stall
  await Promise.race([vision.poseReady, new Promise(r => setTimeout(r, 2500))]);
  // hands are tracked from here on: start drawing the points while the rest finishes
  running = true; loop();
  // once: tell a new user that 6 signs made once lift recognition to their own hands (unseen signers 91 -> 96.5%)
  if (!TEST && !localStorage.getItem('handspoken.calibHint')) setTimeout(() => {
    if (mine.length || !running) return;
    localStorage.setItem('handspoken.calibHint', '1');
    toast('İpucu: “İşaretlerim → Ayarla” ile 6 işareti bir kez yap; tanıma senin eline uyar.');
  }, 15000);
  setStatus('Ellerin görünüyor. İşaret okuma hazırlanıyor…', 'warn');
  const [lmJ, wms, sp] = await pre.models;
  const client = await pre.rec;
  await vision.poseReady;
  letterModel = lmJ; wordModel = client ? (client.hasWords || null) : (wms?.[0] || null); wordModelsExtra = wms?.slice(1) || []; speller = sp;
  speller.setNames([S.name, ...S.names.split(',')]); speller.enabled = S.autocorrect;
  composer = new Composer({ lang: S.lang, speller });
  recognizer = client || new Recognizer({ letterModel, wordModel, extraWordModels: wordModelsExtra, opts: { mode: S.mode, letterHold: S.hold, sentenceGap: S.gap, ...REC_OPTS } });
  wireRecognizer();
  output = new OutputFeed($('video'));
  output.name = S.name; applyOutputSettings();
  SV.recognizer = recognizer; SV.composer = composer;
  if (!wordModel) toast('Kelime işaretleri henüz yüklenmedi. Harfle yazma çalışıyor.');
}

// ======================================================================
// RECOGNITION EVENTS => TEXT + VOICE
// ======================================================================
function wireRecognizer() {
  recognizer.on('wordModel', d => { log('wordModel', d); if (!d.ok) console.warn('bad-camera word model not loaded', d.message); });
  recognizer.on('letter', d => { if (practice?.heard('letter', d.letter)) celebrate(); composer.pushLetter(d.letter, d.alts); log('letter', d); renderSpell(true); renderRibbon(); });
  recognizer.on('retractLetter', () => { if (composer.spell) composer.backspace(); log('retract'); renderSpell(); });
  recognizer.on('spellEnd', () => {
    const tok = composer.finishSpelling();
    if (tok) { log('spelled', { text: tok.text, raw: tok.raw }); if (S.speakMode === 'word') say(tok.text); }
    renderSpell(); renderRibbon();
  });
  recognizer.on('word', d => {
    hideGuess();
    if (practice?.heard('word', d.word)) celebrate();
    composer.pushWord(d.word); log('word', { word: d.word, conf: d.conf, top: d.top });
    const tok = composer.tokens.at(-1); if (tok?.type === 'word') tok.rec = { top: d.top, e: d.e };
    if (S.speakMode === 'word') say(wordText(d.word));
    renderRibbon();
  });
  recognizer.on('dropLetters', d => { composer.dropLetters(d.n); log('retract', { n: d.n }); renderSpell(); renderRibbon(); });
  recognizer.on('replaceWord', d => { composer.replaceLastWord(d.word); log('replace', { word: d.word, conf: d.conf }); renderRibbon(); });
  recognizer.on('teachSample', onTeachSample);
  if (mine.length) recognizer.setPersonal?.(mine.map(m => ({ label: m.label, e: m.e })));
  recognizer.on('wordCandidate', d => {
    log('candidate', { label: d.label, conf: d.conf, top: d.top, dur: d.t1 - d.t0 });
    // unsure sign: if no word follows, offer the 3 best guesses to tap (bad cameras: right word in top 3 ~64%)
    clearTimeout(guessT); guessT = setTimeout(() => showGuess(d), 400);
  });
  recognizer.on('sentenceEnd', () => finishSentence());
  recognizer.on('frame', d => renderLive(d));
}

function finishSentence() {
  composer.finishSpelling(); lastToks = composer.tokens.slice();
  const res = composer.finalize();
  if (!res) return;
  log('sentence', res);
  lastSpoken = { text: res.text, at: performance.now() };
  addTalk({ self: true, name: S.name || 'Sen', text: res.text });
  output?.setText(res.text, '');
  call?.send({ t: 'line', kind: 'sign', text: res.text });
  if (S.speakMode === 'sentence') say(res.text);
  renderRibbon(); renderSpell();
}

function say(text) {
  log('speak', { text });
  if (!S.muted) speaker.speak(text);
}

// ======================================================================
// FRAME LOOP
// ======================================================================
let skip = 0, emaMs = 0, lastFrameT = 0, fpsT = performance.now(), fpsN = 0;
// jitter filters: drawing always; recognition uses smoothed body points with ?psmooth=1 (default decided by tests)
const POSE_SMOOTH = params.get('psmooth') === '1';
const LITE_HAND = 'models/hand_landmarker_lite.task', AUTO_LITE = params.get('autolite') === '1';
// drawing only (recognition has its own): the body moves slowly, so its dots are smoothed hard - tracking noise on
// phones read as 'fast motion' and passed straight through with beta 6, which made the dots shake
const poseDrawF = new PointsFilter({ minCutoff: 0.5, beta: 1.2 }), handDrawF = new HandsFilter({ minCutoff: 1.2, beta: 5, dCutoff: 1.5 });
const poseRecF = new PointsFilter({ minCutoff: 1.0, beta: 6 });
function loop() {
  const video = $('video');
  const next = video.requestVideoFrameCallback ? cb => video.requestVideoFrameCallback(cb) : cb => requestAnimationFrame(cb);
  const step = () => {
    if (!running) return;
    if (!SV.extracting) try { tick(video); } catch (e) { console.error(e); SV.error = String(e.stack || e); }
    next(step);
  };
  next(step);
}

// ---------------- bad camera: notice it and switch to the bad-camera setup ----------------
// Dark / low-resolution / blurry video loses hands. Measured on 300 such clips: default setup 8% right, bad-camera
// setup (hand tracker confidence .15 + model trained on degraded video) 20%; on good cameras that setup costs 7 points,
// so it is switched on only when this camera is clearly bad: hands lost while an arm is raised (rule and numbers: camwatch.js), or a very dark picture, over 10 s windows. ?badcam=1 forces it, ?badcam=0 never, ?badcam=watch only logs.
const GUESS = params.get('guess') ?? '1';   // '0' = no unsure-sign suggestions
const BADCAM = params.get('badcam') ?? 'auto';   // runs28: bad webcams 1.7 -> 15.0%, good cameras 80.5 -> 81.3% (?badcam=0 turns it off)
const cam = { t0: 0, armF: 0, armHand: 0, hist: [], lumaSum: 0, lumaN: 0, lastLuma: 0, on: false, lumaC: null };
// hands never found while the arms are clearly raised => the tracker itself is broken on this device: try fallbacks
const handWatch = { arm: 0, hand: 0, busy: false, done: false };
// ?diag=1: one line of tracking facts on screen (for a phone screenshot when tracking fails there)
const DIAG = params.get('diag') === '1';
let diagN = 0, diagH = 0, diagP = 0, diagEl = null;
function showDiag() {
  diagEl ||= Object.assign(document.body.appendChild(document.createElement('div')), { className: 'diag' });
  const v = vision, n = Math.max(1, diagN);
  diagEl.textContent = `${v.delegate}${v.handViaCanvas ? ' canvas' : ''} · el ${Math.round(100 * diagH / n)}% · beden ${Math.round(100 * diagP / n)}% · ${SV.stats.fps.toFixed(0)} fps · el ${(SV.stats.handMs || 0).toFixed(0)} ms · adım ${v.fbStep || 0} · test ${v.selfTestResult || '-'} · ${$('video').videoWidth}x${$('video').videoHeight}`;
  diagN = diagH = diagP = 0;
}
function watchHands(det) {
  if (handWatch.done || handWatch.busy) return;
  const P = det.poseRaw;
  if (!(P && [[15, 13], [16, 14]].some(([w, e]) => (P[w]?.visibility ?? 0) > 0.7 && P[w].y < P[e].y && P[w].y < 0.9))) return;
  handWatch.arm++; if (det.hands.length) handWatch.hand++;
  if (handWatch.arm < 30) return;
  if (handWatch.hand > 1) { handWatch.done = true; return; }   // tracking works here
  handWatch.busy = true;
  vision.handFallback().then(step => {
    log('handFallback', { step });
    if (!step) handWatch.done = true;
  }).catch(e => { log('handFallback', { error: String(e) }); handWatch.done = true; })
    .finally(() => { handWatch.busy = false; handWatch.arm = 0; handWatch.hand = 0; });
}
function watchCamera(src, det, now) {
  if (cam.on || BADCAM === '0' || !recognizer) return;
  if (BADCAM === '1') return badCameraMode('forced');
  if (!cam.t0) cam.t0 = now;
  const P = det.poseRaw;
  // only frames where an arm is raised (wrist above its elbow = signing); resting hands are rightly not tracked
  if (P && [[15, 13], [16, 14]].some(([w, e]) => (P[w]?.visibility ?? 0) > 0.6 && P[w].y < P[e].y && P[w].y < 0.95)) { cam.armF++; if (det.hands.length) cam.armHand++; }
  if (now - cam.lastLuma > 1000) {   // brightness: a 16x12 copy once a second
    cam.lastLuma = now;
    const c = cam.lumaC ||= Object.assign(document.createElement('canvas'), { width: 16, height: 12 });
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(src, 0, 0, 16, 12);
    const d = g.getImageData(0, 0, 16, 12).data; let l = 0;
    for (let i = 0; i < d.length; i += 4) l += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    cam.lumaSum += l / 192; cam.lumaN++;
  }
  if (now - cam.t0 < 10000) return;
  const handRate = cam.armF >= 25 ? cam.armHand / cam.armF : 1, luma = cam.lumaN ? cam.lumaSum / cam.lumaN : 128;
  log('camcheck', { handRate: +handRate.toFixed(2), arm: cam.armF, luma: Math.round(luma) });
  cam.hist.push({ arm: cam.armF, hand: cam.armHand }); if (cam.hist.length > 12) cam.hist.shift();
  const lost = !PHONE && handsBad(cam.hist);
  if ((lost || luma < 40) && BADCAM !== 'watch') badCameraMode(lost ? 'hands' : 'dark');
  else Object.assign(cam, { t0: now, armF: 0, armHand: 0, lumaSum: 0, lumaN: 0 });   // keep watching (light can change)
}
const LIFT = params.get('lift');
let liftC = null;
function liftFrame(src) {
  const w = src.videoWidth || src.width, h = src.videoHeight || src.height;
  const c = liftC ||= document.createElement('canvas');
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const luma = cam.lumaN ? cam.lumaSum / cam.lumaN : 110;
  const b = Math.min(1.8, Math.max(1, 125 / Math.max(luma, 30)));
  const g = c.getContext('2d'); g.filter = `brightness(${b.toFixed(2)}) contrast(1.35)`; g.drawImage(src, 0, 0, w, h); g.filter = 'none';
  return c;
}
function badCameraMode(why) {
  cam.on = true; SV.badcam = why;
  vision.setHandConf(0.15);
  if (params.get('zoom') !== '0') { vision.zoomOff = false; vision.zoomN = 0; vision.zoomMs = 0; }
  recognizer.setWordModel?.('models/' + (params.get('bcmodel') || BADCAM_MODEL_FILE) + '.json', params.get('bcens') === '1');   // ?bcens=1: average with the normal model
  if (why !== 'forced') toast('Görüntü zayıf. Zor koşullar için tanıma ayarlandı.');
  log('badcam', { why });
}

const MAXFPS = +(params.get('maxfps') || 0), LOWQ = +(params.get('lowq') || 0);
let lastDetectT = 0, lowqCanvas = null;
function tick(video) {
  if (video.readyState < 2 || !video.videoWidth) return;
  const now = performance.now();
  if (output && ((callWin && !callWin.closed) || call?.active)) output.draw();
  if (skip > 0 && (SV.stats.frames % (skip + 1))) { SV.stats.frames++; return; }
  // test hooks for weak hardware/cameras: ?maxfps=12 (integrated-GPU frame rates), ?lowq=0.35 (small, blurry image)
  if (MAXFPS && now - lastDetectT < 1000 / MAXFPS - 3) return;
  lastDetectT = now;
  let src = video;
  if (LOWQ) {
    const c = lowqCanvas ||= document.createElement('canvas'), w = Math.round(video.videoWidth * LOWQ), h = Math.round(video.videoHeight * LOWQ);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const g = c.getContext('2d'); g.filter = 'blur(0.8px)'; g.drawImage(video, 0, 0, w, h); src = c;
  }
  // bad camera: lift brightness/contrast before tracking (dark, low-contrast video hides the hands)
  if (LIFT === '1') src = liftFrame(src);   // measured: no gain on bad webcams (13.7 vs 13.7%), off unless ?lift=1
  const det = vision.detect(src, now);
  SV.stats.frames++;
  watchCamera(src, det, now);
  watchHands(det);
  if (det.hands.length) SV.stats.handFrames = (SV.stats.handFrames || 0) + 1;
  emaMs = emaMs ? 0.9 * emaMs + 0.1 * det.ms : det.ms;
  SV.stats.ms = emaMs;
  SV.stats.handMs = 0.9 * (SV.stats.handMs || det.handMs) + 0.1 * det.handMs;
  if (det.poseMs) SV.stats.poseMs = 0.9 * (SV.stats.poseMs || det.poseMs) + 0.1 * det.poseMs;
  // adapt to slow devices
  // hand tracking too slow for smooth tracking (>45 ms) => lighter hand model (loads in the background, no pause)
  if (AUTO_LITE && S.perf !== 'high' && vision.handModel !== LITE_HAND && !vision.switching && SV.stats.frames > 45 && SV.stats.handMs > 45) {
    vision.switchHandModel(LITE_HAND).then(ok => { if (ok) { SV.stats.handMs = 0; log('handModel', { model: 'lite' }); } });
  }
  if (S.perf === 'auto') {
    vision.poseEvery = Math.max(+(params.get('posevery') || 1), emaMs > 80 ? 3 : emaMs > 45 ? 2 : 1);   // the body moves slowly; hands are tracked every frame
    skip = emaMs > 110 ? 1 : 0;
  }
  const t1 = performance.now();
  // body points shake on phone cameras; hand positions are measured relative to the shoulders, so they shake too
  if (POSE_SMOOTH && det.pose) det.pose = poseRecF.filter(det.pose, now / 1000);
  if (recognizer) recognizer.push(det, now / 1000);
  const t2 = performance.now();
  // the video already shows a newer frame than the one just analysed: draw the dots that much ahead (= no visible lag)
  // slow devices (phones): predicting ahead from few, far-apart frames overshoots and makes the dots jump => no lead
  const lead = emaMs > 35 ? 0 : Math.min(0.15, (performance.now() - now) / 1000);
  const drawPose = poseDrawF.filter(det.poseRaw, now / 1000, lead);
  if (drawPose && SV.jit) { const q = [drawPose[11], drawPose[12]], l = SV.jit.last; if (l && q[0] && l[0]) SV.jit.sum += Math.hypot(q[0].x - l[0].x, q[0].y - l[0].y) + Math.hypot(q[1].x - l[1].x, q[1].y - l[1].y), SV.jit.n++; SV.jit.last = q.map(p => p && { x: p.x, y: p.y }); }
  drawOverlay({ ...det, poseRaw: drawPose, hands: handDrawF.filter(det.hands, now / 1000, lead) });
  const t3 = performance.now();
  SV.stats.recMs = 0.9 * (SV.stats.recMs || 0) + 0.1 * (t2 - t1); SV.stats.drawMs = 0.9 * (SV.stats.drawMs || 0) + 0.1 * (t3 - t2);
  SV.stats.recMax = Math.max(SV.stats.recMax || 0, t2 - t1); if (recognizer?.worker) { SV.stats.workerMs = recognizer.ms; SV.stats.dropped = recognizer.dropped; }
  fpsN++; if (now - fpsT > 1000) { SV.stats.fps = fpsN * 1000 / (now - fpsT); fpsN = 0; fpsT = now; if (DIAG) showDiag(); }
  if (DIAG) { diagN++; if (det.hands.length) diagH++; if (det.poseRaw) diagP++; }
  lastFrameT = now;
}

// ---------------- overlay drawing ----------------
const HAND_EDGES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
const TRAILS = [[], []];
// phones: fill the screen with the camera (crop the edges) unless that would cut off too much of the picture
let fitT = 0;
addEventListener('resize', () => { fitT = 0; });
function fitStage(w, h) {
  const st = $('stage'), r = st.getBoundingClientRect();
  if (!w || !h || !r.width || !r.height) return;
  const a = w / h, b = r.width / r.height, lost = 1 - Math.min(a / b, b / a), on = st.classList.contains('fill');
  // hysteresis: never flip back and forth when the size sits near the limit (that looked like shaking)
  const want = matchMedia('(max-width: 760px)').matches && (on ? lost < 0.55 : lost < 0.45);
  if (want !== on) st.classList.toggle('fill', want);
}
function drawOverlay(det) {
  const c = $('overlay'), ctx = c.getContext('2d');
  if (c.width !== det.w || c.height !== det.h) { c.width = det.w; c.height = det.h; fitT = 0; }
  if (++fitT % 30 === 1) fitStage(det.w, det.h);   // cheap; hysteresis keeps it from flipping
  ctx.clearRect(0, 0, c.width, c.height);
  if (!S.skel) return;
  const P = q => [q.x * c.width, q.y * c.height];
  // fading trails behind each index fingertip
  det.hands.slice(0, 2).forEach((h, k) => { TRAILS[k].push(P(h.raw[8])); if (TRAILS[k].length > 12) TRAILS[k].shift(); });
  for (let k = det.hands.length; k < 2; k++) TRAILS[k].length = 0;
  drawBody(ctx, P, det.poseRaw || null, det.hands.map(h => h.raw), Math.max(1.6, c.width / 400), TRAILS, S.perf !== 'low' && emaMs < 45);
}

// ---------------- live UI ----------------
function renderLive(d) {
  const L = d.letter;
  const now = $('spellNow'), hold = $('spellHold');
  if (L && L.steady && L.conf > 0.45 && S.mode !== 'words') {
    now.textContent = L.letter; hold.style.setProperty('--hold', Math.round(L.hold * 100) + '%');
    $('spell').hidden = false;
  } else if (!composer.spell) $('spell').hidden = true;
  else { now.textContent = ''; hold.style.setProperty('--hold', '0%'); }
  if (output && composer) { const p = composer.preview(); output.setText(null, [p.text.replace(/[.?!。？]$/, ''), p.spelling].filter(Boolean).join(' ')); }
  if (lastSpoken && performance.now() - lastSpoken.at > 12000 && composer.empty && $('fixMenu').hidden) { lastSpoken = null; renderRibbon(); }
}

function renderSpell(added) {
  const el = $('spellLetters');
  const s = composer?.spell || '';
  if (!s) { el.textContent = ''; $('spell').hidden = true; return; }
  $('spell').hidden = false;
  if (added && el.textContent.length === s.length - 1) { const sp = document.createElement('span'); sp.textContent = s.slice(-1); el.appendChild(sp); }
  else el.textContent = s;
}

function renderRibbon() {
  const t = $('ribbonText'), g = $('ribbonGloss');
  const p = composer.preview();
  t.innerHTML = '';
  if (p.text || p.spelling) {
    const a = document.createElement('span'); a.className = 'spoken'; a.textContent = p.text.replace(/[.?!。？]$/, '');
    const b = document.createElement('span'); b.className = 'pending'; b.textContent = p.spelling ? ' ' + p.spelling : '';
    t.append(a, b); renderChips(composer.tokens);
  } else if (lastSpoken) {
    const a = document.createElement('span'); a.className = 'spoken'; a.textContent = lastSpoken.text; t.append(a);
    if (lastToks.some(k => k.rec)) renderChips(lastToks, S.muted ? 'Gösterildi.' : 'Seslendirildi.');
    else g.textContent = S.muted ? 'Gösterildi (ses kapalı)' : 'Seslendirildi';
  } else { t.innerHTML = '<span class="placeholder">İşaret yapmaya başla. Söylediklerin burada görünür.</span>'; g.textContent = ''; }
}

// ---- unsure sign: tap one of the 3 best guesses (speaks it and teaches the app) ----
let guessT = 0;
function hideGuess() { clearTimeout(guessT); const g = $('guess'); if (g) g.hidden = true; }
function showGuess(d) {
  const g = $('guess'); if (!g || GUESS === '0' || d.letters > 0 || !Array.isArray(d.top)) return;
  const top = d.top.filter(x => x[0].length > 1).slice(0, 5);
  if (!top.length) return;
  g.innerHTML = '<span>Emin değilim. Hangisi?</span>' + top.map(x => `<button type="button" data-l="${escapeHtml(x[0])}">${escapeHtml(wordText(x[0]))}</button>`).join('');
  g.hidden = false; log('guess', { top: top.map(x => x[0]) });
  clearTimeout(g._t); g._t = setTimeout(() => { g.hidden = true; }, 6000);
  g.onclick = ev => {
    const b = ev.target.closest('button[data-l]'); if (!b) return;
    const label = b.dataset.l; g.hidden = true;
    composer.pushWord(label);
    const tok = composer.tokens.at(-1); if (tok?.type === 'word') tok.rec = { top: d.top, e: d.e };
    if (d.e) { mine.push({ label, e: d.e }); const same = mine.filter(x => x.label === label); if (same.length > 5) mine.splice(mine.indexOf(same[0]), 1); saveMine(); }
    log('guessPick', { label }); if (S.speakMode === 'word') say(wordText(label));
    renderRibbon();
  };
}

// ---- correcting a word teaches the app: tap a sign, pick what you meant ----
function renderChips(toks, note = '') {
  const g = $('ribbonGloss'); g.innerHTML = note ? `<span class="chips-note">${note} Yanlış kelime varsa dokun.</span> ` : '';
  toks.forEach((k, i) => {
    if (k.type === 'word' && k.rec) {
      const c = document.createElement('button'); c.type = 'button'; c.className = 'chip'; c.textContent = composer.glossOf(k);
      c.onclick = ev => openFix(toks, i, ev.currentTarget); g.append(c, ' ');
    } else g.append(composer.glossOf(k) + ' ');
  });
}
function openFix(toks, i, el) {
  const k = toks[i], m = $('fixMenu'), alts = k.rec.top.map(x => x[0]).filter(l => l !== k.gloss).slice(0, 4);
  const own = [...new Set(mine.map(x => x.label))].filter(l => l !== k.gloss && !alts.includes(l)).slice(0, 4);
  m.innerHTML = `<p>Ne demek istedin?</p>` + [...alts, ...own].map(l => `<button type="button" data-l="${escapeHtml(l)}">${escapeHtml(wordText(l))}</button>`).join('')
    + `<form class="fix-other"><input list="fixList" placeholder="Başka kelime" aria-label="Başka kelime" maxlength="30"><button>Tamam</button></form>`
    + `<button type="button" class="fix-del" data-del="1">Bu kelimeyi sil</button>`;
  $('fixList').innerHTML = Object.keys(SIGNS).map(g2 => `<option value="${escapeHtml(SIGNS[g2][0])}">`).join('');
  const r = el.getBoundingClientRect(), st = $('stage').getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(st.width - 240, r.left - st.left)) + 'px'; m.style.bottom = (st.bottom - r.top + 8) + 'px';
  m.hidden = false; m.querySelector('button')?.focus();
  const done = label => { m.hidden = true; if (label === null) return; fixWord(toks, i, label); };
  m.onclick = ev => { const b = ev.target.closest('button[data-l],button[data-del]'); if (!b) return; done(b.dataset.del ? '' : b.dataset.l); };
  m.querySelector('form').onsubmit = ev => { ev.preventDefault(); const v = ev.target.querySelector('input').value.trim(); if (v) done(glossFor(v)); };
  m.onkeydown = ev => { if (ev.key === 'Escape') done(null); };
}
function fixWord(toks, i, label) {
  const k = toks[i], was = k.gloss;
  if (!label) toks.splice(i, 1);
  else {
    k.gloss = label;
    // learn: this sign, made this way, means `label` (newest 5 examples per word are kept)
    if (k.rec?.e) {
      mine.push({ label, e: k.rec.e });
      const same = mine.filter(x => x.label === label); if (same.length > 5) mine.splice(mine.indexOf(same[0]), 1);
      saveMine();
    }
  }
  log('fix', { was, now: label });
  if (toks === lastToks && lastSpoken) {   // already said: say the corrected sentence
    const text = composer.build(lastToks); lastSpoken = { text, at: performance.now() };
    if (text) { addTalk({ self: true, name: S.name || 'Sen', text: 'Düzeltme: ' + text }); output?.setText(text, ''); call?.send({ t: 'line', kind: 'sign', text }); if (S.speakMode === 'sentence') say(text); }
  }
  if (label && k.rec?.e) toast(`Öğrendim: bu işaret "${wordText(label)}". Bir dahakine doğru tanırım.`);
  renderRibbon();
}
document.addEventListener('pointerdown', e => { const m = $('fixMenu'); if (!m.hidden && !m.contains(e.target) && !e.target.closest('.chip')) m.hidden = true; });

function setStatus(text, kind) { $('statusText').textContent = text; $('status').className = 'status ' + (kind || ''); }
let toastT;
function toast(msg, kind) { const t = $('toast'); t.textContent = msg; t.className = 'toast ' + (kind || ''); t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 5000); }

// ======================================================================
// CONVERSATION PANEL
// ======================================================================
const COLORS = ['#7FA3F0', '#6FD3B0', '#E58FB8', '#C9A3F5', '#F0C674', '#8FD0E8', '#F29B7E'];
const nameEls = new Map();
function addTalk({ self, name, text, speaker: sp }) {
  $('talkEmpty')?.remove();
  const li = document.createElement('li');
  if (self) li.className = 'me';
  if (arguments[0].remote) li.className = 'remote-line';
  const who = document.createElement('button'); who.className = 'who'; who.type = 'button';
  who.textContent = name;
  if (sp) {
    who.style.setProperty('--c', COLORS[sp.id % COLORS.length]);
    if (sp.guessed) who.classList.add('guess');
    (nameEls.get(sp.id) || nameEls.set(sp.id, []).get(sp.id)).push(who);
    who.onclick = () => {
      const n = prompt('Bu kim?', sp.named ? sp.name : '');
      if (n && n.trim()) { captions.tracker.rename(sp, n.trim(), false); refreshNames(sp); }
    };
  } else who.disabled = true;
  li.append(who, document.createTextNode(': ' + text));
  $('talkList').appendChild(li);
  $('talkList').scrollTop = 1e9;
  log('talk', { name, text, self: !!self });
}
function refreshNames(sp) { for (const el of nameEls.get(sp.id) || []) { el.textContent = sp.name; el.classList.toggle('guess', sp.guessed); } }

function onCaption(line) {
  if (line.interim) { $('talkInterim').textContent = line.text; return; }
  $('talkInterim').textContent = '';
  const before = line.speaker.name;
  addTalk({ name: line.speaker.name, text: line.text, speaker: line.speaker });
  refreshNames(line.speaker);
  if (before !== line.speaker.name) log('rename', { name: line.speaker.name });
}
captions = new Captions({ onLine: onCaption, onStatus: (m, k) => { toast(m, k); log('capstatus', { m }); } });
SV.captions = captions;
SV.spoken = SPOKEN; SV.speaker = speaker;
SV.injectCaption = (text, emb) => captions.addLine(text, emb ? Float32Array.from(emb) : null);
// play a recorded clip through the exact live pipeline (tests feed thousands of real signing videos)
SV.playClip = url => new Promise((res, rej) => {
  const v = $('video');
  v.loop = false; v.srcObject = null; $('stage').classList.add('no-mirror');
  v.onended = () => res(); v.onerror = () => rej(new Error('video error ' + url));
  v.src = url; v.play().catch(rej);
});
// training data from the app's own tracker: step through a clip frame by frame (30 fps) and return the raw
// landmarks in the same layout as training/extract_words.py (hands x*aspect, hlab, hscore, pose with visibility)
SV.extractClip = async url => {
  SV.extracting = true;   // the live loop stays out of the tracker while we step through the clip
  const v = $('video'); v.loop = false; v.srcObject = null; v.pause();
  await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('video error ' + url)); v.src = url; });
  const blank = document.createElement('canvas'); blank.width = blank.height = 64;
  SV._xts = (SV._xts || performance.now()) + 2000;
  for (let k = 0; k < 3; k++) { SV._xts += 34; vision.detect(blank, SV._xts); }   // drop tracking from the last clip
  const out = { t: [], hands: [], hpres: [], hscore: [], hlab: [], pose: [] };
  const seek = t => new Promise(res => { v.onseeked = res; v.currentTime = t; });
  for (let t = 0, i = 0; t < v.duration - 0.001 && i < 400; t += 1 / 30, i++) {
    await seek(t); SV._xts += 1000 / 30;
    const d = vision.detect(v, SV._xts);
    const H = [0, 1].map(k => d.hands[k] ? d.hands[k].lm : Array.from({ length: 21 }, () => [0, 0, 0]));
    out.t.push(t); out.hands.push(H); out.hpres.push([0, 1].map(k => d.hands[k] ? 1 : 0));
    out.hscore.push([0, 1].map(k => d.hands[k]?.score ?? 0)); out.hlab.push([0, 1].map(k => d.hands[k]?.label ?? ''));
    out.pose.push(d.pose ? d.pose : Array.from({ length: 33 }, () => [0, 0, 0, 0]));
  }
  return out;
};
// one still frame (image/canvas) through the same tracker + recogniser (browsers without a usable video decoder in tests)
SV.feedFrame = src => { const now = performance.now(); const det = vision.detect(src, now); SV.stats.frames++; recognizer.push(det, now / 1000); drawOverlay(det); return det.hands.length; };
// hands resting / out of view for `sec` seconds (real time, so timestamps stay monotonic)
SV.rest = async (sec = 1.6) => {
  const end = performance.now() + sec * 1000;
  while (performance.now() < end) {
    await new Promise(r => setTimeout(r, 50));
    recognizer.push({ hands: [], pose: null, poseRaw: null, w: 640, h: 480, ms: 0 }, performance.now() / 1000);
  }
};

$('capBtn').onclick = async () => {
  if (captions.running) { captions.stop(); $('capBtn').textContent = 'Diğerlerini yazıya dök'; return; }
  const mics = await captions.listInputs();
  $('capMic').innerHTML = mics.map(m => `<option value="${m.deviceId}">${m.label || 'Mikrofon'}</option>`).join('');
  $('capDlg').showModal();
};
document.querySelectorAll('input[name=capSrc]').forEach(r => r.onchange = () => { $('capMicWrap').hidden = r.value !== 'mic' || !r.checked; });
$('capDlg').addEventListener('close', async () => {
  if ($('capDlg').returnValue !== 'start') return;
  const kind = document.querySelector('input[name=capSrc]:checked').value;
  captions.tracker.knownNames = S.names.split(',').map(s => s.trim()).filter(Boolean);
  const ok = await captions.start({ kind, deviceId: $('capMic').value }, BCP);
  if (ok) $('capBtn').textContent = 'Altyazıyı durdur';
});

// ======================================================================
// CONTROLS
// ======================================================================
document.querySelectorAll('.seg button').forEach(b => b.onclick = () => {
  S.mode = b.dataset.mode; save();
  document.querySelectorAll('.seg button').forEach(x => x.setAttribute('aria-checked', String(x === b)));
  recognizer?.set({ mode: S.mode });
});
$('undoBtn').onclick = () => { composer?.backspace(); renderSpell(); renderRibbon(); };
$('sayBtn').onclick = () => finishSentence();
$('muteBtn').onclick = () => { S.muted = !S.muted; save(); applyLiveSettings(); };
$('talkBtn').onclick = () => { S.talk = !S.talk; save(); applyLiveSettings(); };
$('talkClose').onclick = () => { S.talk = false; save(); applyLiveSettings(); };
$('callBtn').onclick = () => $('callDlg').showModal();
$('callDlg').addEventListener('close', () => {
  const v = $('callDlg').returnValue;
  if (v === 'open') openCallCamera();
  if (v === 'room') startCall(newRoomCode());
});
$('openCallCam').onclick = e => { e.preventDefault(); $('callDlg').close('open'); };

// ======================================================================
// BUILT-IN CALL (browser to browser; nothing to install)
// ======================================================================
const CALL_TEXT = { waiting: 'Bağlantıyı gönder, karşı taraf bekleniyor', connecting: 'Bağlanıyor', connected: 'Görüşmede', ended: 'Görüşme bitti', error: 'Görüşme kurulamadı' };
async function startCall(code) {
  if (call?.active) call.leave();
  speaker.unlock();
  call = new Call({
    name: S.name || 'Misafir',
    video: () => { output.draw(); return output.stream(30); },
    audio: mic => speaker.callStream(mic),
    onRemote: (stream, peer) => {
      $('remote').hidden = !stream;
      const v = $('remoteVideo');
      v.srcObject = stream || null;
      if (stream) v.play().catch(() => toast('Karşı tarafın sesini açmak için ekrana dokun.'));
      $('remoteName').textContent = peer?.name || '';
    },
    onLine: (m, peer) => {
      const who = peer?.name || 'Karşı taraf';
      if (m.t !== 'line' || !m.text) return;
      addTalk({ name: who, text: m.text, remote: true });
      $('remoteCap').textContent = m.text; clearTimeout(remoteCapT); remoteCapT = setTimeout(() => { $('remoteCap').textContent = ''; }, 9000);
      log('remoteLine', { name: who, text: m.text, kind: m.kind });
    },
    onState: (st, detail) => {
      $('callbar').hidden = st === 'idle';
      $('callbar').dataset.state = st;
      $('callState').textContent = st === 'connected' && detail ? `${detail} ile görüşmede` : st === 'error' && detail ? detail : CALL_TEXT[st] || st;
      if (st === 'connected') { speaker.localPlayback = false; S.talk = true; applyLiveSettings(); }   // your voice goes only into the call
      if (st === 'ended' || st === 'error' || st === 'idle') speaker.endCall();
      log('call', { st, detail });
    },
  });
  SV.call = call;
  const ok = await call.join(code);
  if (!ok) return;
  history.replaceState(null, '', `?oda=${code}`);
  $('callShare').hidden = !navigator.share;
  if ($('callStt').checked && Captions.supported()) {
    myVoice = new Captions({ onLine: l => { if (l.interim) return; addTalk({ self: true, name: S.name || 'Sen', text: l.text }); call?.send({ t: 'line', kind: 'speech', text: l.text }); }, onStatus: () => {} });
    myVoice.start({ kind: 'mic' }, BCP).catch(() => {});
  }
}
let remoteCapT;
SV.callSay = text => { addTalk({ self: true, name: S.name || 'Sen', text }); call?.send({ t: 'line', kind: 'speech', text }); };
$('callCopy').onclick = async () => {
  const link = roomLink(call?.code || ROOM);
  try { await navigator.clipboard.writeText(link); toast('Bağlantı kopyalandı. Karşı tarafa gönder.'); }
  catch { prompt('Bu bağlantıyı karşı tarafa gönder:', link); }
};
$('callShare').onclick = () => navigator.share?.({ title: 'Görüntülü görüşme', text: 'Bu bağlantıyla görüşmeye katıl:', url: roomLink(call?.code) }).catch(() => {});
$('callEnd').onclick = () => { myVoice?.stop(); myVoice = null; call?.leave(); call = null; history.replaceState(null, '', location.pathname); $('remote').hidden = true; };
document.addEventListener('keydown', e => {
  if (e.target.closest('input,select,textarea,dialog')) return;
  if (e.key === 'Backspace') $('undoBtn').click();
  if (e.key === 'Enter') finishSentence();
});

function openCallCamera() {
  callWin = window.open('', 'handspoken-camera', 'width=960,height=540');
  if (!callWin) { toast('Görüşme kamerasını açmak için bu sayfada açılır pencerelere izin ver.', 'error'); return; }
  callWin.document.title = 'Görüşme kamerası';
  callWin.document.body.style.cssText = 'margin:0;background:#000;overflow:hidden';
  callWin.document.body.innerHTML = '<video autoplay muted playsinline style="width:100vw;height:100vh;object-fit:contain"></video>';
  const v = callWin.document.querySelector('video');
  v.srcObject = output.stream(30); v.play().catch(() => {});
  output.draw();
}

function applyLiveSettings() {
  document.documentElement.style.setProperty('--text', S.text);
  $('muteBtn').textContent = S.muted ? 'Ses kapalı' : 'Ses açık';
  $('muteBtn').classList.toggle('off', S.muted);
  $('talkBtn').setAttribute('aria-pressed', String(S.talk));
  $('live').classList.toggle('talk-hidden', !S.talk);
  document.querySelectorAll('.seg button').forEach(x => x.setAttribute('aria-checked', String(x.dataset.mode === S.mode)));
  speaker.set(BCP, S.voice);
  speaker.muted = S.muted;
  if (speaker.sinkId !== S.sink) speaker.setOutput(S.sink);
  recognizer?.set({ mode: S.mode, letterHold: S.hold, sentenceGap: S.gap });
  if (speller) { speller.enabled = S.autocorrect; speller.setNames([S.name, ...S.names.split(',')]); }
  applyOutputSettings();
}
function applyOutputSettings() {
  if (!output) return;
  output.showCaption = S.corner !== 'off'; if (S.corner !== 'off') output.corner = S.corner; output.textScale = S.text;
}

// audio output devices (default: speakers; the call app's own microphone carries the voice)
async function fillOutputs() {
  const sel = $('setSink');
  if (!speaker.canPickOutput) { $('sinkWrap').hidden = true; return; }
  const outs = await Speaker.outputs();
  sel.innerHTML = '<option value="">Varsayılan hoparlör</option>' + outs.filter(d => d.deviceId && d.deviceId !== 'default').map(d => `<option value="${d.deviceId}">${d.label || 'Ses çıkışı'}</option>`).join('');
  sel.value = S.sink;
  if (sel.value !== S.sink) sel.value = '';
}

// settings dialog
// ============ MY SIGNS: teach your own words, and calibrate to your way of signing ============
// Each sample is the word model's fingerprint of one sign (computed on this device, kept only in this browser).
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MINE_KEY = 'handspoken.mine', CALIB = ['selam', 'evet', 'hayir', 'tesekkur', 'yardim', 'zaman'];
let mine = []; try { mine = JSON.parse(localStorage.getItem(MINE_KEY) || '[]').filter(m => Array.isArray(m?.e) && m.e.length > 16); } catch { mine = []; }
let teach = null;   // { queue: [{label, text}], need, got: [] }
const glossFor = text => { const t = text.trim().toLocaleLowerCase('tr-TR'); return Object.keys(SIGNS).find(g => SIGNS[g][0].toLocaleLowerCase('tr-TR') === t) || text.trim(); };
function saveMine() {
  try { localStorage.setItem(MINE_KEY, JSON.stringify(mine)); } catch { toast('Tarayıcı belleği dolu: işaret kaydedilemedi.', 'warn'); }
  recognizer?.setPersonal?.(mine.map(m => ({ label: m.label, e: m.e })));
}
function renderMine() {
  const by = new Map(); for (const m of mine) by.set(m.label, (by.get(m.label) || 0) + 1);
  $('mineList').innerHTML = [...by].map(([l, n]) => `<li><span>${escapeHtml(wordText(l))}</span><small>${n} örnek</small>
    <button type="button" class="icon-btn" data-del="${escapeHtml(l)}" aria-label="${escapeHtml(wordText(l))} sil">×</button></li>`).join('')
    || '<li class="empty">Henüz yok.</li>';
}
function teachStep() {
  const cur = teach?.queue[0];
  if (!cur) return endTeach(true);
  $('teach').hidden = false;
  $('teachWord').textContent = wordText(cur.label);
  $('teachSay').textContent = teach.got.length ? 'Bir kez daha. Sonra ellerini indir.' : 'Bu işareti yap, sonra ellerini indir.';
  $('teachDots').innerHTML = Array.from({ length: teach.need }, (_, i) => `<li class="${i < teach.got.length ? 'on' : ''}"></li>`).join('');
}
function startTeach(queue, need) {
  if (!recognizer?.setPersonal) { toast('Önce kamerayı aç.'); return; }
  teach = { queue, need, got: [] };
  recognizer.set({ teach: true, split: false, mode: 'words' });
  teachStep();
}
function endTeach(done) {
  if (teach && done) toast('Öğrenildi. Artık bu işaretleri sana göre tanıyorum.');
  teach = null; $('teach').hidden = true;
  recognizer?.set({ teach: false, split: REC_OPTS.split ?? true, mode: S.mode });
}
function onTeachSample(d) {
  if (!teach) return;
  const cur = teach.queue[0];
  teach.got.push(Array.from(d.e, v => Math.round(v * 1e4) / 1e4));
  if (teach.got.length >= teach.need) {
    mine = mine.filter(m => m.label !== cur.label).concat(teach.got.map(e => ({ label: cur.label, e })));
    saveMine(); teach.queue.shift(); teach.got = [];
  }
  teachStep();
}
$('teachSkip').onclick = () => { if (!teach) return; teach.queue.shift(); teach.got = []; teachStep(); };
$('teachStop').onclick = () => endTeach(false);
$('mineBtn').onclick = () => { renderMine(); $('mineDlg').showModal(); };
$('mineList').onclick = e => { const l = e.target.closest('[data-del]')?.dataset.del; if (l == null) return; mine = mine.filter(m => m.label !== l); saveMine(); renderMine(); };
$('mineDlg').addEventListener('close', () => {
  const v = $('mineDlg').returnValue; $('mineDlg').returnValue = '';
  if (v === 'teach') { const w = $('mineWord').value.trim(); $('mineWord').value = ''; if (w) startTeach([{ label: glossFor(w) }], 3); }
  else if (v === 'calib') startTeach(CALIB.map(label => ({ label })), 1);
});

$('settingsBtn').onclick = () => {
  $('setVoice').innerHTML = PERSONAS.map(p => `<option value="${p.id}" ${p.id === S.voice ? 'selected' : ''}>${p.label}</option>`).join('');
  $('setName').value = S.name; $('setNames').value = S.names; $('setHold').value = S.hold; $('setGap').value = S.gap;
  $('setSpeakMode').value = S.speakMode; $('setAuto').checked = S.autocorrect; $('setSkel').checked = S.skel;
  $('setCorner').value = S.corner; $('setText').value = S.text; $('setPerf').value = S.perf;
  fillOutputs();
  $('settingsDlg').showModal();
};
$('settingsDlg').addEventListener('input', () => {
  Object.assign(S, { voice: $('setVoice').value, name: $('setName').value.trim(), names: $('setNames').value, hold: +$('setHold').value, gap: +$('setGap').value, speakMode: $('setSpeakMode').value, autocorrect: $('setAuto').checked, skel: $('setSkel').checked, corner: $('setCorner').value, text: +$('setText').value, perf: $('setPerf').value, sink: $('setSink').value });
  save(); applyLiveSettings();
});

// ======================================================================
// BOOT
// ======================================================================
if ('serviceWorker' in navigator && !TEST && location.protocol !== 'file:') {
  // a returning visitor with an older version: reload once when the new version takes over, so old and new code never mix
  const hadController = !!navigator.serviceWorker.controller; let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
  const register = () => navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
  // first visit: let the app download what it needs first, then the offline copy fills from the browser cache (cheap)
  if (hadController) register();
  else { const w = setInterval(() => { if (SV.ready) { clearInterval(w); setTimeout(register, 3000); } }, 1000); setTimeout(() => { clearInterval(w); register(); }, 60000); }
}
// browsers allow sound only after a user gesture: unlock the voice on the first tap/click/key anywhere
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => speaker.unlock(), { once: true, capture: true });
if (TEST) { $('setup').hidden = true; start({ kind: params.get('src') === 'file' ? 'file' : 'camera' }); }
else if (params.has('basla') || (params.has('yeni') && S.voice)) {   // came from the start page: choices are made, go straight to the camera
  $('setup').hidden = true; start({ kind: 'camera' });
}
else { $('setup').hidden = false; renderSetup(); stopTrace = startTrace(document.body); }

// ======================================================================
// "DENE": random sign/letter challenges with a real demo, for people trying it for the first time
// ======================================================================
let practice = null;
function setPractice(on) {
  practice ||= new Practice($('practice'));
  $('practiceBtn').setAttribute('aria-pressed', String(on));
  if (on) { S.skel = true; applyLiveSettings?.(); practice.start(); } else practice.stop();
}
function celebrate() { log('practice', { score: practice.score }); }
if ($('practiceBtn')) $('practiceBtn').onclick = () => setPractice($('practiceBtn').getAttribute('aria-pressed') !== 'true');
SV.practice = () => practice;
if (params.has('dene')) { const w = setInterval(() => { if (SV.ready) { clearInterval(w); setPractice(true); } }, 300); }
