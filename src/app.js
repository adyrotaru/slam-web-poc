import { SlamSession } from './domain/session.js';
import { FpsMeter } from './domain/fps.js';
import { createXr8Adapter } from './adapters/xr8.js';
import { drawMap } from './ui/map.js';

const STORAGE_KEY = 'slam-web-poc.session';
const DEVICE_KEY = 'slam-web-poc.device';
const $ = (id) => document.getElementById(id);
const observations = [];
const fps = new FpsMeter();
let currentFps = 0;

const saved = localStorage.getItem(STORAGE_KEY);
const startedAt = Date.now();
const session = saved
  ? SlamSession.restore(JSON.parse(saved), { startedAt })
  : new SlamSession({ startedAt });

const observe = (type, extra = {}) => observations.push({ type, t: Date.now(), frame: session.frame, ...extra });
const save = () => localStorage.setItem(STORAGE_KEY, JSON.stringify(session.toJSON()));
const fmt = (n, d = 2) => (n == null ? '–' : n.toFixed(d));

function render() {
  const c = session.current;
  const r = session.rotation;
  $('stats').textContent = [
    `tracking: ${c ? `${c.trackingStatus} (${c.trackingReason})` : '–'} · până la NORMAL: ${session.timeToNormalMs == null ? '–' : (session.timeToNormalMs / 1000).toFixed(1) + ' s'} · ${currentFps.toFixed(0)} fps`,
    `x ${fmt(c && c.x)} m · z ${fmt(c && c.z)} m · yaw ${fmt(c && c.yaw, 0)}° · cadru ${session.frame}`,
    r && r.active ? `rotire: ${fmt(Math.abs(r.cumulativeYaw), 0)}° · derivă max ${fmt(r.maxDrift)} m${r.affected ? ' · NECONCLUDENT' : ''}` : '',
  ].filter(Boolean).join('\n');
  drawMap($('map'), session);
}

function renderPoints() {
  const sel = $('point');
  const value = sel.value;
  sel.innerHTML = session.points
    .map((p) => `<option value="${p.id}">${p.id}${p.frame === session.frame ? '' : ` (cadru ${p.frame})`}</option>`)
    .join('');
  if (value) sel.value = value;
  $('mark').textContent = `Marchează P${session.points.length + 1}`;
}

function log(text) {
  const li = document.createElement('li');
  li.textContent = `${new Date().toLocaleTimeString()} ${text}`;
  $('log').prepend(li);
}

let lastEvents = saved ? session.events.length - 1 : 0;
function flushEvents() {
  for (const e of session.events.slice(lastEvents)) {
    if (e.type === 'tracking-lost') log(`tracking pierdut (${e.trackingReason})`);
    if (e.type === 'tracking-recovered') {
      log(`tracking revenit după ${(e.durationMs / 1000).toFixed(1)} s: ${e.outcome}, deplasare ${fmt(e.displacement)} m, Δyaw ${fmt(e.yawDelta, 0)}°`);
    }
    if (e.type === 'position-jump') log(`salt ${fmt(e.distance)} m (${e.trackingStatus}), cadru păstrat`);
    if (e.type === 'coordinate-reset') {
      log(`${e.confirmed ? 'RESET confirmat' : 'RESET dedus (ipoteză)'} (${e.reason}): cadru ${e.fromFrame} → ${e.toFrame}`);
    }
  }
  lastEvents = session.events.length;
}

let lastRotationTests = session.rotationTests.length;
function onPose(pose) {
  currentFps = fps.tick(pose.t);
  session.onPose(pose);
  flushEvents();
  if (session.rotationTests.length > lastRotationTests) {
    const res = session.rotationTests[session.rotationTests.length - 1];
    log(res.completed
      ? `rotire 360° gata${res.conclusive ? '' : ' (NECONCLUDENT: tracking pierdut)'}: derivă max ${fmt(res.maxDrift)} m, finală ${fmt(res.finalDrift)} m, ${(res.durationMs / 1000).toFixed(0)} s`
      : `rotire 360° anulată: ${res.abortedReason}`);
    lastRotationTests = session.rotationTests.length;
  }
}

$('mark').onclick = () => {
  const p = session.markPoint();
  if (!p) return log('marcare refuzată: tracking-ul nu e NORMAL');
  log(`${p.id} marcat (x ${fmt(p.x)}, z ${fmt(p.z)}, cadru ${p.frame})`);
  renderPoints();
  save();
};

$('return').onclick = () => {
  const res = session.checkReturn($('point').value);
  if (!res) return log('fără poziție curentă sau punct');
  const causes = {
    'tracking-limited': 'tracking LIMITED',
    'frame-changed': res.resetConfirmed ? 'cadru diferit (reset confirmat)' : 'cadru diferit (reset dedus)',
    'tracking-lost-between': 'tracking pierdut între marcare și revenire',
  };
  log(res.comparable
    ? `revenire ${res.id}: eroare ${fmt(res.error)} m${res.conclusive ? '' : ` – NECONCLUDENT (${causes[res.cause]})`}`
    : `revenire ${res.id}: necomparabil – ${causes[res.cause]}`);
  save();
};

$('rotate').onclick = () => {
  if (!session.startRotationTest()) return log('rotire refuzată: tracking-ul nu e NORMAL');
  log('rotire 360° pornită: rotește-te pe loc, fără să faci pași');
};

$('export').onclick = () => {
  const data = {
    session: session.toJSON(),
    observations,
    device: $('device').value.trim() || null,
    fps: fps.summary(),
    userAgent: navigator.userAgent,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `slam-session-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  a.click();
};

$('clear').onclick = () => {
  if (!confirm('Ștergi sesiunea salvată pe acest telefon?')) return;
  localStorage.removeItem(STORAGE_KEY);
  location.reload();
};

document.addEventListener('visibilitychange', () => {
  observe(document.hidden ? 'page-hidden' : 'page-visible');
  log(document.hidden ? 'pagină în fundal' : 'pagină revenită');
  save();
});

async function requestMotionPermission() {
  for (const E of [window.DeviceMotionEvent, window.DeviceOrientationEvent]) {
    if (E && typeof E.requestPermission === 'function') await E.requestPermission().catch(() => {});
  }
}

function waitForXr8() {
  return window.XR8 ? Promise.resolve(window.XR8) : new Promise((res) => window.addEventListener('xrloaded', () => res(window.XR8), { once: true }));
}

$('start').onclick = async () => {
  localStorage.setItem(DEVICE_KEY, $('device').value.trim());
  $('device').disabled = true;
  $('start').disabled = true;
  await requestMotionPermission();
  $('start').textContent = 'Se încarcă motorul…';
  const XR8 = await waitForXr8();
  session.startedAt = Date.now();
  createXr8Adapter({
    XR8,
    canvas: $('camera'),
    onPose,
    onStatus: (s) => log(s),
    onError: (e) => log(`eroare: ${e && e.message ? e.message : e}`),
  }).start();
  $('start').hidden = true;
  $('device').hidden = true;
  $('controls').hidden = false;
  observe('engine-started');
  setInterval(save, 2000);
  (function loop() { render(); requestAnimationFrame(loop); })();
};

flushEvents();
renderPoints();
render();
$('device').value = localStorage.getItem(DEVICE_KEY) || '';
