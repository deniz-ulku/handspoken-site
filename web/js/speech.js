// Text-to-speech with 2 voices (woman, man).
// Turkish: built-in neural voice (Ahenk Cep, runs offline in a worker) + persona DSP (voicefx.js).
// Fallback: the device's own speechSynthesis voices with pitch/rate.
// Output can go to any audio device; default is the speakers.
import { applyPersona, VOICE_RECIPES } from './voicefx.js';

export const PERSONAS = [
  { id: 'woman', label: 'Kadın', age: 'Adult', gender: 'f', pitch: 1.05, rate: 1.0 },
  { id: 'man', label: 'Erkek', age: 'Adult', gender: 'm', pitch: 0.95, rate: 1.0 },
];
/** voices removed in 2026-12 (child/older) map to the adult voice of the same gender */
export const personaIdOf = id => ({ girl: 'woman', olderwoman: 'woman', boy: 'man', olderman: 'man' })[id] || (PERSONAS.some(p => p.id === id) ? id : 'woman');

const FEMALE = /female|woman|zira|aria|jenny|emel|seda|yelda|samantha|karen|moira|tessa|victoria|susan|hazel|helena|elsa|paulina|maria|irina|sabina|laura|monica|paola|luciana|joana|amelie|anna|alice|ellen|fiona|sara|nora|ioana|carmit|denise|vivienne|ewa|catherine|natasha|clara|elena|isabela|francisca|dalia|aiko|ava|allison|serena|kate/i;
const MALE = /\bmale\b|\bman\b|david|mark|george|james|richard|tolga|ahmet|alex|daniel|fred|thomas|jorge|juan|diego|luca|felipe|henri|paul|pablo|raul|stefan|ravi|pavel|maxim|yuri|tarik|guy|ryan|brian|eric|jacob|christopher|conrad|antonio|aaron|arthur|oliver/i;
export function voiceGender(v) {
  const n = v.name;
  if (/female/i.test(n)) return 'f';
  if (/\bmale\b/i.test(n)) return 'm';
  if (FEMALE.test(n)) return 'f';
  if (MALE.test(n)) return 'm';
  return '?';
}

/** Ahenk Cep in a worker */
class NeuralVoice {
  constructor() { this.worker = null; this.ready = null; this.n = 0; this.wait = new Map(); this.ok = null; this.cache = new Map(); }
  init() {
    if (this.ready) return this.ready;
    this.ready = new Promise((res, rej) => {
      try {
        const wurl = new URL('./tts_worker.js', import.meta.url);
        try { this.worker = new Worker(wurl, { type: 'module' }); }
        catch { this.worker = new Worker(URL.createObjectURL(new Blob([`import '${wurl.href}';`], { type: 'text/javascript' })), { type: 'module' }); }
      } catch (e) { return rej(e); }
      const fail = setTimeout(() => rej(new Error('voice load timeout')), 60000);
      this.worker.onmessage = ({ data }) => {
        if (data.type === 'ready') { clearTimeout(fail); this.ok = true; this.sampleRate = data.sampleRate; res(data); }
        else if (data.type === 'audio') { this.wait.get(data.id)?.res(data); this.wait.delete(data.id); }
        else if (data.type === 'error') {
          if (data.id != null && this.wait.has(data.id)) { this.wait.get(data.id).rej(new Error(data.message)); this.wait.delete(data.id); }
          else { clearTimeout(fail); rej(new Error(data.message)); }
        }
      };
      this.worker.onerror = e => { clearTimeout(fail); rej(new Error(e.message || 'voice worker failed')); };
      this.worker.postMessage({ type: 'init', base: new URL('../models/tts/ahenk/', import.meta.url).href, variant: 'int8' });
    });
    this.ready.catch(() => { this.ok = false; });
    return this.ready;
  }
  async synth(text, persona) {
    const key = persona + '|' + text;
    if (this.cache.has(key)) return this.cache.get(key);
    await this.init();
    const id = ++this.n;
    const r = VOICE_RECIPES[persona] || VOICE_RECIPES.woman;
    const p = new Promise((res, rej) => this.wait.set(id, { res, rej }));
    this.worker.postMessage({ type: 'say', id, text, steps: 10, speed: r.speed });
    const a = await p;
    const out = { audio: applyPersona(a.audio, a.sampleRate, persona), sampleRate: a.sampleRate };
    if (text.length < 80) { this.cache.set(key, out); if (this.cache.size > 60) this.cache.delete(this.cache.keys().next().value); }
    return out;
  }
}

export class Speaker {
  constructor() {
    this.synth = typeof speechSynthesis !== 'undefined' ? speechSynthesis : null;
    this.voices = []; this.lang = 'tr-TR'; this.persona = PERSONAS[0]; this.volume = 1; this.muted = false;
    this.neural = new NeuralVoice(); this.useNeural = true;
    this.ctx = null; this.sinkId = ''; this.current = null; this.queue = Promise.resolve(); this.gen = 0;
    this.ready = this.loadVoices();          // the neural voice loads later (warm), so it never slows down recognition
    this.listeners = [];
  }
  /** start loading the offline neural voice (call once recognition is running) */
  warm() { return this.neural.init().catch(e => console.warn('neural voice unavailable', e));
    this.listeners = [];
  }
  onSpeak(fn) { this.listeners.push(fn); }
  loadVoices() {
    return new Promise(res => {
      if (!this.synth) return res([]);
      const got = () => { this.voices = this.synth.getVoices(); if (this.voices.length) res(this.voices); };
      got();
      if (!this.voices.length) { this.synth.addEventListener?.('voiceschanged', got); setTimeout(() => { got(); res(this.voices); }, 1500); }
    });
  }
  set(lang, personaId) {
    if (lang) this.lang = lang;
    if (personaId) this.persona = PERSONAS.find(p => p.id === personaIdOf(personaId)) || this.persona;
  }
  /** call from a click: browsers only allow sound after a user gesture */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;   // webkit prefix: Safari before 14.1
      if (!AC) return;
      try { this.ctx = new AC({ latencyHint: 'interactive' }); } catch { try { this.ctx = new AC(); } catch { return; } }
      if (this.sinkId) this.setOutput(this.sinkId);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }
  /** route the voice to an output device. '' = default (speakers) */
  async setOutput(deviceId) {
    this.sinkId = deviceId || '';
    if (this.ctx?.setSinkId) { try { await this.ctx.setSinkId(this.sinkId); return true; } catch (e) { console.warn('setSinkId', e); return false; } }
    return false;
  }
  static async outputs() {
    try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput'); } catch { return []; }
  }
  /** every voice goes through this bus: speakers (local) and, during a built-in call, the outgoing audio track */
  get bus() {
    this.unlock();
    if (!this._bus) { this._bus = this.ctx.createGain(); this._local = this.ctx.createGain(); this._bus.connect(this._local).connect(this.ctx.destination); }
    return this._bus;
  }
  /** one outgoing call track = microphone + this voice */
  callStream(mic) {
    this.unlock();
    const dest = this.ctx.createMediaStreamDestination();
    if (mic) this.ctx.createMediaStreamSource(mic).connect(dest);
    this.bus.connect(dest); this._callDest = dest;
    return dest.stream;
  }
  endCall() { if (this._callDest) { try { this._bus.disconnect(this._callDest); } catch { } this._callDest = null; } this.localPlayback = true; }
  set localPlayback(on) { this.bus; this._local.gain.value = on ? 1 : 0; }
  get canPickOutput() { return typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype; }
  pickVoice() {
    const lang = this.lang.toLowerCase(), base = lang.split('-')[0];
    const cands = this.voices.filter(v => v.lang.toLowerCase().replace('_', '-').startsWith(base));
    if (!cands.length) return { voice: null, genderMatch: false };
    const score = v => (voiceGender(v) === this.persona.gender ? 4 : voiceGender(v) === '?' ? 1 : 0) + (v.localService ? 2 : 0) + (v.lang.toLowerCase().replace('_', '-') === lang ? 1 : 0);
    cands.sort((a, b) => score(b) - score(a));
    return { voice: cands[0], genderMatch: voiceGender(cands[0]) === this.persona.gender };
  }
  describe() {
    if (this.useNeural && this.neural.ok) return 'Ahenk Cep yapay Türkçe ses, bu cihazda çalışır (internet gerekmez)';
    const { voice, genderMatch } = this.pickVoice();
    return voice ? `${voice.name}${voice.localService ? '' : ' (internet gerekir)'}${genderMatch ? '' : ' (perde ayarlı)'}` : 'Bu cihazda Türkçe ses yok';
  }
  stop() {
    this.gen++;
    try { this.current?.stop(); } catch { /* already stopped */ }
    this.current = null;
    this.synth?.cancel();
  }
  speak(text, { interrupt = false } = {}) {
    for (const f of this.listeners) f(text);
    if (this.muted || !text) return Promise.resolve();
    if (interrupt) this.stop();
    const gen = this.gen;
    const job = async () => {
      if (gen !== this.gen) return;
      if (this.useNeural && this.neural.ok !== false) {
        try { await this.playNeural(text, gen); return; } catch (e) { console.warn('neural voice failed, using system voice', e); }
      }
      await this.playSystem(text);
    };
    this.queue = this.queue.then(job, job);
    return this.queue;
  }
  async playNeural(text, gen) {
    const { audio, sampleRate } = await this.neural.synth(text, this.persona.id);
    if (gen !== this.gen) return;
    this.unlock();
    const buf = this.ctx.createBuffer(1, audio.length, sampleRate);
    buf.getChannelData(0).set(audio);   // (copyToChannel is missing on old Safari)
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const g = this.ctx.createGain(); g.gain.value = this.volume;
    src.connect(g).connect(this.bus);
    this.current = src;
    SPOKEN.push({ text, persona: this.persona.id, dur: audio.length / sampleRate });
    await new Promise(res => { src.onended = res; src.start(); });
    if (this.current === src) this.current = null;
  }
  playSystem(text) {
    if (!this.synth) return Promise.resolve();
    const u = new SpeechSynthesisUtterance(text);
    const { voice, genderMatch } = this.pickVoice();
    if (voice) u.voice = voice;
    u.lang = voice?.lang || this.lang;
    let pitch = this.persona.pitch;
    if (voice && !genderMatch) pitch *= this.persona.gender === 'f' ? 1.25 : 0.8;
    u.pitch = Math.max(0, Math.min(2, pitch));
    u.rate = this.persona.rate; u.volume = this.volume;
    return new Promise(res => { u.onend = u.onerror = () => res(); this.synth.speak(u); });
  }
}
/** what was actually played (tests read this) */
export const SPOKEN = [];
