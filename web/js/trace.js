// Background that answers the hand: a very soft light under the pointer, and the pointer's last moves as a
// short trail of faint points (like one tracked fingertip) that fade within a second. On touch screens and with no
// pointer, a few points drift slowly instead. Tones sit just above the page background, nothing glows or pulses.
// Cheap on slow laptops: 1x pixel ratio, draws only while something moves, stops when the page is hidden,
// and does nothing at all with reduced motion.
export function startTrace(host = document.body, { tone = '239,231,219', ink = '214,176,122' } = {}) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  const c = document.createElement('canvas');
  c.setAttribute('aria-hidden', 'true');
  c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:0';
  host.prepend(c);
  const g = c.getContext('2d');
  let W = 0, H = 0;
  const size = () => { W = c.width = innerWidth; H = c.height = innerHeight; };
  size(); addEventListener('resize', size);

  const trail = [];                         // {x, y, t}
  const lamp = { x: W * 0.3, y: H * 0.5, tx: W * 0.3, ty: H * 0.5, a: 0, ta: 0 };
  let lastMove = 0, raf = 0, prev = performance.now();
  // no mouse: a handful of slow points, like a hand at rest
  const coarse = matchMedia('(pointer: coarse)').matches;
  const drift = Array.from({ length: coarse ? 9 : 0 }, () => ({ x: Math.random(), y: Math.random(), vx: (Math.random() - .5) * .006, vy: (Math.random() - .5) * .004, r: 1 + Math.random() * 1.2 }));

  addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    const now = performance.now();
    lamp.tx = e.clientX; lamp.ty = e.clientY; lamp.ta = 1; lastMove = now;
    const p = trail.at(-1);
    if (!p || Math.hypot(p.x - e.clientX, p.y - e.clientY) > 14) trail.push({ x: e.clientX, y: e.clientY, t: now });
    if (trail.length > 24) trail.shift();
    wake();
  }, { passive: true });
  document.addEventListener('pointerleave', () => { lamp.ta = 0; wake(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else wake(); });

  function wake() { if (!raf && !document.hidden) { prev = performance.now(); raf = requestAnimationFrame(frame); } }
  function frame(now) {
    raf = 0;
    const dt = Math.min(0.05, (now - prev) / 1000); prev = now;
    if (now - lastMove > 1800) lamp.ta = 0;
    const k = 1 - Math.pow(0.0015, dt);          // pointer easing, frame-rate independent
    lamp.x += (lamp.tx - lamp.x) * k; lamp.y += (lamp.ty - lamp.y) * k; lamp.a += (lamp.ta - lamp.a) * k * 0.6;
    g.clearRect(0, 0, W, H);
    if (lamp.a > 0.005) {
      const r = Math.max(W, H) * 0.22, gr = g.createRadialGradient(lamp.x, lamp.y, 0, lamp.x, lamp.y, r);
      gr.addColorStop(0, `rgba(${tone},${0.075 * lamp.a})`); gr.addColorStop(1, `rgba(${tone},0)`);
      g.fillStyle = gr; g.fillRect(lamp.x - r, lamp.y - r, 2 * r, 2 * r);
    }
    while (trail.length && now - trail[0].t > 1000) trail.shift();
    for (let i = 1; i < trail.length; i++) {
      const p = trail[i], q = trail[i - 1], life = 1 - (now - p.t) / 1000;
      g.strokeStyle = `rgba(${ink},${0.1 * life})`; g.lineWidth = 1;
      g.beginPath(); g.moveTo(q.x, q.y); g.lineTo(p.x, p.y); g.stroke();
      g.fillStyle = `rgba(${ink},${0.3 * life})`;
      g.beginPath(); g.arc(p.x, p.y, 1.6, 0, 7); g.fill();
    }
    for (const d of drift) {
      d.x = (d.x + d.vx * dt + 1) % 1; d.y = (d.y + d.vy * dt + 1) % 1;
      g.fillStyle = `rgba(${ink},.14)`; g.beginPath(); g.arc(d.x * W, d.y * H, d.r, 0, 7); g.fill();
    }
    if (lamp.a > 0.005 || trail.length || drift.length) raf = requestAnimationFrame(frame);
  }
  wake();
  return () => { cancelAnimationFrame(raf); c.remove(); };
}
