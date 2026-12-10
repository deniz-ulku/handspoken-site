// Start page. The film is a Cycles render of a hand driven by real tracked signing (AUTSL test signers: SEN, then NASIL).
// The corner caption is not scripted: the app's own word model reads the same two recordings, in this browser.
import { Model } from '../../../web/js/nn.js';
import { startTrace } from '../../../web/js/trace.js';
import { FeatureStream, buildWindow, mirrorWindow } from '../../../web/js/wordseq.js';
import { composeTR, SIGNS } from '../../../web/js/tr.js';

const $ = id => document.getElementById(id);
const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
const T = 24, FPS = 30;
// film timeline (frames): see tools/render/prep_track.py  — SEN src 6..35, blend 9, NASIL src 14..29, hold 14
const SEN = { src0: 6, f0: 0, f1: 29 }, NAS = { src0: 14, f0: 39, f1: 54 }, END = 55;
const word = g => SIGNS[g]?.[0] ?? g;
const pct = new Intl.NumberFormat('tr-TR', { style: 'percent', maximumFractionDigits: 0 });

import { mountOnboard } from '../../../web/js/onboard.js';
const audio = new Audio(); audio.preload = 'none';
const ogg = !!audio.canPlayType('audio/ogg; codecs=opus');
const play = v => new Promise(res => { audio.src = `audio/${v}_02.${ogg ? 'ogg' : 'mp3'}`; audio.onended = audio.onerror = res; audio.play().catch(res); });
const APP = '../../../web/index.html';
mountOnboard($('ob'), { kind: 'start', play, go: a => { location.href = APP + ({ camera: '?basla=1', call: '?yeni=1', try: '?basla=1&dene=1' })[a]; } });

// ------------------------------------------------------------------ the film + its caption
const stage = document.querySelector('.stage'), film = $('film'), cap = $('cap'), capLive = $('capLive'), capText = $('capText'), replay = $('replay');
const meta = { set textContent(_) {} }, list = $('readList'), read$ = $('read');
let reads = null;                                   // filled once the models are loaded
function show(live, text, done = false) {
  const words = t => t.split(' ').map((w, i) => `<span class="word" style="animation-delay:${i * 60}ms">${w}</span>`).join(' ');
  capLive.textContent = live || ''; capText.innerHTML = text ? (done ? `<span class="done">${words(text)}</span>` : words(text)) : '';
  cap.classList.toggle('on', !!(live || text));
}
let lastKey = '';
function frame() {
  const f = film.dataset.still ? END : Math.round(film.currentTime * FPS);
  let key, live = '', text = '', done = false, m = '';
  if (!reads) { key = 'wait'; }
  else if (f < SEN.f1 - 8) { key = 's'; m = 'Kelime modeli okuyor…'; }
  else if (f < NAS.f0 + 4) { key = 'S'; text = word(reads.sen.final.g); m = `Kelime modeli · ${word(reads.sen.final.g)} ${pct.format(reads.sen.final.p)}`; }
  else if (f < NAS.f1 - 2) { key = 'n'; text = word(reads.sen.final.g); m = 'Kelime modeli okuyor…'; }
  else if (f < END) { key = 'N'; text = `${word(reads.sen.final.g)} ${word(reads.nasil.final.g)}`; m = `Kelime modeli · ${word(reads.nasil.final.g)} ${pct.format(reads.nasil.final.p)}`; }
  else { key = 'E'; text = reads.sentence; done = true; m = `${word('sen').toUpperCase()} ${word('nasil').toUpperCase()} → Türkçe cümle`; }
  if (key !== lastKey) { lastKey = key; show(live, text, done); meta.textContent = m; }
}
let sigs = null, lastRead = '';
function live() {   // per film frame: the word model's top-3 reading so far
  if (!sigs || !reads) return;
  const f = film.dataset.still ? END : Math.round(film.currentTime * FPS), nas = f >= NAS.f0;
  const v = nas ? sigs.nasil : sigs.sen, seg = nas ? NAS : SEN, r = (nas ? reads.nasil : reads.sen);
  const x = r.at(f); read$.dataset.s = nas ? 'nasil' : 'sen';
  const key = x ? x.top.map(t => t.g + Math.round(t.p * 100)).join() : '-';
  if (key === lastRead) return; lastRead = key;
  list.innerHTML = x ? x.top.map((t, i) => `<li class="${i ? '' : 'top'}"><span>${word(t.g)}</span><i style="--p:${t.p.toFixed(3)}"></i><b>${pct.format(t.p)}</b></li>`).join('') : '<li class="read__wait">El bekleniyor</li>';
}
function loop() { frame(); live(); if (!film.paused && !film.ended) requestAnimationFrame(loop); }
film.addEventListener('play', () => { replay.hidden = true; stage.classList.remove('held'); requestAnimationFrame(loop); });
film.addEventListener('ended', () => { frame(); live(); replay.hidden = false; stage.classList.add('held'); });
replay.onclick = () => { delete film.dataset.still; film.preload = 'auto'; film.currentTime = 0; lastKey = ''; film.play(); };
if (REDUCE) { film.preload = 'none'; film.poster = 'media/hands-last.jpg'; film.dataset.still = '1'; replay.hidden = false; }
else film.play().catch(() => { replay.hidden = false; });

// ------------------------------------------------------------------ real reading of the two recordings
function featurize(v) {
  const fs = new FeatureStream();
  return v.t.map((t, i) => {
    const hands = []; for (let k = 0; k < 2; k++) if (v.hpres[i][k] > 0) hands.push({ lm: v.hands[i][k], label: v.hlab[i][k] });
    const r = fs.push(hands, v.pose?.[i]); return { t, f: r.f, active: r.active };
  });
}
function read(wm, fr, k) {
  const act = fr.slice(0, k + 1).filter(f => f.active);
  if (act.length < 4) return null;
  const t0 = act[0].t - 0.1, t1 = act.at(-1).t + 0.1, w = fr.slice(0, k + 1).filter(f => f.t >= t0 && f.t <= t1);
  const x = buildWindow(w, w[0].t, w.at(-1).t, T);
  const a = wm.predict(x, T), b = wm.predict(mirrorWindow(x, T), T);
  const p = a.map((v, i) => (v + b[i]) / 2), idx = [...p.keys()].sort((m, n) => p[n] - p[m]);
  return { top: idx.slice(0, 3).map(i => ({ g: wm.labels[i], p: p[i] })), g: wm.labels[idx[0]], p: p[idx[0]], sure: p[idx[0]] >= 0.35 && p[idx[0]] - p[idx[1]] >= 0.1 };
}
function reader(wm, v, seg) {
  const fr = featurize(v), byK = fr.map((_, k) => read(wm, fr, k)), final = byK.at(-1);
  return { final, at(f) {                           // film frame -> source time -> reading of everything seen so far
    const ts = (seg.src0 + (f - seg.f0)) / FPS;
    let k = 0; while (k < v.t.length - 1 && v.t[k + 1] <= ts) k++;
    return byK[k];
  } };
}
try {
  const [signs, wm] = await Promise.all([fetch('data/signs.json').then(r => r.json()), Model.load('../../../web/models/words_tr_full.json')]);
  reads = { sen: reader(wm, signs.sen, SEN), nasil: reader(wm, signs.nasil, NAS) };
  reads.sentence = composeTR([reads.sen.final.g, reads.nasil.final.g].map(g => ({ type: 'word', gloss: g })));
  sigs = signs; lastKey = ''; frame(); live();
} catch (e) { console.warn('reading unavailable', e); }

// The frame never moves: only the rendered hand inside it does (owner, 2026-12-10).
stage.addEventListener('animationend', e => { if (e.animationName === 'stageIn') stage.classList.remove('rise'); });

// While the visitor reads and picks a voice, download the app's recognition files in the background
// (the app's offline cache), so opening the camera is near-instant.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  addEventListener('load', () => setTimeout(() => navigator.serviceWorker.register('../../../web/sw.js', { scope: '../../../web/', updateViaCache: 'none' }).catch(() => {}), 1200));
}

startTrace(document.body);
