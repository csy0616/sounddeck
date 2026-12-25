// 작업실의 그림: 시간 눈금, 트랙마다의 클립과 파형, 자동 조절선
import { clamp, fmt } from '../common.js';
import { mixer, micPeak, recordedFrom, soundOf } from '../audio/mixer.js';
import { fadeAt } from '../audio/arrange.js';
import { S, song } from './mixState.js';

export const view = { t0: 0, pps: 60, tall: 72, line: '' };
export const HEAD = 17; // 클립 이름이 있는 띠의 높이
export const xOf = (t) => (t - view.t0) * view.pps;
export const timeOf = (x) => view.t0 + x / view.pps;

const shades = new Map();
function shade(hex, k) { // k < 0이면 어둡게, k > 0이면 밝게
  const key = hex + k;
  if (!shades.has(key)) shades.set(key, `rgb(${[1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16); return Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k); }).join()})`);
  return shades.get(key);
}
export function fit(canvas, h) {
  const ratio = Math.min(2, devicePixelRatio || 1), w = canvas.clientWidth;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); canvas.style.height = `${h}px`; }
  const g = canvas.getContext('2d');
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, h);
  return [g, w];
}
const beatLines = () => { const beat = 60 / song().bpm; return [1, 2, 4, 8, 16, 32, 64, 128].map((k) => k * song().num * beat); };

export function drawRuler(canvas) {
  const [g, w] = fit(canvas, 30), { num, bpm } = song(), beat = 60 / bpm, bar = beat * num;
  g.fillStyle = '#24272b'; g.fillRect(0, 0, w, 30);
  if (S.range) { g.fillStyle = mixer.loop ? '#c4922b' : '#4d6f9e'; g.fillRect(xOf(S.range[0]), 0, (S.range[1] - S.range[0]) * view.pps, 11); }
  const step = beatLines().find((v) => v * view.pps > 46) || bar * 256, last = timeOf(w);
  g.font = '12px Pretendard,sans-serif';
  if (beat * view.pps > 9) for (let i = Math.floor(view.t0 / beat); i * beat < last; i++) { g.fillStyle = '#5c636b'; g.fillRect(xOf(i * beat), 25, 1, 5); }
  for (let i = Math.max(0, Math.floor(view.t0 / step)); i * step < last; i++) {
    const x = xOf(i * step);
    g.fillStyle = '#8b939c'; g.fillRect(x, 13, 1, 17);
    g.fillStyle = '#e6e9ec'; g.fillText(String(Math.round((i * step) / bar) + 1), x + 4, 23);
    if (step * view.pps > 96) { g.fillStyle = '#969ea7'; g.fillText(fmt(i * step, step < 2 ? 1 : 0), x + 34, 23); }
  }
}

function wave(g, c, x0, x1, top, h) {
  const sound = soundOf(c);
  if (!sound) return;
  const { near, far } = sound.peaks, data = sound.buffer.getChannelData(0), rate = sound.buffer.sampleRate, per = rate / view.pps, mid = top + h / 2, amp = (h / 2) * 0.96 * 10 ** (c.gain / 20);
  const from = Math.max(0, Math.floor(x0)), to = Math.min(g.canvas.clientWidth, Math.ceil(x1));
  g.beginPath();
  for (let x = from; x < to; x++) {
    const t = timeOf(x) - c.at, a = (c.s + t) * rate, env = c.fi || c.fo ? fadeAt(c, t) : 1;
    let lo = 0, hi = 0;
    if (per > 256) {
      const [list, size] = per > 8192 ? [far, 4096] : [near, 256];
      for (let i = Math.floor(a / size), end = Math.floor((a + per) / size); i <= end; i++) { if (list[i * 2] < lo) lo = list[i * 2]; if (list[i * 2 + 1] > hi) hi = list[i * 2 + 1]; }
    } else { lo = 1; hi = -1; for (let i = Math.floor(a), end = Math.max(i + 1, Math.floor(a + per)); i <= end; i++) { const v = data[i] || 0; if (v < lo) lo = v; if (v > hi) hi = v; } }
    const up = Math.min(h / 2, hi * amp * env), down = Math.min(h / 2, -lo * amp * env);
    g.moveTo(x + 0.5, mid - up - 0.4); g.lineTo(x + 0.5, mid + down + 0.4);
  }
  g.stroke();
}

const MARKS = [['breaths', '#8fd3ff'], ['pops', '#ffb15e'], ['clicks', '#ff7b72']];
function clipBox(g, t, c, top, ghost) {
  const x0 = xOf(c.at), x1 = xOf(c.at + c.len), w = g.canvas.clientWidth, h = view.tall - 5, on = S.picked.has(c.id), src = song().sources[c.src];
  if (x1 < 0 || x0 > w) return;
  g.globalAlpha = ghost ? 0.75 : c.mute || t.mute ? 0.4 : 1;
  g.fillStyle = shade(t.color, on ? -0.35 : -0.55); g.beginPath(); g.roundRect(x0, top, Math.max(2, x1 - x0), h, 4); g.fill();
  g.save(); g.clip();
  g.fillStyle = on ? shade(t.color, 0.25) : t.color; g.fillRect(x0, top, x1 - x0, HEAD);
  g.strokeStyle = shade(t.color, 0.68);
  wave(g, c, x0, x1, top + HEAD, h - HEAD);
  // 정리한 자리 표시. 숨소리는 하늘색, 파열음은 주황색, 입소리는 빨간색
  if (src?.care && c.speed === 1 && !src.studio) for (const [key, color] of MARKS) { if (key === 'breaths' && !src.care.breath) continue; g.fillStyle = color; for (const [a, b] of src.care[key] || []) if (b > c.s && a < c.s + c.len) g.fillRect(xOf(c.at + a - c.s), top + h - 5, Math.max(3, (b - a) * view.pps), 5); }
  if (c.fi || c.fo) { g.strokeStyle = '#fff'; g.lineWidth = 1.25; g.beginPath(); const y = (v) => top + HEAD + (1 - v) * (h - HEAD); for (const [a, b] of [[0, c.fi], [c.len - c.fo, c.len]]) if (b > a) for (let i = 0; i <= 16; i++) { const at = a + ((b - a) * i) / 16; g[i ? 'lineTo' : 'moveTo'](xOf(c.at + at), y(fadeAt(c, at))); } g.stroke(); g.lineWidth = 1; }
  g.fillStyle = on ? '#10151b' : '#fff'; g.font = '600 12px Pretendard,sans-serif';
  const tags = [c.gain && `${c.gain > 0 ? '+' : ''}${Math.round(c.gain * 10) / 10}dB`, c.speed !== 1 && `${Math.round(100 / c.speed)}%`, c.key && `${c.key > 0 ? '+' : ''}${c.key}반음`, c.mute && '꺼짐'].filter(Boolean).join(' ');
  if (x1 - x0 > 26) g.fillText(`${src?.name || ''}${tags ? `  ${tags}` : ''}`, Math.max(x0, 0) + 6, top + 13);
  g.restore();
  if (on) {
    g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); g.roundRect(x0, top, Math.max(2, x1 - x0), h, 4); g.stroke(); g.lineWidth = 1;
    if (x1 - x0 > 40 && !view.line) { g.fillStyle = '#fff'; for (const x of [xOf(c.at + c.fi), xOf(c.at + c.len - c.fo)]) { g.beginPath(); g.arc(clamp(x, x0 + 5, x1 - 5), top + HEAD + 6, 4.5, 0, 7); g.fill(); } }
  }
  g.globalAlpha = 1;
}

// 자동 조절선의 값과 화면 높이를 오간다.
const LINE = { vol: [-24, 12, 0], pan: [-1, 1], verb: [0, 1], echo: [0, 1] };
export const lineSpan = (name) => LINE[name];
export const lineRest = (t, name) => (name === 'vol' ? 0 : name === 'pan' ? t.pan : t.fx[name]);
export const lineY = (row, name, v) => { const [lo, hi] = LINE[name], pad = 10; return row * view.tall + pad + (1 - (v - lo) / (hi - lo)) * (view.tall - pad * 2 - 4); };
export const lineV = (row, name, y) => { const [lo, hi] = LINE[name], pad = 10; return clamp(lo + (1 - (y - row * view.tall - pad) / (view.tall - pad * 2 - 4)) * (hi - lo), lo, hi); };
function drawLine(g, t, row, w) {
  const list = t.auto[view.line] || [], y = (v) => lineY(row, view.line, v);
  g.fillStyle = '#0b0c0d80'; g.fillRect(0, row * view.tall, w, view.tall - 3);
  g.strokeStyle = list.length ? '#ffd86b' : '#ffd86b88'; g.lineWidth = 2; g.setLineDash(list.length ? [] : [5, 5]); g.beginPath();
  if (!list.length) { g.moveTo(0, y(lineRest(t, view.line))); g.lineTo(w, y(lineRest(t, view.line))); } else { g.moveTo(0, y(list[0].v)); list.forEach((p) => g.lineTo(xOf(p.t), y(p.v))); g.lineTo(w, y(list.at(-1).v)); }
  g.stroke(); g.setLineDash([]); g.lineWidth = 1; g.fillStyle = '#ffd86b';
  for (const p of list) { const x = xOf(p.t); if (x > -6 && x < w + 6) { g.beginPath(); g.arc(x, y(p.v), 4, 0, 7); g.fill(); } }
}

// drag: 끄는 동안 먼저 보여줄 배치 { tracks }, box: 고르는 네모
export function drawLanes(canvas, drag) {
  const tracks = drag?.tracks || song().tracks, h = Math.max(view.tall * tracks.length, 1), [g, w] = fit(canvas, h);
  g.fillStyle = '#0f1113'; g.fillRect(0, 0, w, h);
  tracks.forEach((t, i) => { g.fillStyle = t.id === S.track ? '#1c2025' : i % 2 ? '#14171a' : '#111316'; g.fillRect(0, i * view.tall, w, view.tall - 1); });
  const { bpm, num } = song(), beat = 60 / bpm, last = timeOf(w), step = beat * view.pps > 12 ? beat : beatLines().find((v) => v * view.pps > 24) || beat * num * 128;
  for (let i = Math.floor(view.t0 / step); i * step < last; i++) { const strong = Math.abs(((i * step) / (beat * num)) % 1) < 1e-6; g.fillStyle = strong ? '#343a41' : '#22262b'; g.fillRect(xOf(i * step), 0, 1, h); }
  tracks.forEach((t, i) => [...t.clips].sort((a, b) => S.picked.has(a.id) - S.picked.has(b.id)).forEach((c) => clipBox(g, t, c, i * view.tall + 2, drag?.tracks && S.picked.has(c.id))));
  const from = recordedFrom();
  if (mixer.recording && from !== null) { const i = tracks.findIndex((t) => t.id === S.track); if (i >= 0) { g.fillStyle = '#a32a24'; g.fillRect(xOf(from), i * view.tall + 2, (mixer.time - from) * view.pps, view.tall - 5); g.fillStyle = '#fff'; g.font = '600 12px Pretendard,sans-serif'; g.fillText('녹음 중', Math.max(0, xOf(from)) + 6, i * view.tall + 15); const p = Math.min(1, micPeak()); g.fillRect(xOf(mixer.time) - 4, i * view.tall + 2 + (view.tall - 5) * (1 - p), 4, (view.tall - 5) * p); } }
  if (view.line) tracks.forEach((t, i) => drawLine(g, t, i, w));
  if (S.range) { g.fillStyle = '#5b95ef2e'; g.fillRect(xOf(S.range[0]), 0, (S.range[1] - S.range[0]) * view.pps, h); g.fillStyle = '#7fb0ff'; g.fillRect(xOf(S.range[0]), 0, 1, h); g.fillRect(xOf(S.range[1]), 0, 1, h); }
  if (drag?.box) { const [a, b, c, d] = drag.box; g.fillStyle = '#5b95ef33'; g.strokeStyle = '#7fb0ff'; g.fillRect(a, b, c - a, d - b); g.strokeRect(a, b, c - a, d - b); }
}
