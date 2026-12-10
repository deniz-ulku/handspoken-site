// Live captions of what other people say (call audio or the room), with speaker names.
import { SpeakerTracker, VoicePrint } from './speakers.js';

const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

export class Captions {
  constructor({ onLine, onStatus = () => {} }) {
    this.onLine = onLine; this.onStatus = onStatus;
    this.tracker = new SpeakerTracker();
    this.running = false; this.rec = null; this.stream = null; this.vp = null; this.timer = null; this.lang = 'en-US';
    this.interimEl = null; this.interim = '';
  }
  static supported() { return !!SR; }

  async listInputs() {
    try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput'); } catch { return []; }
  }

  /** source: {kind:'mic', deviceId} | {kind:'share'} */
  async start(source, lang) {
    this.stop();
    this.lang = lang || this.lang;
    if (!SR) { this.onStatus('Canlı altyazı için Chrome, Edge veya Safari gerekiyor.', 'error'); return false; }
    try {
      if (source.kind === 'share') {
        this.stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        this.stream.getVideoTracks().forEach(t => t.stop());
        if (!this.stream.getAudioTracks().length) { this.onStatus('Ses paylaşılmadı. Sekmeyi veya ekranı seçip "Sesi paylaş" kutusunu işaretleyin.', 'error'); return false; }
      } else {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: source.deviceId ? { exact: source.deviceId } : undefined, echoCancellation: false, noiseSuppression: true } });
      }
    } catch (e) { this.onStatus('Ses erişimi engellendi: ' + e.message, 'error'); return false; }
    const track = this.stream.getAudioTracks()[0];
    // voice fingerprints for "who is speaking"
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const an = ctx.createAnalyser(); an.fftSize = 2048;
      ctx.createMediaStreamSource(this.stream).connect(an);
      this.ctx = ctx; this.vp = new VoicePrint(an);
      this.timer = setInterval(() => this.vp.tick(), 40);
    } catch (e) { console.warn('voiceprint off', e); }
    this.running = true;
    await this.startRecognition(track, source);
    return true;
  }

  async startRecognition(track, source) {
    const rec = new SR();
    rec.lang = this.lang; rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 1;
    let local = false;
    // On-device recognition (works offline) where the browser offers it
    try {
      if (SR.available) {
        const st = await SR.available({ langs: [this.lang], processLocally: true });
        if (st === 'downloadable' || st === 'downloading') { this.onStatus('Altyazı için çevrimdışı konuşma paketi indiriliyor'); await SR.install({ langs: [this.lang], processLocally: true }); }
        if (st !== 'unavailable') { rec.processLocally = true; local = true; }
      }
    } catch { /* fall back to default engine */ }
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]; const text = r[0].transcript.trim();
        if (!text) continue;
        if (r.isFinal) this.addLine(text, this.vp ? this.vp.take() : null);
        else this.onLine({ interim: true, text });
      }
    };
    rec.onerror = (e) => { if (e.error !== 'no-speech' && e.error !== 'aborted') this.onStatus('Altyazı: ' + e.error, 'error'); };
    rec.onend = () => { if (this.running && this.rec === rec) setTimeout(() => { try { this.startRec(rec, track); } catch { } }, 250); };
    this.rec = rec;
    const usedTrack = this.startRec(rec, track);
    const where = source.kind === 'share' ? 'paylaşılan ses' : 'seçilen mikrofon';
    this.onStatus(`Altyazı açık: ${where} (${local ? 'bu cihazda' : 'tarayıcının konuşma hizmeti'}${usedTrack || source.kind !== 'share' ? '' : '; bu tarayıcı yalnızca varsayılan mikrofonu yazıya dökebiliyor'})`);
  }
  startRec(rec, track) {
    try { rec.start(track); return true; } catch (e) { if (e.name === 'InvalidStateError') return true; }
    rec.start(); return false;
  }

  addLine(text, emb) {
    const sp = this.tracker.assign(emb, text);
    this.onLine({ interim: false, text, speaker: sp });
  }

  stop() {
    this.running = false;
    try { this.rec?.abort(); } catch { }
    this.rec = null;
    clearInterval(this.timer);
    this.stream?.getTracks().forEach(t => t.stop()); this.stream = null;
    this.ctx?.close().catch(() => {}); this.ctx = null;
  }
}
