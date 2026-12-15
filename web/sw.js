// Offline support: everything the app needs is cached on first visit.
const VERSION = 'handspoken-tr-v45';
const ASSETS = [
  'vendor/mediapipe/vision_bundle.mjs', 'vendor/mediapipe/wasm/vision_wasm_internal.js', 'vendor/mediapipe/wasm/vision_wasm_internal.wasm', 'models/hand_landmarker.task',
  'models/pose_landmarker_lite.task', 'models/tid_letters.json', 'models/words_tr_js.json', './',
  'index.html', 'manifest.webmanifest', 'css/app.css', 'css/onboard.css', 'js/app.js', 'js/onboard.js', 'media/entry.jpg',
  'js/vision.js', 'js/nn.js', 'js/features.js', 'js/wordseq.js',
  'js/recognizer.js', 'js/recognizer_client.js', 'js/recognizer_worker.js', 'js/composer.js', 'js/speller.js', 'js/speller_tr.js',
  'js/tr.js', 'js/speech.js', 'js/voicefx.js', 'js/tts_worker.js',
  'js/captions.js', 'js/speakers.js', 'js/output.js', 'js/practice.js', 'js/smooth.js', 'js/pose_worker.js', 'js/trace.js', 'js/camwatch.js',
  'js/virtual_devices.js', 'js/i18n.js', 'js/call.js', 'data/words_tr.txt',
  'data/practice.json', 'data/names_tr.txt', 'icons/icon.svg', 'icons/icon-192.png',
  'icons/icon-512.png', 'fonts/geist-latin.woff2', 'fonts/geist-latin-ext.woff2', 'fonts/instrumentserif-italic-400-latin.woff2',
  'fonts/instrumentserif-italic-400-latin-ext.woff2',
];
// Code and pages: network first (always the newest version when online, cache when offline).
// Big immutable files (models, wasm, voice, data): cache first. Installs revalidate every file (no-cache) so a new version
// is never mixed with old files, while unchanged files already in the browser cache cost only a 304.
// The offline voice (20 files, ~27 MB) is NOT precached: it is cached when the app loads it after recognition.
const BIG = /\.(task|wasm|onnx|bin|json|txt|data|tflite|ogg|mp3|mp4|webm|woff2|png|jpg)$/i;
// install in priority order: the app shell, then hand tracking (the points), then body + sign models, then the rest
const PRIORITY = [/vendor\/mediapipe\/wasm\/vision_wasm_internal\.wasm$/, /hand_landmarker\.task$/, /pose_landmarker/, /models\/.*\.json$/];
self.addEventListener('install', e => {
  const rank = a => { const i = PRIORITY.findIndex(r => r.test(a)); return i < 0 ? (BIG.test(a) ? 9 : -1) : i; };
  const groups = [...new Set(ASSETS.map(rank))].sort((x, y) => x - y).map(r => ASSETS.filter(a => rank(a) === r));
  e.waitUntil(caches.open(VERSION).then(async c => {
    const share = [0.02, 0.3, 0.75, 0.95, 1];       // rough share of download time done after each group
    for (let k = 0; k < groups.length; k++) {
      await Promise.all(groups[k].map(a => fetch(new Request(a, { cache: 'no-cache' }))
        .then(r => r.ok ? c.put(a, r) : null).catch(() => console.warn('not cached', a))));
      const f = share[Math.min(k, share.length - 1)];
      (await self.clients.matchAll({ includeUncontrolled: true })).forEach(cl => cl.postMessage({ type: 'sw-progress', f }));
    }
  }).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
const save = (req, r) => { if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(req, copy)); } return r; };
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (BIG.test(u.pathname)) {
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(r => save(e.request, r))));
  } else {
    e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => save(e.request, r))
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(hit => hit || Response.error())));
  }
});
