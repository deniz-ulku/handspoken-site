// Offline Turkish neural voice (Ahenk Cep, CC-BY-4.0, designed synthetic voice) running in a worker.
// Everything is served by this app: onnxruntime-web (vendor/ort), the engine and Turkish text front-end
// (vendor/ahenk, Apache-2.0) and the model (models/tts/ahenk). No internet needed after the first visit.
// in:  {type:'init', base, variant}            out: {type:'ready', ms, sampleRate} | {type:'error', message}
// in:  {type:'say', id, text, style, steps, speed, seed}   out: {type:'audio', id, audio, sampleRate, ms}
import * as ort from '../vendor/ort/ort.wasm.min.mjs';
import { CepEngine, variantFiles } from '../vendor/ahenk/engine.js';
import { prepare } from '../vendor/ahenk/front-native.js';

let engine = null, ready = null, sampleRate = 48000;
const post = (m, t) => self.postMessage(m, t || []);

async function init({ base, variant = 'int8' }) {
  const t0 = performance.now();
  ort.env.wasm.wasmPaths = new URL('../vendor/ort/', import.meta.url).href;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, self.navigator.hardwareConcurrency || 2) : 1;
  const manifest = await (await fetch(new URL('ahenk-cep.json', base))).json();
  sampleRate = manifest.sample_rate;
  const files = variantFiles(manifest, variant);
  const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3 };
  const sessions = {};
  for (const f of files) {
    const buf = new Uint8Array(await (await fetch(new URL(f.file, base))).arrayBuffer());
    sessions[f.graph] = await ort.InferenceSession.create(buf, opts);
  }
  engine = new CepEngine(ort, sessions, manifest, (text, speed) => prepare(text, speed, manifest.vocab));
  await engine.say('Merhaba.', { steps: 2 });  // warm-up
  post({ type: 'ready', ms: performance.now() - t0, sampleRate });
}

async function say({ id, text, style = 'neutral', steps = 10, speed = 1, seed = 0 }) {
  await ready;
  const t0 = performance.now();
  const out = await engine.say(text, { style, steps, cfg: 2.0, speed, seed });
  post({ type: 'audio', id, audio: out.audio, sampleRate: out.sampleRate, ms: performance.now() - t0 }, [out.audio.buffer]);
}

self.onmessage = ({ data }) => {
  if (data.type === 'init') { ready = init(data); ready.catch(e => post({ type: 'error', message: String(e?.message || e) })); }
  else if (data.type === 'say') say(data).catch(e => post({ type: 'error', id: data.id, message: String(e?.message || e) }));
};
