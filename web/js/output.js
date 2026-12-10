// "Call camera": the camera image + a small caption of what you signed, drawn into a canvas.
// Open it in its own window and share that window in any call app (no install needed).
export class OutputFeed {
  constructor(video) {
    this.video = video;
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1280; this.canvas.height = 720;
    this.ctx = this.canvas.getContext('2d');
    this.lines = []; this.live = ''; this.corner = 'bottom-left'; this.showCaption = true; this.name = '';
    this.textScale = 1;
  }
  setText(final, live) { if (final != null) { this.lines.push({ text: final, at: performance.now() }); this.lines = this.lines.slice(-2); } this.live = live || ''; }
  draw() {
    const { ctx, canvas: c, video: v } = this;
    if (v.videoWidth) {
      if (c.width !== v.videoWidth || c.height !== v.videoHeight) { c.width = v.videoWidth; c.height = v.videoHeight; }
      ctx.drawImage(v, 0, 0, c.width, c.height);
    }
    if (!this.showCaption) return;
    const now = performance.now();
    const lines = this.lines.filter(l => now - l.at < 12000).map(l => l.text);
    if (this.live) lines.push(this.live + '…');
    if (!lines.length) return;
    const fs = Math.round(c.height * 0.034 * this.textScale), pad = fs * 0.6, lh = fs * 1.3;
    ctx.font = `600 ${fs}px "Geist", system-ui, sans-serif`;
    const maxW = c.width * 0.46;
    const wrapped = [];
    for (const l of lines.slice(-3)) {
      let cur = '';
      for (const w of l.split(' ')) { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { wrapped.push(cur); cur = w; } else cur = t; }
      wrapped.push(cur);
    }
    const shown = wrapped.slice(-4);
    const bw = Math.min(maxW, Math.max(...shown.map(s => ctx.measureText(s).width))) + pad * 2;
    const bh = shown.length * lh + pad * 1.4;
    const m = c.height * 0.035;
    const x = this.corner.endsWith('left') ? m : c.width - bw - m;
    const y = this.corner.startsWith('top') ? m : c.height - bh - m;
    ctx.fillStyle = 'rgba(11,9,7,0.74)';
    roundRect(ctx, x, y, bw, bh, fs * 0.45); ctx.fill();
    ctx.fillStyle = '#d6b07a'; ctx.fillRect(x, y + fs * 0.4, fs * 0.18, bh - fs * 0.8);
    ctx.fillStyle = '#efe7db'; ctx.textBaseline = 'top';
    shown.forEach((s, i) => ctx.fillText(s, x + pad, y + pad * 0.8 + i * lh));
  }
  stream(fps = 30) { return this.canvas.captureStream(fps); }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
