// Draws the current coordinate frame only: other frames are not comparable.
export function drawMap(canvas, session) {
  const ctx = canvas.getContext('2d');
  const w = (canvas.width = canvas.clientWidth * devicePixelRatio);
  const h = (canvas.height = canvas.clientHeight * devicePixelRatio);
  ctx.fillStyle = 'rgba(0,0,0,0.75)';
  ctx.fillRect(0, 0, w, h);

  const frame = session.frame;
  const trail = session.trail.filter((p) => p.frame === frame);
  const points = session.points.filter((p) => p.frame === frame);
  const cur = session.current;
  const all = [...trail, ...points, ...(cur ? [cur] : []), { x: 0, z: 0 }];

  const xs = all.map((p) => p.x);
  const zs = all.map((p) => p.z);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const span = Math.max(maxX - minX, maxZ - minZ, 2);
  const pad = 20 * devicePixelRatio;
  const scale = (Math.min(w, h) - 2 * pad) / span;
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  const toPx = (p) => [w / 2 + (p.x - cx) * scale, h / 2 + (p.z - cz) * scale];

  ctx.strokeStyle = '#4af';
  ctx.lineWidth = 2 * devicePixelRatio;
  ctx.beginPath();
  trail.forEach((p, i) => {
    const [px, py] = toPx(p);
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  });
  ctx.stroke();

  ctx.font = `${12 * devicePixelRatio}px sans-serif`;
  ctx.fillStyle = '#fc3';
  points.forEach((p) => {
    const [px, py] = toPx(p);
    ctx.fillRect(px - 4 * devicePixelRatio, py - 4 * devicePixelRatio, 8 * devicePixelRatio, 8 * devicePixelRatio);
    ctx.fillText(p.id, px + 6 * devicePixelRatio, py - 6 * devicePixelRatio);
  });

  const [ox, oy] = toPx({ x: 0, z: 0 });
  ctx.strokeStyle = '#888';
  ctx.strokeRect(ox - 3, oy - 3, 6, 6);

  if (cur) {
    const [px, py] = toPx(cur);
    const a = (cur.yaw * Math.PI) / 180;
    const len = 14 * devicePixelRatio;
    // Camera looks along -z; yaw rotates about +y.
    const dx = -Math.sin(a) * len, dy = -Math.cos(a) * len;
    ctx.fillStyle = cur.trackingStatus === 'NORMAL' ? '#3f6' : '#f53';
    ctx.beginPath();
    ctx.arc(px, py, 5 * devicePixelRatio, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = ctx.fillStyle;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px + dx, py + dy);
    ctx.stroke();
  }

  ctx.fillStyle = '#aaa';
  ctx.fillText(`frame ${frame} · ${span.toFixed(1)} m`, pad / 2, h - pad / 2);
}
