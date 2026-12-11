// MediaPipe hand + pose tracking, fully local (models + wasm are bundled with the app).
import { FilesetResolver, HandLandmarker, PoseLandmarker } from '../vendor/mediapipe/vision_bundle.mjs';

const base = new URL('..', import.meta.url).href;

export class Vision {
  constructor() { this.hand = null; this.pose = null; this.lastTs = -1; this.frame = 0; this.poseEvery = 1; this.lastPose = null; this.delegate = 'GPU'; this.zoomN = 0; }

  /** Resolves as soon as HAND tracking works (points can be drawn). Body tracking finishes in the background:
   *  await this.poseReady for it. onProgress(fraction 0..1) covers the downloads up to the hand points. */
  async init({ usePose = true, preferGPU = true, handConf = 0.4, zoom = false, zoomConf = 0.15, handModel = 'models/hand_landmarker.task', poseWorker = false, onStatus = () => {}, onProgress = () => {} } = {}) {
    onStatus('El takibi yükleniyor');
    // download in priority order: tracker engine + hand model first (needed for the points), body model alongside
    // bytes counted are decompressed: the engine is 14.9 MB unpacked but ~4.1 MB on the wire, the hand model 7.8 MB both ways
    const got = { wasm: 0, hand: 0 };
    const handSize = handModel.includes('lite') ? 4.4e6 : 7.8e6;
    const report = () => onProgress(Math.min(0.99, 0.35 * Math.min(1, got.wasm / 14.9e6) + 0.65 * Math.min(1, got.hand / handSize)));
    const wasmP = download(base + 'vendor/mediapipe/wasm/vision_wasm_internal.wasm', n => { got.wasm = n; report(); });
    const handP = download(base + handModel, n => { got.hand = n; report(); });
    const poseP = usePose ? handP.then(() => download(base + 'models/pose_landmarker_lite.task')).catch(() => null) : null;
    await wasmP.catch(() => null);                     // now in the browser cache: the loader below reuses it
    const fileset = await FilesetResolver.forVisionTasks(base + 'vendor/mediapipe/wasm');
    const handBuf = await handP.catch(() => null);
    const asset = (buf, path) => buf ? { modelAssetBuffer: buf } : { modelAssetPath: base + path };
    const mkHand = delegate => HandLandmarker.createFromOptions(fileset, {
      baseOptions: { ...asset(handBuf, handModel), delegate },
      runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: handConf, minHandPresenceConfidence: handConf, minTrackingConfidence: handConf,
    });
    const mkPose = (delegate, buf) => PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { ...asset(buf, 'models/pose_landmarker_lite.task'), delegate },
      runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: 0.4, minTrackingConfidence: 0.4,
    });
    let delegate = preferGPU ? 'GPU' : 'CPU';
    try { this.hand = await mkHand(delegate); }
    catch (e) { console.warn('GPU delegate failed, using CPU', e); delegate = 'CPU'; this.hand = await mkHand(delegate); }
    this.delegate = delegate; this.handModel = handModel;
    // first run compiles the GPU programs (~2 s on this PC, blocks the page): do it now on a picture of a hand, while
    // the loading bar shows, instead of freezing the live points later. A real hand makes the finger model run too.
    const warmP = warmImage().then(c => { this.warmImg = c; });
    this.mkHandD = mkHand; this.mkPoseD = mkPose;
    const inPage = buf => { this.poseBuf = buf; return mkPose(delegate, buf).catch(() => mkPose('CPU', buf)).then(async p => { await warmP; this.warm(p); this.pose = p; }); };
    this.poseReady = !usePose ? Promise.resolve()
      : poseP.then(buf => (poseWorker && buf ? this.startPoseWorker(buf, delegate).catch(e => { console.warn('pose worker failed, body tracking on the page', e); return inPage(buf); }) : inPage(buf)))
        .catch(e => console.warn('pose unavailable', e));
    await warmP; this.warm(this.hand);
    onProgress(1);
    // bad cameras: a small/dark/blurred hand the tracker misses is searched again in a zoomed crop around the body's
    // wrist (second tracker, single images). Loads in the background; costs time only on frames with a hand missing.
    this.mkZoom = dlg => HandLandmarker.createFromOptions(fileset, {
      baseOptions: { ...asset(dlg === delegate ? handBuf : null, handModel), delegate: dlg }, runningMode: 'IMAGE', numHands: 1,
      minHandDetectionConfidence: zoomConf, minHandPresenceConfidence: zoomConf,
    }).then(t => { try { if (this.warmImg) t.detect(this.warmImg); } catch { } const old = this.zoomTask; this.zoomTask = t; try { if (old && old !== t) old.close(); } catch { } }).catch(e => console.warn('zoom tracker unavailable', e));
    if (zoom) this.zoomReady = this.mkZoom(delegate);
    this.mkHandFrom = (buf, path) => HandLandmarker.createFromOptions(fileset, {
      baseOptions: { ...asset(buf, path), delegate: this.delegate }, runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: handConf, minHandPresenceConfidence: handConf, minTrackingConfidence: handConf,
    });

  }

  /** Some phones' GPUs (seen on a Galaxy Z Fold 7) run the trackers but return nothing or wrong points. Check once,
   *  in the background: track the built-in hand picture on the GPU and on the CPU; if the GPU misses the hand or puts
   *  it somewhere else, move hand AND body tracking to the CPU. Returns 'gpu-ok' | 'cpu' | 'skip'. */
  async selfTest() {
    if (this.delegate !== 'GPU' || !this.warmImg || !this.mkHandD) return (this.selfTestResult = 'skip');
    const g = this.hand.detectForVideo(this.warmImg, ++this.lastTs);
    // the CPU is several times slower than a GPU: the light hand model keeps phones near real time there
    const lite = 'models/hand_landmarker_lite.task', dlg = this.delegate;
    this.delegate = 'CPU'; const cpu = await this.mkHandFrom(null, lite); this.delegate = dlg;
    const c = cpu.detectForVideo(this.warmImg, 1);
    if (!c.landmarks.length) { cpu.close(); return (this.selfTestResult = 'skip'); }      // picture not usable here
    const off = g.landmarks.length ? c.landmarks[0].reduce((s, p, i) => s + Math.abs(p.x - g.landmarks[0][i].x) + Math.abs(p.y - g.landmarks[0][i].y), 0) / 21 : 1;
    this.selfTestOff = +off.toFixed(4);
    if (!this.simGpuBad && off < 0.04) { cpu.close(); return (this.selfTestResult = 'gpu-ok'); }
    const old = this.hand; this.hand = cpu; this.delegate = 'CPU'; this.handModel = lite; this.handViaCanvas = false; this.lastTs += 1;
    try { old.close(); } catch { }
    if (this.zoomTask) this.mkZoom?.('CPU');
    await this.poseReady;
    if (this.pose && this.poseBuf && this.mkPoseD) {                       // the body tracker shares the faulty GPU
      try { const p = await this.mkPoseD('CPU', this.poseBuf); this.warm(p); const op = this.pose; this.pose = p; try { op.close(); } catch { } }
      catch (e) { console.warn('pose on CPU failed', e); }
    }
    return (this.selfTestResult = 'cpu');
  }

  /** lower the hand tracker's confidence while running (bad camera: dark, blurry, small hands) */
  setHandConf(c) {
    try { this.hand?.setOptions({ minHandDetectionConfidence: c, minHandPresenceConfidence: c, minTrackingConfidence: c }); this.handConf = c; return true; }
    catch (e) { console.warn('setHandConf failed', e); return false; }
  }

  warm(task) {
    if (!this.warmImg || !task) return;
    try { task.detectForVideo(this.warmImg, ++this.lastTs); } catch (e) { console.warn('warm-up failed', e); }
  }

  /** Swap the hand tracking model while running (slow device => lite model). Tracking continues with the old model
   *  until the new one is ready. Resolves true when switched. */
  async switchHandModel(path) {
    if (this.switching || this.handModel === path || !this.mkHandFrom) return false;
    this.switching = true;
    try {
      const buf = await download(base + path);
      const h = await this.mkHandFrom(buf, path);
      const old = this.hand; this.hand = h; this.handModel = path; old?.close();
      return true;
    } catch (e) { console.warn('hand model switch failed', e); return false; }
    finally { this.switching = false; }
  }

  /** body tracking in a worker thread: runs in parallel with hand tracking (results arrive a frame later) */
  startPoseWorker(buf, delegate) {
    return new Promise((res, rej) => {
      const w = new Worker(new URL('./pose_worker.js', import.meta.url));
      const t = setTimeout(() => { w.terminate(); rej(new Error('pose worker timeout')); }, 30000);
      w.onerror = e => { clearTimeout(t); w.terminate(); rej(e.message || e); };
      w.onmessage = ({ data }) => {
        if (data.type === 'ready') { clearTimeout(t); this.poseW = w; this.poseWBusy = false; w.onerror = null; res(); }
        else if (data.type === 'error' && !this.poseW) { clearTimeout(t); w.terminate(); rej(data.msg); }
        else if (data.type === 'pose') {
          this.poseWBusy = false; this.poseWMs = data.ms;
          const a = this.aspect || 1;
          this.lastPoseRaw = data.lm ? data.lm.map(p => ({ x: p[0], y: p[1], z: p[2], visibility: p[3] })) : null;
          this.lastPose = data.lm ? data.lm.map(p => [p[0] * a, p[1], p[2] * a, p[3]]) : null;
        }
      };
      w.postMessage({ type: 'init', bundle: base + 'vendor/mediapipe/vision_bundle.mjs', wasm: base + 'vendor/mediapipe/wasm', buf, delegate });
    });
  }

  /** For each body wrist without a tracked hand: crop around where the hand is (beyond the wrist, along the forearm),
   *  enlarge it, find the hand there and map its points back to the full frame. Returns how many hands were added. */
  zoomHands(src, W, H, a, hands, P) {
    const sh = Math.hypot((P[11].x - P[12].x) * W, (P[11].y - P[12].y) * H);
    if (!(sh > 8)) return 0;
    const c = this.zoomCanvas ||= Object.assign(document.createElement('canvas'), { width: 224, height: 224 });
    const g = c.getContext('2d', { willReadFrequently: false });
    let added = 0;
    for (const [wi, ei] of [[15, 13], [16, 14]]) {
      if (hands.length >= 2) break;
      const wr = P[wi], el = P[ei];
      if ((wr.visibility ?? 1) < 0.3) continue;
      const cx = (wr.x + 0.35 * (wr.x - el.x)) * W, cy = (wr.y + 0.35 * (wr.y - el.y)) * H;
      if (cx < -0.1 * W || cx > 1.1 * W || cy < -0.1 * H || cy > 1.1 * H) continue;
      if (hands.some(h2 => Math.hypot(h2.raw[0].x * W - cx, h2.raw[0].y * H - cy) < 0.6 * sh)) continue;
      const S = Math.max(40, sh * (this.zoomScale || 1)), x0 = cx - S / 2, y0 = cy - S / 2;
      g.fillStyle = '#000'; g.fillRect(0, 0, 224, 224);
      g.drawImage(src, x0, y0, S, S, 0, 0, 224, 224);
      let r; try { r = this.zoomTask.detect(c); } catch { continue; }
      const lm = r.landmarks?.[0]; if (!lm) continue;
      const raw = lm.map(q => ({ x: (x0 + q.x * S) / W, y: (y0 + q.y * S) / H, z: q.z * S / W }));
      if (hands.some(h2 => Math.hypot((h2.raw[0].x - raw[0].x) * W, (h2.raw[0].y - raw[0].y) * H) < 0.4 * sh)) continue;
      hands.push({ lm: raw.map(q => [q.x * a, q.y, q.z * a]), raw, zoom: true,
        label: r.handednesses?.[0]?.[0]?.categoryName ?? r.handedness?.[0]?.[0]?.categoryName ?? '',
        score: r.handednesses?.[0]?.[0]?.score ?? 1 });
      added++;
    }
    return added;
  }

  /** Detect on a video/canvas/image element. Returns landmarks in square units (x,z scaled by w/h). */
  detect(src, tsMs) {
    if (tsMs <= this.lastTs) tsMs = this.lastTs + 1;
    this.lastTs = tsMs;
    const w = src.videoWidth || src.width, h = src.videoHeight || src.height;
    const a = w / h;
    const t0 = performance.now();
    let rh = this.hand.detectForVideo(this.handViaCanvas ? this.toCanvas(src, w, h) : src, tsMs);
    if (this.simFail > (this.fbStep || 0)) rh = { landmarks: [] };   // tests: ?nohand=N pretends the first N setups find no hands
    const hands = rh.landmarks.map((lm, k) => ({
      lm: lm.map(p => [p.x * a, p.y, p.z * a]),
      raw: lm,
      label: rh.handednesses?.[k]?.[0]?.categoryName ?? rh.handedness?.[k]?.[0]?.categoryName ?? '',
      score: rh.handednesses?.[k]?.[0]?.score ?? 1,
    }));
    const t1 = performance.now();
    let pose = this.lastPose, poseRaw = this.lastPoseRaw, poseMs = 0;
    this.aspect = a;
    if (this.poseW) {
      // hand the frame to the body thread (if it is free) and use its latest answer
      if (!this.poseWBusy && typeof createImageBitmap === 'function') {
        this.poseWBusy = true;
        createImageBitmap(src).then(bmp => this.poseW.postMessage({ type: 'frame', bmp, ts: tsMs }, [bmp]))
          .catch(() => { this.poseWBusy = false; });
      }
      poseMs = this.poseWMs || 0;
    } else if (this.pose && (this.frame % this.poseEvery === 0)) {
      const rp = this.pose.detectForVideo(src, tsMs);
      if (rp.landmarks.length) {
        poseRaw = rp.landmarks[0];
        pose = poseRaw.map(p => [p.x * a, p.y, p.z * a, p.visibility ?? 1]);
      } else { pose = null; poseRaw = null; }
      this.lastPose = pose; this.lastPoseRaw = poseRaw;
      poseMs = performance.now() - t1;
    }
    let zoomed = 0;
    if (this.zoomTask && hands.length < 2 && poseRaw && !this.zoomOff && !(this.simFail > (this.fbStep || 0))) {
      const z0 = performance.now();
      zoomed = this.zoomHands(src, w, h, a, hands, poseRaw);
      // a slow device: if the extra search costs more than ~25 ms on average, stop doing it (tracking speed comes first)
      this.zoomMs = 0.9 * (this.zoomMs ?? 0) + 0.1 * (performance.now() - z0);
      if (++this.zoomN > 30 && this.zoomMs > 25) { this.zoomOff = true; console.warn('wrist zoom off: too slow here', this.zoomMs.toFixed(1), 'ms'); }
    }
    this.frame++;
    return { hands, pose, poseRaw, w, h, ms: performance.now() - t0, handMs: t1 - t0, poseMs, zoomed };
  }

  /** Hands never found although the body shows raised arms (seen on some Android phones: the GPU tracker silently
   *  returns nothing for camera video). Step 1: give the tracker a canvas copy instead of the video element.
   *  Step 2: rebuild the hand tracker on the CPU. Returns the step taken, or null when nothing is left to try. */
  async handFallback() {
    const step = (this.fbStep || 0) + 1;
    if (step === 1) { this.handViaCanvas = true; this.fbStep = 1; return 'canvas'; }
    if (step === 2 && this.delegate === 'GPU' && this.mkHandFrom) {
      this.delegate = 'CPU';
      // the processor is several times slower than the GPU: use the light hand model there
      const lite = 'models/hand_landmarker_lite.task';
      const t = await this.mkHandFrom(null, lite); this.handModel = lite;
      const old = this.hand; this.hand = t; this.lastTs += 1; try { old?.close(); } catch { }
      // the wrist-zoom tracker sat on the same GPU: rebuild it on the CPU too (in the background)
      if (this.zoomTask) this.mkZoom?.('CPU');
      this.fbStep = 2; return 'cpu';
    }
    return null;
  }
  toCanvas(src, w, h) {
    const c = this.copyC ||= document.createElement('canvas');
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    c.getContext('2d').drawImage(src, 0, 0, w, h); return c;
  }

  close() { this.hand?.close(); this.pose?.close(); this.poseW?.terminate(); }
}

/** a small picture with a hand in it (the app's own entry render), for warming up the trackers */
async function warmImage() {
  try {
    const bmp = await createImageBitmap(await (await fetch(base + 'media/entry.jpg')).blob(), { resizeWidth: 320, resizeHeight: 266 });
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0); return c;
  } catch { return null; }
}

/** fetch a file as bytes, reporting bytes received so far */
async function download(url, onBytes = () => {}) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('download failed ' + url);
  if (!r.body?.getReader) { const b = new Uint8Array(await r.arrayBuffer()); onBytes(b.length); return b; }
  const rd = r.body.getReader(), parts = []; let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; onBytes(n); }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
