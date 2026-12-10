// flymusic/ui/graph.js — tiny learning-curve renderer.

export function drawLearningGraph(canvas, curve = [], opts = {}) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || canvas.width;
  const h = canvas.clientHeight || canvas.height;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#fcf7ec';
  ctx.fillRect(0, 0, w, h);
  const pad = { l: 30, r: 10, t: 12, b: 20 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;
  // grid
  ctx.strokeStyle = 'rgba(150,130,100,0.14)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = pad.t + (i / 4) * ph;
    ctx.beginPath();
    ctx.moveTo(pad.l, y);
    ctx.lineTo(w - pad.r, y);
    ctx.stroke();
    ctx.fillStyle = 'rgba(110,95,75,0.55)';
    ctx.font = '8px "DM Mono", monospace';
    ctx.fillText(String(100 - i * 25), 4, y + 3);
  }
  if (!curve.length) {
    ctx.fillStyle = 'rgba(120,105,85,0.55)';
    ctx.font = '10px "DM Sans", sans-serif';
    ctx.fillText('practice to grow the curve', pad.l + 18, pad.t + ph / 2);
    ctx.fillStyle = 'rgba(120,105,85,0.18)';
    ctx.fillRect(pad.l, pad.t + ph / 2 + 8, pw, 2);
    return;
  }
  const scores = curve.map((c) => (typeof c === 'number' ? c : c.score ?? 0));
  const best = scores.reduce((a, b) => Math.max(a, b), 0);
  // average / best
  const xFor = (i) => pad.l + (curve.length === 1 ? pw / 2 : (i / (curve.length - 1)) * pw);
  const yFor = (v) => pad.t + ph - Math.max(0, Math.min(1, v)) * ph;
  // best staircase
  ctx.strokeStyle = 'rgba(212,173,98,0.8)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  let b = 0;
  for (let i = 0; i < scores.length; i++) {
    b = Math.max(b, scores[i]);
    const x = xFor(i);
    const y = yFor(b);
    if (i === 0) ctx.moveTo(x, y);
    else {
      ctx.lineTo(xFor(i - 1), y);
      ctx.lineTo(x, y);
    }
  }
  ctx.stroke();
  // raw score
  ctx.strokeStyle = 'rgba(95,119,84,0.9)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  scores.forEach((v, i) => {
    const x = xFor(i);
    const y = yFor(v);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  // dots
  ctx.fillStyle = 'rgba(95,119,84,0.85)';
  const step = Math.max(1, Math.floor(scores.length / 36));
  for (let i = 0; i < scores.length; i += step) {
    ctx.beginPath();
    ctx.arc(xFor(i), yFor(scores[i]), 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
  // latest marker
  const li = scores.length - 1;
  ctx.fillStyle = '#7d9470';
  ctx.beginPath();
  ctx.arc(xFor(li), yFor(scores[li]), 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(70,60,45,0.65)';
  ctx.font = '8px "DM Mono", monospace';
  ctx.fillText(`${Math.round(scores[li] * 100)}%`, Math.min(w - 26, xFor(li) + 5), Math.max(10, yFor(scores[li]) - 5));
  ctx.fillText(`n=${scores.length}`, pad.l, h - 5);
  if (opts.label) {
    ctx.fillStyle = 'rgba(110,95,75,0.7)';
    ctx.fillText(opts.label, w - 90, h - 5);
  }
}

export function drawMiniCurve(canvas, curve = []) {
  drawLearningGraph(canvas, curve);
}
