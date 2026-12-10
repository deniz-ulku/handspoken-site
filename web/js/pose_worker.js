// Body (pose) tracking in its own thread, so it runs at the same time as hand tracking instead of after it.
// Classic worker on purpose: MediaPipe's wasm loader needs importScripts (module workers do not have it).
let pose = null;
self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      const { FilesetResolver, PoseLandmarker } = await import(data.bundle);
      const fileset = await FilesetResolver.forVisionTasks(data.wasm);
      const mk = delegate => PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetBuffer: data.buf, delegate },
        runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: 0.4, minTrackingConfidence: 0.4,
      });
      let delegate = data.delegate;
      try { pose = await mk(delegate); } catch { delegate = 'CPU'; pose = await mk(delegate); }
      self.postMessage({ type: 'ready', delegate });
    } catch (e) { self.postMessage({ type: 'error', msg: String(e?.message || e) }); }
  } else if (data.type === 'frame') {
    const t0 = performance.now();
    let lm = null;
    try {
      const r = pose.detectForVideo(data.bmp, data.ts);
      if (r.landmarks.length) lm = r.landmarks[0].map(p => [p.x, p.y, p.z, p.visibility ?? 1]);
    } catch (e) { self.postMessage({ type: 'error', msg: String(e?.message || e) }); }
    data.bmp.close();
    self.postMessage({ type: 'pose', ts: data.ts, lm, ms: performance.now() - t0 });
  }
};
