// "Dene" (try it): a random sign or letter to make, with a looping demo from a real recording (a test signer the
// models never trained on). When the recognizer reads it, you get a point and a new one.
import { SIGNS } from './tr.js';

const HAND = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
const ARMS = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16]];
const word = g => SIGNS[g]?.[0] ?? g.replace(/_/g, ' ');

export class Practice {
  constructor(root) {
    this.root = root; this.data = null; this.target = null; this.recent = []; this.score = 0; this.t0 = 0; this.on = false;
    root.innerHTML = `
      <canvas class="pr-demo" width="240" height="200" aria-hidden="true"></canvas>
      <div class="pr-body">
        <p class="pr-kicker"><span class="pr-kind"></span><span class="pr-score" aria-live="polite"></span></p>
        <p class="pr-target" aria-live="polite"></p>
        <p class="pr-how"></p>
        <div class="pr-actions"><button type="button" class="btn small pr-skip">Başka göster</button></div>
      </div>
      <p class="pr-yay" aria-hidden="true">Doğru!</p>`;
    this.cv = root.querySelector('.pr-demo'); this.ctx = this.cv.getContext('2d');
    root.querySelector('.pr-skip').onclick = () => this.next();
  }
  async start() {
    this.on = true; this.root.hidden = false;
    if (!this.data) this.data = await (await fetch(new URL('../data/practice.json', import.meta.url))).json();
    if (!this.target) this.next();
    const tick = now => { if (!this.on) return; this.drawDemo(now); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }
  stop() { this.on = false; this.root.hidden = true; }
  next() {
    const D = this.data, letters = Object.keys(D.letters);
    let t;
    do {
      t = Math.random() < 0.65 ? { kind: 'word', ...D.words[Math.floor(Math.random() * D.words.length)] }
        : { kind: 'letter', L: letters[Math.floor(Math.random() * letters.length)] };
      t.key = t.kind === 'word' ? t.g : 'L' + t.L;
    } while (this.recent.includes(t.key));
    this.recent = [...this.recent, t.key].slice(-8);
    if (t.kind === 'letter') t.hands = D.letters[t.L];
    this.target = t; this.t0 = performance.now(); this.root.classList.remove('pr-win');
    const $ = s => this.root.querySelector(s);
    $('.pr-kind').textContent = t.kind === 'word' ? 'Bu işareti yap' : 'Bu harfi yap';
    $('.pr-target').textContent = t.kind === 'word' ? word(t.g) : t.L;
    $('.pr-how').textContent = t.kind === 'word'
      ? 'Soldaki kişinin yaptığı gibi yap (ayna gibi). Bitince ellerini indir.'
      : 'Elini soldaki gibi tut ve bir an sabit bekle.';
    this.renderScore();
  }
  renderScore() { this.root.querySelector('.pr-score').textContent = this.score ? `${this.score} doğru` : ''; }
  /** feed recognizer results; returns true when it matched */
  heard(kind, value) {
    const t = this.target; if (!this.on || !t || this.root.classList.contains('pr-win')) return false;
    const hit = (kind === 'word' && t.kind === 'word' && value === t.g) || (kind === 'letter' && t.kind === 'letter' && value === t.L);
    if (!hit) return false;
    this.score++; this.renderScore(); this.root.classList.add('pr-win');
    setTimeout(() => this.next(), 1500);
    return true;
  }
  drawDemo(now) {
    const t = this.target, c = this.cv, ctx = this.ctx; if (!t) return;
    ctx.clearRect(0, 0, c.width, c.height);
    let hands = [], pose = null;
    if (t.kind === 'word') {
      const dur = t.t.at(-1) + 0.9, el = ((now - this.t0) / 1000) % dur; let i = 0;
      while (i < t.t.length - 1 && t.t[i + 1] <= el) i++;
      hands = t.h[i].filter((_, k) => t.hp[i][k]); pose = t.p[i];
      if (!t.box) {                                         // fit the signer's upper body + hands into the card
        const xs = [], ys = [];
        t.p.forEach(p => [0, 11, 12, 13, 14, 15, 16].forEach(k => { xs.push(p[k][0]); ys.push(p[k][1]); }));
        t.h.forEach((hh, j) => hh.forEach((h, k) => { if (t.hp[j][k]) h.forEach(q => { xs.push(q[0]); ys.push(q[1]); }); }));
        t.box = box(xs, ys, 0.04);
      }
    } else {
      hands = t.hands;
      if (!t.box) { const xs = [], ys = []; hands.forEach(h => h.forEach(q => { xs.push(q[0]); ys.push(q[1]); })); t.box = box(xs, ys, 0.25); }
    }
    const b = t.box, s = Math.min((c.width - 20) / b.w, (c.height - 20) / b.h);
    const P = q => [c.width / 2 - (q[0] - b.cx) * s, c.height / 2 + (q[1] - b.cy) * s];   // mirrored, like your own preview
    drawBody(ctx, P, pose, hands, Math.max(1.6, s / 160));
  }
}
function box(xs, ys, pad = 0.08) {
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const w = (x1 - x0) * (1 + pad * 2) || 0.3, h = (y1 - y0) * (1 + pad * 2) || 0.3;
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w, h };
}

/** the glowing skeleton (also used for the live overlay). P maps a landmark to canvas pixels. */
const SEEN = [];
export function drawBody(ctx, P, pose, hands, lw = 2, trails = null, glow = true) {
  ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (pose) {
    ctx.strokeStyle = 'rgba(239,231,219,.35)'; ctx.lineWidth = lw * 1.2; ctx.beginPath();
    // body points the tracker is unsure of (out of frame, e.g. elbows on an upright phone) are guesses that jump
    // around: only draw points it can see
    // shown above .6, hidden below .4 (in between: as before), so points near the limit don't blink on and off
    const seen = k => { const v = pose[k] ? (pose[k].visibility ?? pose[k][3] ?? 1) : 0; SEEN[k] = v > 0.6 ? true : v < 0.4 ? false : SEEN[k] ?? v >= 0.5; return SEEN[k]; };
    for (const [a, b] of ARMS) { if (!seen(a) || !seen(b)) continue; const p = P(pose[a]), q = P(pose[b]); ctx.moveTo(...p); ctx.lineTo(...q); }
    ctx.stroke();
    ctx.fillStyle = 'rgba(239,231,219,.55)';
    for (let k = 0; k <= 16; k++) { if (!seen(k)) continue; const [x, y] = P(pose[k]); ctx.beginPath(); ctx.arc(x, y, k <= 10 ? lw * 0.9 : lw * 1.6, 0, 7); ctx.fill(); }
  }
  if (trails) for (const tr of trails) {                   // fading fingertip trails
    for (let i = 1; i < tr.length; i++) {
      ctx.strokeStyle = `rgba(214,176,122,${(i / tr.length) * 0.5})`; ctx.lineWidth = lw * (0.6 + i / tr.length);
      ctx.beginPath(); ctx.moveTo(...tr[i - 1]); ctx.lineTo(...tr[i]); ctx.stroke();
    }
  }
  for (const h of hands) {
    const pts = h.map(P);
    if (glow) { ctx.shadowColor = 'rgba(214,176,122,.9)'; ctx.shadowBlur = lw * 6; }   // blur is costly on slow devices
    ctx.strokeStyle = 'rgba(230,192,140,.95)'; ctx.lineWidth = lw * 1.4; ctx.beginPath();
    for (const [a, b] of HAND) { ctx.moveTo(...pts[a]); ctx.lineTo(...pts[b]); }
    ctx.stroke(); ctx.shadowBlur = 0;
    pts.forEach(([x, y], k) => {
      const tip = k % 4 === 0 && k > 0, r = tip ? lw * 2.6 : lw * 1.6;
      ctx.fillStyle = '#fff6e8'; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
      if (tip) { ctx.strokeStyle = 'rgba(214,176,122,.7)'; ctx.lineWidth = lw; ctx.beginPath(); ctx.arc(x, y, r * 2, 0, 7); ctx.stroke(); }
    });
  }
  ctx.restore();
}
