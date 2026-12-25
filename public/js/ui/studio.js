import { $, $$, esc, fmt, parseTime, setIcon, toast, ask, clamp } from '../common.js';
import * as store from '../store.js';
import * as edl from '../audio/edl.js';
import { player, renderProject, audioContext } from '../audio/player.js';
import { defaults, isNeutral, EQ_BANDS } from '../audio/effects.js';
import { decode, resample, encodeWav } from '../audio/codec.js';
import { detectBpm } from '../audio/bpm.js';
import { trackCover } from '../covers.js';
import { openExport } from './export.js';
import { openInfo } from './info.js';
import { isTuned, tunedLength } from '../audio/pitch.js';
import { copyNotes, cutNotes, drawTune, initTune, nudge, openTune, paintTune, pasteNotes, pickAll, pickNone, resetPicked, slide } from './tune.js';

let sel = [0, 0];
let win = [0, 1]; // 화면에 보이는 구간(초)
let peaks = null;
let history = [];
let index = -1;
let clip = null;
let snap = false;
let metronome = false;
let mode = 'wave'; // wave: 파형, tune: 음정

const HOP = 256;
const project = () => player.project;
const rate = () => project().main.sampleRate;
const samples = (t) => clamp(Math.round(t * rate()), 0, edl.length(project().segs));
const hasSel = () => sel[1] - sel[0] > 0.005;

const PRESETS = [
  ['원본 소리', {}], ['목소리 또렷하게', { clarity: 5, lowcut: true, eq: [0, 0, -1, -2, 0, 1, 2, 2, 0, 0] }], ['저음 강하게', { bass: 7, clarity: 1.5 }],
  ['8D 회전', { space: '8d', spin: 10, spread: 50, reverb: 'room', wet: 0.15 }], ['헤드폰 공간 음향', { space: 'space', amount: 0.8 }], ['콘서트홀', { reverb: 'hall', wet: 0.35, width: 1.2 }],
  ['느리게 + 울림', { tempo: 0.85, key: -2, reverb: 'hall', wet: 0.35 }], ['빠르게 + 높게', { tempo: 1.2, key: 3 }], ['크고 꽉 차게', { loud: 0.7 }], ['녹음 목소리 정리', { lowcut: true, clarity: 3, loud: 0.5 }],
];
const KNOBS = {
  tempo: ['템포', 0.5, 2, 0.01, (v) => `${Math.round(v * 100)}%`], key: ['키', -12, 12, 1, (v) => (v ? `${v > 0 ? '+' : ''}${v}반음` : '원래 키')],
  balance: ['좌우 밸런스', -1, 1, 0.01, (v) => (Math.abs(v) < 0.01 ? '가운데' : `${v < 0 ? '왼쪽' : '오른쪽'} ${Math.round(Math.abs(v) * 100)}`)], width: ['좌우 폭', 0, 2, 0.01, (v) => `${Math.round(v * 100)}%`],
  spin: ['한 바퀴', 3, 30, 0.5, (v) => `${v}초`], spread: ['소리 벌림', 0, 120, 1, (v) => `${v}°`], amount: ['세기', 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`], wet: ['울림 양', 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`],
  bass: ['저음', -12, 12, 0.5, dB], clarity: ['선명도', -12, 12, 0.5, dB], loud: ['음압', 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`], gain: ['전체 볼륨', -12, 12, 0.5, dB],
};
function dB(v) { return `${v > 0 ? '+' : ''}${v}dB`; }
const knob = (k) => { const [label, min, max, step] = KNOBS[k]; return `<label class="knob" data-row="${k}"><span>${label}</span><input type="range" id="fx-${k}" data-fx="${k}" min="${min}" max="${max}" step="${step}"><output></output></label>`; };
const seg = (key, items) => `<div class="seg" data-seg="${key}">${items.map(([v, l]) => `<button type="button" data-v="${v}">${l}</button>`).join('')}</div>`;
const check = (key, label) => `<label class="chk me-3"><input type="checkbox" id="fx-${key}" data-fx="${key}"> ${label}</label>`;

export async function openStudio(track, view = mode) {
  setMode(view);
  location.hash = '#studio';
  try { await player.load(track); } catch (err) { toast(err.message, true); }
}

export function showStudio() {
  const on = Boolean(project());
  if (on && mode === 'tune' && !project().pitch) openTune();
  $('#studioEmpty').hidden = on;
  $('#studioBody').hidden = !on;
  if (on) requestAnimationFrame(() => { paintAll(); });
}

// 되돌리기는 편집 목록과 효과 값을 함께 기억한다. 소리 데이터는 복사하지 않는다.
const snapshot = () => ({ segs: project().segs, fx: project().fx, beat: project().beat, tune: project().tune });
function commit() {
  history = history.slice(0, index + 1);
  history.push(snapshot());
  if (history.length > 200) history.shift();
  index = history.length - 1;
  persist();
  paintControls();
}
async function travel(step) {
  if (!history[index + step]) return;
  index += step;
  const { segs, fx, beat, tune } = history[index];
  await apply(segs, fx, tune);
  project().beat = beat;
  persist();
  paintAll();
}
async function apply(segs, fx, tune = project().tune) {
  const p = project();
  if (segs === p.segs && tune === p.tune && fx.tempo === p.fx.tempo && fx.key === p.fx.key) await player.setFx(fx);
  else await player.rebuild(segs, fx, tune);
}

const mainLength = (p, tune = p.tune) => tunedLength(p.main.length, p.main.sampleRate, tune);
let saveTimer = 0;
function persist() {
  clearTimeout(saveTimer);
  const p = project();
  const untouched = edl.isWhole(p.segs, mainLength(p));
  const tune = isTuned(p.tune) ? p.tune : null;
  p.track.studio = untouched && isNeutral(p.fx) && !p.beat && !tune ? null : { segs: untouched ? null : p.segs, fx: p.fx, beat: p.beat, tune };
  p.track.duration = player.duration / p.fx.tempo;
  if (p.track.part) { p.track.keep(); return; } // 작업실에서 연 소리는 작업실에 저장한다.
  saveTimer = setTimeout(() => store.saveTrack(p.track, { quiet: true }).catch((err) => toast(err.message, true)), 500);
}

async function edit(fn, after) {
  try {
    const ok = await player.rebuild(fn(project().segs));
    if (!ok) return;
    if (after) sel = after;
    sel = sel.map((t) => clamp(t, 0, player.duration));
    updateLoop();
    commit();
  } catch (err) { toast(err.message, true); }
}

const OPS = {
  all: () => { sel = [0, player.duration]; updateLoop(); draw(); },
  trim: ([a, b]) => edit((s) => edl.slice(s, a, b), [0, 0]),
  delete: ([a, b]) => (b - a >= edl.length(project().segs) ? toast('곡 전체는 지울 수 없어요. 지울 구간만 골라 주세요.') : edit((s) => edl.remove(s, a, b), [a / rate(), a / rate()])),
  copy: ([a, b]) => { clip = { segs: edl.slice(project().segs, a, b), owner: project().track.id }; toast('복사했어요. 원하는 곳을 누르고 붙여넣기를 누르세요.'); },
  paste: () => {
    if (!clip || clip.owner !== project().track.id) return toast('먼저 이 곡에서 구간을 복사해 주세요.');
    const at = samples(hasSel() ? sel[0] : player.time);
    return edit((s) => edl.insert(s, at, clip.segs), [at / rate(), (at + edl.length(clip.segs)) / rate()]);
  },
  silence: ([a, b]) => edit((s) => edl.replace(s, a, b, edl.silence(b - a))),
  fadein: ([a, b], picked) => edit((s) => edl.gain(s, a, picked ? b : samples(3), 0, 1)),
  fadeout: ([a, b], picked) => edit((s) => edl.gain(s, picked ? a : samples(player.duration - 3), b, 1, 0)),
  louder: ([a, b]) => edit((s) => edl.gain(s, a, b, 1.25, 1.25)),
  quieter: ([a, b]) => edit((s) => edl.gain(s, a, b, 0.8, 0.8)),
  normalize: ([a, b]) => {
    let top = 0;
    const { flat } = project();
    for (let c = 0; c < flat.numberOfChannels; c++) { const d = flat.getChannelData(c); for (let i = a; i < b; i++) top = Math.max(top, Math.abs(d[i])); }
    return top > 0.0001 ? edit((s) => edl.gain(s, a, b, 0.95 / top, 0.95 / top)) : toast('소리가 없는 구간이에요.');
  },
  reverse: ([a, b]) => edit((s) => edl.reverse(s, a, b)),
  append: () => $('#appendFile').click(),
};
const NEEDS = new Set(['trim', 'delete', 'copy', 'silence']);
function run(name) {
  if (player.busy) return;
  const picked = hasSel();
  if (NEEDS.has(name) && !picked) return toast('파형을 드래그해서 구간을 먼저 골라 주세요.');
  OPS[name](picked ? sel.map(samples) : [0, edl.length(project().segs)], picked);
}

async function append(file) {
  if (!file) return;
  const p = project();
  try {
    player.busy = '파일을 여는 중'; paintBusy();
    const buffer = await resample(await decode(file), p.main.sampleRate);
    const id = await store.putBlob(file);
    p.sources[id] = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
    const start = player.duration;
    await edit((s) => [...s, ...edl.whole(buffer.length, id)], [start, start + buffer.duration]);
  } catch (err) { toast(err.message, true); } finally { player.busy = ''; paintBusy(); }
}

// 그리기
function buildPeaks() {
  const { flat } = project();
  peaks = Array.from({ length: Math.min(2, flat.numberOfChannels) }, (_, c) => {
    const d = flat.getChannelData(c);
    const out = new Float32Array(Math.ceil(d.length / HOP) * 2);
    for (let i = 0, k = 0; i < d.length; i += HOP, k += 2) {
      let lo = 0, hi = 0;
      const end = Math.min(d.length, i + HOP);
      for (let j = i; j < end; j++) { const v = d[j]; if (v < lo) lo = v; else if (v > hi) hi = v; }
      out[k] = lo; out[k + 1] = hi;
    }
    return out;
  });
}
function fit(canvas) {
  const ratio = devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); }
  const g = canvas.getContext('2d');
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, h);
  return [g, w, h];
}
function trace(g, c, from, to, w, mid, amp) {
  const r = rate(), d = project().flat.getChannelData(c), p = peaks[c];
  const per = ((to - from) * r) / w;
  g.beginPath();
  for (let x = 0; x < w; x++) {
    const a = Math.floor(from * r + x * per), b = Math.max(a + 1, Math.floor(from * r + (x + 1) * per));
    let lo = 0, hi = 0;
    if (per > HOP) for (let i = Math.floor(a / HOP); i <= Math.floor(b / HOP); i++) { lo = Math.min(lo, p[i * 2] || 0); hi = Math.max(hi, p[i * 2 + 1] || 0); }
    else { lo = 1; hi = -1; for (let i = a; i < b; i++) { const v = d[i] || 0; if (v < lo) lo = v; if (v > hi) hi = v; } }
    g.moveTo(x + 0.5, mid - hi * amp - 0.5);
    g.lineTo(x + 0.5, mid - lo * amp + 0.5);
  }
  g.stroke();
}
function setMode(next) {
  mode = next;
  $$('#deckMode button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === mode));
  $('#wave').hidden = $('#editOps').hidden = $('#timeFields').hidden = mode === 'tune';
  $('.deck').classList.toggle('tuning', mode === 'tune');
  $('#tune').hidden = $('#tuneBar').hidden = mode !== 'tune';
}
function draw() {
  if (!project() || !peaks || document.body.dataset.view !== 'studio') return;
  const [g, w, h] = fit($(mode === 'tune' ? '#tune' : '#wave'));
  const x = (t) => ((t - win[0]) / (win[1] - win[0])) * w;
  const top = 20, lane = (h - top) / peaks.length;
  const tuning = mode === 'tune';
  if (tuning) drawTune(g, w, h, () => drawGrid(g, x, h, top, w));
  if (hasSel() && !tuning) { g.fillStyle = '#27518f'; g.fillRect(x(sel[0]), top, x(sel[1]) - x(sel[0]), h - top); }
  if (!tuning) drawGrid(g, x, h, top, w);
  if (!tuning) peaks.forEach((_, c) => {
    const mid = top + lane * (c + 0.5);
    g.strokeStyle = '#2d3135'; g.beginPath(); g.moveTo(0, mid); g.lineTo(w, mid); g.stroke();
    g.strokeStyle = '#dfe6b4';
    trace(g, c, win[0], win[1], w, mid, lane * 0.47);
    if (peaks.length > 1) { g.fillStyle = '#aab0b6'; g.font = '600 13px Pretendard,sans-serif'; g.fillText(c ? '오른쪽' : '왼쪽', 8, top + lane * c + 15); }
  });
  const span = win[1] - win[0];
  const unit = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((u) => (u / span) * w > 74) || 1200;
  g.fillStyle = '#aab0b6'; g.font = '13px Pretendard,sans-serif';
  for (let t = Math.ceil(win[0] / unit) * unit; t < win[1]; t += unit) { g.fillRect(x(t), 14, 1, 6); g.fillText(fmt(t, unit < 1 ? 2 : 0), x(t) + 4, 14); }
  if (hasSel() && !tuning) { g.fillStyle = '#7fb0ff'; g.fillRect(x(sel[0]) - 1, top, 2, h); g.fillRect(x(sel[1]) - 1, top, 2, h); }
  g.fillStyle = '#ff5147'; g.fillRect(x(player.time) - 1, top - 6, 2, h);

  const [o, ow, oh] = fit($('#overview'));
  const all = player.duration || 1;
  o.fillStyle = '#2b3036'; o.fillRect((win[0] / all) * ow, 0, Math.max(3, (span / all) * ow), oh);
  o.strokeStyle = '#8f9a63';
  trace(o, 0, 0, all, ow, oh / 2, oh * 0.45);
  if (hasSel()) { o.fillStyle = '#5b95ef55'; o.fillRect((sel[0] / all) * ow, 0, ((sel[1] - sel[0]) / all) * ow, oh); }
  o.fillStyle = '#ff5147'; o.fillRect((player.time / all) * ow, 0, 2, oh);
}
function drawGrid(g, x, h, top, w) {
  const b = project().beat;
  if (!b?.show) return;
  const step = 60 / b.bpm;
  if (x(step) - x(0) < 5) return;
  for (let i = Math.ceil((win[0] - b.offset) / step); b.offset + i * step < win[1]; i++) {
    const strong = ((i % b.num) + b.num) % b.num === 0;
    g.fillStyle = strong ? '#7d848c' : '#3b4046';
    g.fillRect(clamp(x(b.offset + i * step), 0, w), top, 1, h);
  }
}
function follow() {
  if (document.body.dataset.view !== 'studio' || !player.playing) return;
  const t = player.time, span = win[1] - win[0];
  if (t > win[1] || t < win[0]) setWin(t - span * 0.05, span);
  tickMetronome();
  draw();
  requestAnimationFrame(follow);
}
function setWin(start, span) {
  const all = player.duration || 1;
  span = clamp(span, Math.min(0.05, all), all);
  start = clamp(start, 0, all - span);
  win = [start, start + span];
}
const zoomSpan = (z) => { const all = player.duration; return all * (Math.min(0.05, all) / all) ** (z / 100); };
const zoomOf = (span) => { const all = player.duration; return all <= 0.05 ? 0 : (Math.log(span / all) / Math.log(0.05 / all)) * 100; };

function paintAll() { if (!project()) return; buildPeaks(); setWin(win[0], win[1] - win[0]); paintControls(); draw(); }
function paintBusy() { $('#stBusy').hidden = !player.busy; $('#stBusyText').textContent = player.busy; }
function paintTimes() { $('#selA').value = fmt(sel[0], 2); $('#selB').value = fmt(hasSel() ? sel[1] : player.duration, 2); }
function paintControls() {
  const p = project();
  if (!p) return;
  const { fx, track } = p;
  $('#stCover').src = trackCover(track);
  $('#stTitle').textContent = track.title;
  $('#stBack').hidden = !track.part;
  $('#stInfo').hidden = Boolean(track.part);
  const changedLength = player.duration / fx.tempo;
  $('#stSub').textContent = `${track.artist ? `${track.artist}, ` : ''}${fmt(changedLength)}, ${p.main.sampleRate / 1000}kHz ${p.flat.numberOfChannels > 1 ? '스테레오' : '모노'}`;
  $$('[data-fx]').forEach((el) => {
    const v = fx[el.dataset.fx];
    if (el.type === 'checkbox') el.checked = v; else { el.value = v; const out = $('output', el.closest('.knob')); if (out) out.textContent = KNOBS[el.dataset.fx][4](v); }
  });
  $$('[data-eq]').forEach((el) => { el.value = fx.eq[el.dataset.eq]; $('output', el.parentNode).textContent = fx.eq[el.dataset.eq]; });
  $$('[data-seg]').forEach((box) => $$('button', box).forEach((b) => b.setAttribute('aria-pressed', String(fx[box.dataset.seg]) === b.dataset.v)));
  $('#panel8d').hidden = fx.space !== '8d';
  $('#panelSpace').hidden = fx.space !== 'space';
  $('[data-row=wet]').hidden = fx.reverb === 'none';
  $$('#presets button').forEach((b, i) => b.classList.toggle('on', JSON.stringify(fx) === JSON.stringify({ ...defaults(), ...PRESETS[i][1] })));
  const b = p.beat;
  $('#bpm').value = b ? b.bpm : '';
  $('#bpmTo').value = b ? Math.round(b.bpm * fx.tempo * 10) / 10 : '';
  ['#bpmTo', '#bpmHalf', '#bpmTwice', '#beatNum', '#beatHere'].forEach((s) => { $(s).disabled = !b; });
  $('#beatNum').value = b?.num || 4;
  $('#beatShow').checked = Boolean(b?.show);
  $('#undo').disabled = index <= 0;
  $('#redo').disabled = index >= history.length - 1;
  paintTimes();
  if (mode === 'tune') paintTune();
}
function updateLoop() { player.setLoop($('#stLoop').checked && hasSel() ? [...sel] : null); paintTimes(); }

function setBeat(patch) {
  const p = project();
  p.beat = { bpm: 120, offset: 0, num: 4, show: true, ...p.beat, ...patch };
  p.beat.bpm = clamp(Math.round(p.beat.bpm * 10) / 10, 20, 400);
  commit();
  draw();
}
function findBeat() {
  const { flat } = project();
  const l = flat.getChannelData(0);
  const r = flat.numberOfChannels > 1 ? flat.getChannelData(1) : l;
  const mono = new Float32Array(l.length);
  for (let i = 0; i < l.length; i++) mono[i] = (l[i] + r[i]) / 2;
  const found = detectBpm(mono, flat.sampleRate);
  if (!found) return toast('박자를 찾지 못했어요. 음악에 맞춰 두드리기를 눌러 주세요.');
  setBeat(found);
  return toast(`약 ${found.bpm} BPM이에요. 절반이나 두 배로 들리면 ÷2, ×2를 눌러 주세요.`);
}
let taps = [];
function tap() {
  const now = performance.now();
  if (now - taps.at(-1) > 2500) taps = [];
  taps.push(now);
  if (taps.length > 3) setBeat({ bpm: 60000 / ((taps.at(-1) - taps[0]) / (taps.length - 1)) / (player.playing ? project().fx.tempo : 1), ...(player.playing ? { offset: player.time % (60000 / 120000) } : {}) });
}
let nextClick = null;
function tickMetronome() {
  const b = project().beat;
  if (!metronome || !b) { nextClick = null; return; }
  const ctx = audioContext(), t = player.time, step = 60 / b.bpm;
  const i = Math.ceil((t - b.offset) / step);
  const at = b.offset + i * step;
  if (i === nextClick || (at - t) / project().fx.tempo > 0.09) return;
  nextClick = i;
  const o = new OscillatorNode(ctx, { frequency: ((i % b.num) + b.num) % b.num ? 1000 : 1600 });
  const g = new GainNode(ctx, { gain: 0.35 });
  const when = ctx.currentTime + (at - t) / project().fx.tempo;
  g.gain.setValueAtTime(0.35, when); g.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
  o.connect(g).connect(ctx.destination); o.start(when); o.stop(when + 0.06);
}
const snapped = (t, free = false) => { const b = project().beat; if (!snap || !b) return t; const step = 60 / b.bpm; return clamp(b.offset + Math.round((t - b.offset) / step) * step, 0, free ? Infinity : player.duration); };

function buildRacks() {
  $('#presets').innerHTML = PRESETS.map(([name], i) => `<button type="button" data-preset="${i}">${name}</button>`).join('');
  $('#rackTempo').insertAdjacentHTML('beforeend', `${knob('tempo')}${knob('key')}
    <div class="knob"><span>원곡 BPM</span><div class="d-flex gap-1 flex-wrap"><button type="button" class="btn btn-sm btn-metal" id="bpmFind">자동으로 찾기</button><button type="button" class="btn btn-sm btn-metal" id="bpmHalf">÷2</button><button type="button" class="btn btn-sm btn-metal" id="bpmTwice">×2</button><button type="button" class="btn btn-sm btn-metal" id="bpmTap">두드리기</button></div><input type="number" id="bpm" min="20" max="400" step="0.1" aria-label="원곡 BPM"></div>
    <div class="knob"><span>바꿀 BPM</span><span class="fine">숫자를 넣으면 템포가 맞춰져요</span><input type="number" id="bpmTo" min="20" max="400" step="0.1" aria-label="바꿀 BPM"></div>
    <div class="knob"><span>박자 눈금</span><div class="d-flex gap-2 align-items-center flex-wrap"><select id="beatNum" class="form-select form-select-sm w-auto" aria-label="한 마디의 박 수"><option value="2">2박</option><option value="3">3박</option><option value="4">4박</option><option value="6">6박</option></select><button type="button" class="btn btn-sm btn-metal" id="beatHere">지금 위치를 첫 박으로</button></div><span></span></div>
    <label class="chk me-3"><input type="checkbox" id="beatShow"> 눈금 보기</label><label class="chk me-3"><input type="checkbox" id="beatSnap"> 박자에 맞춰 선택</label><label class="chk"><input type="checkbox" id="beatClick"> 메트로놈</label>`);
  $('#rackStereo').insertAdjacentHTML('beforeend', `${knob('balance')}${knob('width')}${check('mono', '모노로 합치기')}${check('swap', '좌우 바꾸기')}
    ${seg('space', [['off', '입체 끔'], ['8d', '8D 회전'], ['space', '헤드폰 공간 음향']])}
    <div id="panel8d">${knob('spin')}${knob('spread')}${seg('dir', [[1, '시계 방향'], [-1, '반대 방향']])}</div>
    <div id="panelSpace">${knob('amount')}<p class="fine">돌비 애트모스처럼 앞, 옆, 뒤, 위에서 들리게 만든 효과예요. 정식 돌비 애트모스 파일은 아니에요.</p></div>
    <p class="fine">입체 효과는 헤드폰이나 이어폰으로 들어야 느껴져요. 어지러우면 한 바퀴 시간을 늘려 주세요.</p>`);
  $('#rackTone').insertAdjacentHTML('beforeend', `<div class="eq">${EQ_BANDS.map((f, i) => `<div><output>0</output><input type="range" id="eq-${i}" data-eq="${i}" min="-12" max="12" step="0.5" aria-label="${f}Hz"><label for="eq-${i}">${f >= 1000 ? `${f / 1000}k` : f}</label></div>`).join('')}</div>
    <div class="cols"><div>${knob('bass')}${knob('clarity')}${check('lowcut', '낮은 웅웅거림 없애기')}</div><div>${knob('loud')}${knob('gain')}</div></div>
    <div class="mt-3"><span>울림</span>${seg('reverb', [['none', '없음'], ['room', '방'], ['plate', '플레이트'], ['hall', '홀'], ['church', '성당']])}${knob('wet')}</div>`);
}

export function initStudio() {
  buildRacks();
  const body = $('#studioBody');
  let fresh = null;
  player.addEventListener('load', () => {
    const p = project();
    if (p && fresh !== p) {
      fresh = p;
      history = [snapshot()]; index = 0; sel = [0, 0]; win = [0, player.duration];
      $('#zoom').value = 0;
    }
    if (document.body.dataset.view === 'studio') showStudio();
  });
  player.addEventListener('render', () => { win = win.map((t) => Math.min(t, player.duration)); if (win[1] - win[0] < 0.01) win = [0, player.duration]; else if (+$('#zoom').value === 0) win = [0, player.duration]; if (document.body.dataset.view === 'studio') { buildPeaks(); draw(); } });
  player.addEventListener('busy', paintBusy);
  player.addEventListener('state', () => { setIcon($('#stPlay'), player.playing ? 'pause' : 'play'); $('#stPlay').setAttribute('aria-label', player.playing ? '일시정지' : '재생'); draw(); if (player.playing) follow(); });
  $('#stPlay').onclick = () => player.toggle();
  $('#stLoop').onchange = updateLoop;
  $('#undo').onclick = () => travel(-1);
  $('#redo').onclick = () => travel(1);
  body.addEventListener('click', (e) => { const n = e.target.dataset.ed; if (n) run(n); });
  $('#appendFile').onchange = (e) => { append(e.target.files[0]); };
  for (const [id, i] of [['#selA', 0], ['#selB', 1]]) $(id).onchange = (e) => { const t = parseTime(e.target.value); if (t !== null) { if (!hasSel() && i === 0) sel[1] = player.duration; sel[i] = clamp(t, 0, player.duration); sel.sort((a, b) => a - b); updateLoop(); } paintTimes(); draw(); };

  // 효과 손잡이: 움직이는 동안 바로 들리고, 손을 떼면 되돌리기에 한 번만 기록한다.
  body.addEventListener('input', (e) => {
    const k = e.target.dataset.fx, i = e.target.dataset.eq;
    if (i !== undefined) { const eq = [...project().fx.eq]; eq[i] = +e.target.value; player.setFx({ eq }); $('output', e.target.parentNode).textContent = eq[i]; }
    if (!k || e.target.type !== 'range') return;
    $('output', e.target.closest('.knob')).textContent = KNOBS[k][4](+e.target.value);
    if (k !== 'tempo' && k !== 'key') player.setFx({ [k]: +e.target.value });
  });
  body.addEventListener('change', async (e) => {
    const k = e.target.dataset.fx;
    if (k === 'tempo' || k === 'key') return changeFx({ [k]: +e.target.value });
    if (k && e.target.type === 'checkbox') return changeFx({ [k]: e.target.checked });
    return k || e.target.dataset.eq !== undefined ? commit() : null;
  });
  body.addEventListener('dblclick', (e) => { const k = e.target.dataset.fx, i = e.target.dataset.eq; if (k && e.target.type === 'range') changeFx({ [k]: defaults()[k] }); if (i !== undefined) { const eq = [...project().fx.eq]; eq[i] = 0; changeFx({ eq }); } });
  $$('[data-seg]').forEach((box) => box.addEventListener('click', (e) => { const v = e.target.dataset.v; if (v) changeFx({ [box.dataset.seg]: box.dataset.seg === 'dir' ? +v : v }); }));
  $('#presets').onclick = (e) => { const i = e.target.dataset.preset; if (i) changeFx({ ...defaults(), ...PRESETS[i][1] }); };
  async function changeFx(patch) {
    try { await apply(project().segs, { ...project().fx, ...patch }); commit(); } catch (err) { toast(err.message, true); paintControls(); }
  }

  $('#bpmFind').onclick = findBeat;
  $('#bpmTap').onclick = tap;
  $('#bpmHalf').onclick = () => setBeat({ bpm: project().beat.bpm / 2 });
  $('#bpmTwice').onclick = () => setBeat({ bpm: project().beat.bpm * 2 });
  $('#bpm').onchange = (e) => { if (+e.target.value) setBeat({ bpm: +e.target.value }); };
  $('#bpmTo').onchange = (e) => { if (+e.target.value) changeFx({ tempo: clamp(+e.target.value / project().beat.bpm, 0.5, 2) }); };
  $('#beatNum').onchange = (e) => setBeat({ num: +e.target.value });
  $('#beatHere').onclick = () => setBeat({ offset: player.time });
  $('#beatShow').onchange = (e) => (project().beat ? setBeat({ show: e.target.checked }) : findBeat());
  $('#beatSnap').onchange = (e) => { snap = e.target.checked; if (snap && !project().beat) findBeat(); };
  $('#beatClick').onchange = (e) => { metronome = e.target.checked; if (metronome && !project().beat) findBeat(); };

  // 파형: 드래그로 고르고, 가장자리를 잡아 고치고, 한 번 누르면 재생 위치가 옮겨진다.
  const wave = $('#wave');
  const timeAt = (e) => { const r = wave.getBoundingClientRect(); return clamp(win[0] + ((e.clientX - r.left) / r.width) * (win[1] - win[0]), 0, player.duration); };
  const edge = (e) => { if (!hasSel()) return -1; const px = (win[1] - win[0]) / wave.clientWidth; const t = timeAt(e); return [0, 1].find((i) => Math.abs(sel[i] - t) < px * 8) ?? -1; };
  let drag = null;
  wave.addEventListener('pointerdown', (e) => { if (e.button) return; wave.setPointerCapture(e.pointerId); const i = edge(e); drag = { x: e.clientX, from: i >= 0 ? sel[1 - i] : timeAt(e), moved: i >= 0 }; });
  wave.addEventListener('pointermove', (e) => {
    if (!drag) { wave.style.cursor = edge(e) >= 0 ? 'ew-resize' : 'text'; return; }
    if (Math.abs(e.clientX - drag.x) > 4) drag.moved = true;
    if (drag.moved) { sel = [snapped(drag.from), snapped(timeAt(e))].sort((a, b) => a - b); paintTimes(); draw(); }
  });
  wave.addEventListener('pointerup', (e) => { if (!drag) return; if (!drag.moved) { sel = [0, 0]; player.seek(timeAt(e)); } drag = null; updateLoop(); draw(); });
  wave.addEventListener('pointercancel', () => { drag = null; });
  const zoomWheel = (e) => {
    e.preventDefault();
    const span = win[1] - win[0];
    if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) { const t = timeAt(e), k = Math.exp(e.deltaY * 0.0015); const next = clamp(span * k, 0.05, player.duration); setWin(t - ((t - win[0]) / span) * next, next); $('#zoom').value = zoomOf(next); } else setWin(win[0] + (e.deltaX / e.currentTarget.clientWidth) * span, span);
    draw();
  };
  for (const el of [wave, $('#tune')]) el.addEventListener('wheel', zoomWheel, { passive: false });
  $('#zoom').oninput = (e) => { const c = hasSel() ? (sel[0] + sel[1]) / 2 : player.time; const span = zoomSpan(+e.target.value); setWin(c - span / 2, span); draw(); };
  const over = $('#overview');
  const jump = (e) => { const r = over.getBoundingClientRect(); const span = win[1] - win[0]; setWin(((e.clientX - r.left) / r.width) * player.duration - span / 2, span); draw(); };
  over.addEventListener('pointerdown', (e) => { over.setPointerCapture(e.pointerId); jump(e); });
  over.addEventListener('pointermove', (e) => { if (e.buttons) jump(e); });

  addEventListener('keydown', (e) => {
    if (document.body.dataset.view !== 'studio' || !project() || e.target.closest('input:not([type=range]):not([type=checkbox]),textarea,select,.modal')) return;
    const mod = e.ctrlKey || e.metaKey;
    const name = mod ? { KeyZ: e.shiftKey ? 'redo' : 'undo', KeyY: 'redo', KeyX: 'cut', KeyC: 'copy', KeyV: 'paste', KeyA: 'all' }[e.code] : { Delete: 'delete', Backspace: 'delete' }[e.code]; // 한글 입력 상태에서도 되도록 글쇠 위치로 판별한다.
    if (mode === 'tune' && !['undo', 'redo'].includes(name)) {
      const move = !mod && { ArrowUp: 1, ArrowDown: -1 }[e.code];
      const side = !mod && { ArrowRight: 1, ArrowLeft: -1 }[e.code];
      const fn = { copy: copyNotes, cut: cutNotes, paste: pasteNotes }[name] || (name === 'delete' ? resetPicked : name === 'all' ? pickAll : e.code === 'Escape' ? pickNone : move && e.target.type !== 'range' ? () => nudge(e.shiftKey ? move * 0.1 : move) : side && e.target.type !== 'range' ? () => slide(side * (e.shiftKey ? 0.01 : 0.05)) : null);
      if (fn) { e.preventDefault(); if (!player.busy) fn(); }
      return;
    }
    if (!name) return;
    e.preventDefault();
    if (name === 'undo') travel(-1); else if (name === 'redo') travel(1); else if (name === 'cut') { run('copy'); run('delete'); } else run(name);
  });
  const resize = new ResizeObserver(() => draw());
  resize.observe(wave);
  resize.observe($('#tune'));
  $('#deckMode').onclick = (e) => { const v = e.target.dataset.v; if (!v) return; setMode(v); if (v === 'tune') openTune(); else draw(); };
  initTune({
    view: () => win,
    redraw: draw,
    snap: snapped,
    commit: async (tune) => {
      const p = project();
      const before = mainLength(p), after = mainLength(p, tune);
      // 음표가 곡의 끝을 넘어가면 그만큼 곡도 길어진다.
      const segs = p.segs.map((s, i) => (i === p.segs.length - 1 && s.src === 'main' && !s.rev && s.e === before ? { ...s, e: after } : s));
      try {
        if (!await player.rebuild(after === before ? p.segs : segs, {}, tune)) return false;
        commit();
        return true;
      } catch (err) { toast(err.message, true); return false; }
    },
  });
  setMode('wave');

  $('#stReset').onclick = async () => {
    if (!project().track.studio) { toast('이미 원본 그대로예요.'); return; }
    if (!await ask({ title: '원본으로 되돌릴까요?', text: '자르기와 음정, 효과가 모두 풀려요. 되돌리기로 다시 가져올 수 있어요.', ok: '원본으로' })) return;
    await apply(edl.whole(project().main.length), defaults(), null);
    sel = [0, 0]; updateLoop(); commit();
  };
  $('#stBack').onclick = () => { location.hash = '#mix'; };
  $('#stInfo').onclick = () => openInfo([project().track.id]);
  $('#stExport').onclick = () => openExport(project().track);
  $('#stCopy').onclick = async () => {
    const p = project();
    const name = await ask({ title: '새 곡으로 저장', text: '지금 들리는 소리 그대로 새 곡이 만들어지고, 원래 곡은 그대로 있어요.', value: `${p.track.title} (편집)`, ok: '저장' });
    if (!name) return;
    try {
      player.busy = '새 곡을 만드는 중'; paintBusy();
      const out = await renderProject(p);
      const audioId = await store.putBlob(new Blob([encodeWav(out, 32)], { type: 'audio/wav' }));
      const { title, artist, album, albumArtist, genre, composer, date, lyrics, coverId } = { ...p.track, title: name };
      const demo = p.track.demo && { ...p.track.demo, n: null };
      await store.saveTrack(store.newTrack({ title, artist, album, albumArtist, genre, composer, date, lyrics: p.fx.tempo === 1 && edl.isWhole(p.segs, p.main.length) && !p.tune?.len ? lyrics : lyrics.replace(/^(\[[\d:.]+\])+/gm, ''), coverId, audioId, duration: out.duration, demo }));
      toast('보관함에 새 곡으로 저장했어요.');
    } catch (err) { toast(err.message, true); } finally { player.busy = ''; paintBusy(); }
  };
}
