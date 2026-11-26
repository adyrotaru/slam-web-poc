export function horizontalDistance(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function yawDegrees(q) {
  const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x));
  const deg = (yaw * 180) / Math.PI;
  return deg <= -180 ? deg + 360 : deg;
}

export function unwrapDelta(prevDeg, nextDeg) {
  let d = (nextDeg - prevDeg) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}
