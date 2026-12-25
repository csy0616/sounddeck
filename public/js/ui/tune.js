// 스튜디오의 음정 화면. 부른 음을 음표로 보여주고, 음표를 위아래로 끌어 고친다.
// 음표의 시간은 원본 기준이라 앞뒤를 잘라도 어긋나지 않고, 그릴 때만 편집된 시간으로 옮긴다.
import { $, $$, clamp, toast } from '../common.js';
import { player } from '../audio/player.js';
import { listen } from '../audio/tune.js';
import { HOP, bend, cycles, findKey, inKey, isTuned, measure, nearest, vibrato } from '../audio/pitch.js';

const NAMES = ['도', '도#', '레', '레#', '미', '파', '파#', '솔', '솔#', '라', '라#', '시'];
const LETTERS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const OFF = 0.25; // 이만큼(반음) 넘게 벗어나면 어긋난 음으로 본다.
const TOP = 20, GUTTER = 44, SHORT = 0.06; // SHORT: 음표의 가장 짧은 길이(초)
let studio; // { view(), snap(t), commit(tune), redraw() }
let picked = new Set();
let drag = null;
let range = [48, 72]; // 화면에 보이는 음 높이
let whole = [48, 72]; // 확대하지 않았을 때의 범위
let handling = 'step'; // 끌 때의 방식. step: 반음씩, free: 자유롭게, fine: 여섯 배 느리게
let pressing = false; // 미세 조정 버튼을 누르고 있는 중
let tweak = null; // 버튼으로 조금씩 고치는 중인 값. 손을 떼면 한 번에 적용한다.
let seen = null; // 지금 보고 있는 분석 결과
let known = null; // 고른 표시가 가리키는 음표 목록. 되돌리기로 목록이 바뀌면 고른 표시를 지운다.
let pending = null; // 소리를 만드는 동안 먼저 보여줄 음표
let clip = null; // 복사한 음표

const project = () => player.project;
const canvas = () => $('#tune');
const notes = () => drag?.notes || pending || project()?.tune?.notes || project()?.pitch?.notes || [];
const mute = () => project()?.tune?.mute || [];
const key = () => project()?.pitch?.key || 'all';
const sung = (n) => n.p + n.d;
const isOff = (n) => Math.abs(sung(n) - nearest(key(), sung(n))) > OFF;
const nameOf = (midi) => `${NAMES[((midi % 12) + 12) % 12]} ${LETTERS[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
const isMoved = (n) => Boolean(n.d || n.v || n.f || n.q || n.c || n.w);

export async function openTune() {
  const p = project();
  if (!p) return;
  if (!p.pitch) {
    player.busy = '음정을 찾는 중'; player.dispatchEvent(new Event('busy'));
    try {
      p.pitch = await listen(p.main);
      if (p.tune?.key) p.pitch.key = p.tune.key;
    } catch (err) { toast(err.message, true); } finally { player.busy = ''; player.dispatchEvent(new Event('busy')); }
    if (project() !== p) return;
  }
  if (p.pitch && seen !== p.pitch) { seen = p.pitch; known = notes(); picked.clear(); fitRange(); }
  paintTune();
  studio.redraw();
}

function fitRange() {
  const all = notes().flatMap((n) => [n.p, sung(n)]).sort((a, b) => a - b);
  if (!all.length) { range = whole = [48, 72]; return; }
  let lo = Math.floor(all[Math.floor(all.length * 0.01)]) - 2, hi = Math.ceil(all[Math.ceil(all.length * 0.99) - 1]) + 2;
  while (hi - lo < 14) { lo--; if (hi - lo < 14) hi++; }
  whole = [lo, hi];
  zoomPitch();
}
// 음 높이 확대. 고른 음표가 있으면 그 음을 가운데에 둔다.
function zoomPitch(centre) {
  const all = whole[1] - whole[0], span = all * (2 / all) ** ($('#tuneZoom').value / 100);
  const chosen = notes().filter((_, i) => picked.has(i)).map(sung);
  const mid = centre ?? (chosen.length ? chosen.reduce((a, b) => a + b) / chosen.length : (range[0] + range[1]) / 2);
  const lo = clamp(mid - span / 2, whole[0], whole[1] - span);
  range = [lo, lo + span];
}

// 원본의 시간이 편집된 곡의 어디에 놓이는지. 이어 붙인 다른 소리와 거꾸로 한 구간은 음정을 고칠 수 없다.
function pieces() {
  const p = project(), rate = p.main.sampleRate;
  const list = [];
  let at = 0;
  for (const seg of p.segs) {
    if (seg.src === 'main' && !seg.rev) list.push({ s: seg.s / rate, e: seg.e / rate, at: at / rate });
    at += seg.e - seg.s;
  }
  return list;
}
function layout() {
  const el = canvas(), w = el.clientWidth, h = el.clientHeight, win = studio.view();
  const row = (h - TOP) / (range[1] - range[0] + 1);
  return { w, h, row, win, x: (t) => ((t - win[0]) / (win[1] - win[0])) * w, y: (midi) => h - (midi - range[0] + 0.5) * row };
}
function boxes(l) {
  const parts = pieces(), out = [];
  notes().forEach((n, i) => parts.forEach((c) => {
    const s = Math.max(n.a, c.s), e = Math.min(n.b, c.e);
    if (e - s < 0.01) return;
    const a = l.x(c.at + s - c.s), b = l.x(c.at + e - c.s);
    if (b > 0 && a < l.w) out.push({ i, n, a, b, s, e });
  }));
  return out;
}

const sourceAt = (n, t) => n.s + ((t - n.a) / (n.b - n.a)) * (n.e - n.s);

export function drawTune(g, w, h, grid) {
  const p = project();
  if (!p.pitch) return;
  const l = layout(), { row, y } = l;
  g.save(); g.beginPath(); g.rect(0, TOP, w, h - TOP); g.clip(); // 확대해도 시간 눈금을 가리지 않게 한다.
  const black = (m) => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);
  for (let m = Math.floor(range[0]); m <= Math.ceil(range[1]); m++) {
    g.fillStyle = !inKey(key(), m) ? '#08090a' : black(m) ? '#121417' : '#171a1e';
    g.fillRect(0, y(m) - row / 2, w, row);
    g.fillStyle = '#2b3036'; g.fillRect(0, y(m) + row / 2 - 0.5, w, 1);
    if (row > 34) { g.fillStyle = '#4a525a'; g.fillRect(0, y(m) - 0.5, w, 1); } // 확대하면 정확한 음의 자리를 가운데 선으로 보여준다.
  }
  grid(l.x, TOP);
  const { pitch, level } = p.pitch;
  const loud = level.reduce((a, b) => Math.max(a, b), 1e-6);
  const list = boxes(l).sort((x, y) => picked.has(x.i) - picked.has(y.i)), tall = Math.max(10, row);
  for (const { i, n, a, b, s, e } of list) {
    const top = y(sung(n)) - tall / 2, off = isOff(n);
    if (Math.abs(n.d) > 0.02) { g.strokeStyle = '#6b727a'; g.setLineDash([3, 3]); g.strokeRect(a + 0.5, y(n.p) - tall / 2 + 0.5, b - a - 1, tall - 1); g.setLineDash([]); }
    g.fillStyle = off ? '#8c4a1f' : '#27518f'; g.fillRect(a, top, b - a, tall);
    g.fillStyle = off ? '#e08a4a' : '#5b95ef';
    for (let px = Math.max(0, a); px < Math.min(w, b); px += 2) {
      const v = ((level[Math.floor(sourceAt(n, s + ((px - a) / (b - a)) * (e - s)) / HOP)] || 0) / loud) * tall * 0.46;
      g.fillRect(px, top + tall / 2 - v, 2, v * 2);
    }
    if (picked.has(i)) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.strokeRect(a, top, b - a, tall); g.lineWidth = 1; }
  }
  // 음표마다 부른 음의 곡선. 이어진 음표는 곡선도 잇는다.
  const line = (color, width, value) => {
    g.strokeStyle = color; g.lineWidth = width; g.beginPath();
    let before = null;
    for (const { n, a, b, s, e } of [...list].sort((x, y) => x.a - y.a)) {
      let pen = Boolean(before) && Math.abs(before.b - a) < 0.5 && Math.abs(before.n.e - n.s) < 0.02;
      const step = Math.max(1, ((b - a) / (e - s)) * HOP * 0.99);
      for (let px = Math.max(-step, a); px <= Math.min(w + step, b); px += step) {
        const time = s + ((px - a) / (b - a)) * (e - s), v = pitch[Math.round(sourceAt(n, time) / HOP)];
        if (Number.isNaN(v) || v === undefined) { pen = false; continue; }
        if (pen) g.lineTo(px, y(value(v, n, time))); else g.moveTo(px, y(value(v, n, time)));
        pen = true;
      }
      before = { b, n };
    }
    g.stroke(); g.lineWidth = 1;
  };
  const bends = new Map(list.map(({ n }) => [n, bend(pitch, n)]));
  if (list.some(({ n }) => n.d || n.v || n.f || n.q || n.w)) line('#8b9299', 1, (v) => v);
  line('#f1f6cf', 1.75, (v, n, time) => v + (bends.get(n)[Math.round(sourceAt(n, time) / HOP) - Math.round(n.s / HOP)] ?? n.d) + vibrato(n, time));
  if (drag?.box) { g.fillStyle = '#5b95ef33'; g.strokeStyle = '#7fb0ff'; const [a, b, c, d] = drag.box; g.fillRect(a, b, c - a, d - b); g.strokeRect(a, b, c - a, d - b); }
  g.fillStyle = '#0b0c0d66'; g.fillRect(0, TOP, GUTTER, h - TOP); // 곡 맨 앞의 음표가 가려지지 않게 비쳐 보이게 한다.
  g.font = '12px Pretendard,sans-serif';
  for (let m = Math.floor(range[0]); m <= Math.ceil(range[1]); m++) {
    if (row < 13 && black(m)) continue;
    g.fillStyle = inKey(key(), m) ? '#d5dade' : '#6b727a';
    g.fillText(`${LETTERS[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`, 8, y(m) + 4);
  }
  g.restore();
}

export function paintTune() {
  const p = project();
  if (!p?.pitch) return;
  if (!drag && notes() !== known) { known = notes(); picked.clear(); }
  const list = notes(), chosen = [...picked].map((i) => list[i]).filter(Boolean);
  const off = list.filter(isOff).length;
  $('#tuneKey').value = key();
  const text = (n) => {
    const to = Math.round(sung(n)), cents = Math.round((sung(n) - to) * 100);
    return `${nameOf(to)}${cents ? `, ${Math.abs(cents)}센트 ${cents > 0 ? '높아요' : '낮아요'}` : ', 정확해요'}. 길이 ${(n.b - n.a).toFixed(2)}초`;
  };
  $('#tuneInfo').textContent = !list.length ? '음정을 찾지 못했어요. 목소리가 또렷한 소리에서 써 주세요.'
    : chosen.length === 1 ? text(chosen[0]) : chosen.length ? `음표 ${chosen.length}개를 골랐어요.`
      : off ? `음표 ${list.length}개 중 ${off}개가 어긋나 있어요. 주황색 음표예요.` : `음표 ${list.length}개가 모두 음에 맞아요.`;
  $('#tuneAuto').textContent = chosen.length ? '고른 음표 맞추기' : '전체 자동으로 맞추기';
  $('#tuneVib').textContent = chosen.length ? '고른 음표에 바이브레이션 넣기' : '긴 음에 바이브레이션 넣기';
  $('#tuneReset').textContent = chosen.length ? '고른 음표 원래대로' : '음정 모두 원래대로';
  $('#tuneReset').disabled = chosen.length ? !chosen.some(isMoved) : !isTuned(project().tune);
  ['#tuneAuto', '#tuneKey', '#tuneVib'].forEach((s) => { $(s).disabled = !list.length; });
  ['#tuneUp', '#tuneDown', '#tuneCopy', '#tuneCut'].forEach((s) => { $(s).disabled = !chosen.length; });
  paintFine(chosen);
  $('#tunePaste').disabled = clip?.owner !== p.track.id;
  $('#tuneSplit').disabled = $('#tuneCycles').disabled = chosen.length !== 1;
  $('#tuneJoin').disabled = chosen.length < 2;
}

// 고른 음표에 바로 적용되는 막대: [막대, 값을 음표에 쓰기, 음표에서 읽기, 보여줄 글]
const SLIDERS = [
  ['#fineCalm', (v) => ({ v: v / 100 }), (n) => Math.round(n.v * 100), (v) => `${v}%`],
  ['#fineFlow', (v) => ({ f: v / 100 }), (n) => Math.round((n.f || 0) * 100), (v) => `${v}%`],
  ['#fineEven', (v) => ({ q: v / 100 }), (n) => Math.round((n.q || 0) * 100), (v) => `${v}%`],
  ['#vibDepth', (v, n) => ({ ...wave(n), ...(n.w ? { v: n.v } : {}), w: v / 100 }), (n) => Math.round((n.w || 0) * 100), (v) => (v ? `${v}센트` : '없음')],
  ['#vibRate', (v) => ({ r: v }), (n) => n.r || 5.5, (v) => `초당 ${v}번`],
  ['#vibWait', (v) => ({ o: v }), (n) => n.o || 0, (v) => `${v}초 뒤`],
];
// 음의 길이에 어울리는 바이브레이션. 원래 있던 떨림과 섞이면 지저분해져서 원래 떨림은 줄인다.
function wave(n) {
  const length = n.b - n.a;
  return { w: 0.25 + Math.min(0.2, length * 0.1), r: n.r || Math.round((5.5 + 0.3 * Math.sin(n.s * 37)) * 10) / 10, o: n.o ?? Math.round(Math.min(0.35, length * 0.25) * 100) / 100, v: Math.max(n.v, 0.7) };
}
function addVibrato() {
  const list = notes(), fits = (n, i) => (picked.size ? picked.has(i) : n.b - n.a >= 0.5);
  if (!list.some(fits)) return toast('0.5초보다 긴 음표가 없어요. 넣을 음표를 직접 골라 주세요.');
  return commit(list.map((n, i) => (fits(n, i) ? { ...n, ...wave(n) } : n)));
}

// 고른 음표의 음, 시작, 길이를 숫자로 보여준다.
function paintFine(chosen) {
  $('#tuneFine').disabled = !chosen.length;
  const one = chosen.length === 1 ? chosen[0] : null;
  const put = (id, v) => { const el = $(id); el.disabled = !one; if (document.activeElement !== el || !one) el.value = v; };
  put('#fineCent', one ? Math.round(one.d * 100) : '');
  put('#fineStart', one ? (shownTime(one.a) ?? one.a).toFixed(2) : '');
  put('#fineLen', one ? (one.b - one.a).toFixed(2) : '');
  $$('[data-fine=len]').forEach((b) => { b.disabled = !one; });
  for (const [id, , read, text] of SLIDERS) { const v = chosen.length ? read(chosen[0]) : 0; $(id).value = v; $(`${id}Out`).textContent = chosen.length ? text(v) : ''; }
  ['#vibRate', '#vibWait'].forEach((id) => { $(id).disabled = !chosen[0]?.w; });
}
// 버튼을 여러 번 누르거나 누르고 있으면 화면만 먼저 바꾸고, 멈추면 소리를 한 번만 다시 만든다.
async function fine(kind, step) {
  if (!picked.size || (drag && !tweak)) return;
  if (kind[0] !== '#' && Math.abs(step) < 1e-9) return;
  if (tweak && tweak.kind !== kind) await settle();
  tweak ??= { kind, base: notes(), sum: 0 };
  tweak.sum += step;
  const { base, sum } = tweak, [i] = picked;
  if (kind === 'cent') drag = { notes: base.map((n, k) => (picked.has(k) ? { ...n, d: clamp(n.d + sum / 100, -12, 12) } : n)) };
  if (kind === 'start') drag = { notes: slid(base, sum) };
  if (kind === 'len') { const next = stretched(base, i, 'b', base[i].b + sum); drag = { notes: next.list, holes: next.holes }; }
  if (kind[0] === '#') { const write = SLIDERS.find(([id]) => id === kind)[1]; drag = { notes: base.map((n, k) => (picked.has(k) ? { ...n, ...write(sum, n) } : n)) }; }
  clearTimeout(tweak.timer);
  tweak.timer = setTimeout(settle, 260);
  if (pressing) clearTimeout(tweak.timer);
  paintTune(); studio.redraw();
}
async function settle() {
  if (!tweak) return;
  clearTimeout(tweak.timer);
  if (player.busy) { tweak.timer = setTimeout(settle, 80); return; }
  const { kind, base } = tweak, was = drag;
  tweak = null; drag = null;
  if (kind === 'start') await drop(base, was.notes); else await commit(was.notes, [...mute(), ...(was.holes || [])]);
}

async function commit(list, holes = mute()) {
  const sorted = list.map((n, i) => ({ n, on: picked.has(i) })).sort((x, y) => x.n.a - y.n.a);
  const next = { key: key(), notes: sorted.map((x) => x.n), mute: holes };
  const end = Math.max(0, ...next.notes.map((n) => n.b + n.t));
  if (end > project().main.duration) next.len = end;
  const old = [known, picked];
  picked = new Set([...sorted.keys()].filter((i) => sorted[i].on));
  known = pending = next.notes;
  const done = await studio.commit(next);
  pending = null;
  if (!done) [known, picked] = old;
  paintTune(); studio.redraw();
  return done;
}
// 고른 음표(없으면 전체)에 적용한다.
function change(fn, all = false) {
  const list = notes();
  if (!all && !picked.size) return toast('고칠 음표를 먼저 골라 주세요.');
  return commit(list.map((n, i) => (!picked.size || picked.has(i) ? { ...n, ...fn(n) } : n)));
}
export const nudge = (by) => change((n) => ({ d: clamp(Math.abs(by) === 1 ? Math.round(sung(n) + by) - n.p : n.d + by, -12, 12) }));
export function resetPicked() {
  if (!picked.size) { known = null; return studio.commit(null); }
  // 길이는 옆 음표와 겹치지 않는 데까지만 되돌린다.
  const list = notes();
  return commit(list.map((n, i) => (picked.has(i) ? { ...n, d: 0, v: 0, f: 0, q: 0, w: 0, b: Math.min(n.a + n.e - n.s, Math.max(n.b, list[i + 1]?.a ?? Infinity)) } : n)));
}

// 복사, 잘라내기, 붙여넣기. 다른 음표의 박자가 밀리지 않도록, 잘라낸 자리는 비워 두고 붙여넣는 자리는 덮어쓴다.
const home = (n) => [n.a - n.l, n.b + n.t];
export function copyNotes() {
  const list = notes().filter((_, i) => picked.has(i));
  if (!list.length) { toast('복사할 음표를 먼저 골라 주세요.'); return false; }
  clip = { owner: project().track.id, notes: list.map((n) => ({ ...n, a: n.a - list[0].a, b: n.b - list[0].a, c: 1 })) };
  toast(`음표 ${list.length}개를 복사했어요. 붙일 곳의 빈 자리를 누르고 Ctrl+V를 누르세요.`);
  paintTune();
  return true;
}
export function cutNotes() {
  if (!copyNotes()) return null;
  const list = notes(), gone = list.filter((n, i) => picked.has(i) && !n.c);
  const rest = list.filter((_, i) => !picked.has(i));
  picked.clear();
  return commit(rest, [...mute(), ...gone.map(home)]);
}
function crop(n, a, b) {
  const s = sourceAt(n, a), e = sourceAt(n, b);
  return { ...n, a, b, s, e, p: measure(project().pitch.pitch, s, e) || n.p, l: a > n.a ? 0 : n.l, t: b < n.b ? 0 : n.t };
}
// 음표가 들어갈 자리(spans)에 있던 소리를 비운다. 걸친 음표는 겹친 만큼만 잘라낸다.
function clear(list, spans) {
  let rest = list;
  for (const { a: from, b: to } of spans) rest = rest.flatMap((n) => {
    if (n.b <= from || n.a >= to) return [n];
    return [[n.a, Math.min(n.b, from)], [Math.max(n.a, to), n.b]].filter(([a, b]) => b - a >= SHORT).map(([a, b]) => crop(n, a, b));
  });
  const holes = spans.map(({ a, b, l, t }) => {
    const before = Math.max(0, ...rest.filter((n) => n.b <= a).map((n) => n.b)), after = Math.min(Infinity, ...rest.filter((n) => n.a >= b).map((n) => n.a - n.l));
    return [Math.max(before, a - l), Math.max(b, Math.min(after, b + t))];
  });
  return { rest, holes };
}
// 고른 음표를 옆으로 옮긴다. base는 옮기기 전, moved는 옮긴 뒤의 전체 목록이다.
function drop(base, moved) {
  const fresh = moved.filter((_, i) => picked.has(i)).sort((x, y) => x.a - y.a);
  const left = base.filter((n, i) => picked.has(i) && !n.c).map(home);
  const { rest, holes } = clear(base.filter((_, i) => !picked.has(i)), fresh);
  picked = new Set(fresh.keys());
  return commit([...fresh, ...rest], [...mute(), ...left, ...holes]);
}
const slid = (list, by) => {
  const dt = Math.max(by, -Math.min(...list.filter((_, i) => picked.has(i)).map((n) => n.a)));
  return list.map((n, i) => (picked.has(i) ? { ...n, a: n.a + dt, b: n.b + dt, c: 1 } : n));
};
export function slide(by) {
  if (!picked.size) return toast('옮길 음표를 먼저 골라 주세요.');
  return drop(notes(), slid(notes(), by));
}

export async function pasteNotes() {
  if (clip?.owner !== project().track.id) return toast(clip ? '음표는 복사한 곡에만 붙여넣을 수 있어요.' : '먼저 음표를 복사해 주세요.');
  const at = originalTime(studio.snap(player.time));
  if (at === null) return toast('이어 붙인 소리나 거꾸로 한 구간에는 음표를 붙여넣을 수 없어요.');
  const fresh = clip.notes.map((n) => ({ ...n, a: n.a + at, b: n.b + at }));
  const from = fresh[0].a, to = fresh.at(-1).b;
  const { rest, holes } = clear(notes(), [{ a: from, b: to, l: fresh[0].l, t: fresh.at(-1).t }]);
  picked = new Set(fresh.keys());
  const done = await commit([...fresh, ...rest], [...mute(), ...holes]);
  if (done && !player.playing) player.seek(studio.snap(player.time) + to - from); // 이어서 또 붙여넣을 수 있게 끝으로 옮긴다.
  return done;
}
const shownTime = (t) => { const c = pieces().find((x) => t >= x.s - 1e-6 && t <= x.e + 1e-6); return c ? c.at + t - c.s : null; };
const originalTime = (t) => { const c = pieces().find((x) => t >= x.at - 1e-6 && t <= x.at + x.e - x.s + 1e-6); return c ? c.s + t - c.at : null; };

// i번째 음표의 앞이나 뒤 끝을 옮긴다. 옆 음표에 닿으면 그 음표가 그만큼 짧아진다.
function stretched(list, i, side, to) {
  const out = [...list], holes = [];
  const set = (k, patch) => { if (!out[k].c) holes.push(home(out[k])); out[k] = { ...out[k], ...patch, c: 1 }; };
  const n = list[i], near = list[i + (side === 'b' ? 1 : -1)];
  const most = (n.e - n.s) * 8;
  if (side === 'b') {
    const b = clamp(to, n.a + SHORT, Math.min(n.a + most, near ? near.b - SHORT : Infinity));
    set(i, { b });
    if (near && (b > near.a || Math.abs(near.a - n.b) < 1e-4)) set(i + 1, { a: b });
  } else {
    const a = clamp(to, Math.max(0, n.b - most, near ? near.a + SHORT : 0), n.b - SHORT);
    set(i, { a });
    if (near && (a < near.b || Math.abs(near.b - n.a) < 1e-4)) set(i - 1, { b: a });
  }
  return { list: out, holes };
}

export function pickAll() { picked = new Set(notes().keys()); paintTune(); studio.redraw(); }
export function pickNone() { picked.clear(); paintTune(); studio.redraw(); }

function auto() {
  const power = $('#tunePower').value / 100, calm = $('#tuneCalm').value / 100;
  change((n) => ({ d: (nearest(key(), n.p) - n.p) * power, v: calm }), true);
}
function split() {
  const [i] = picked, n = notes()[i];
  // 재생 위치를 원본의 시간으로 되돌려, 고른 음표 안이면 그 자리에서 나눈다.
  const at = originalTime(player.time) ?? -1;
  if (at < n.a + SHORT || at > n.b - SHORT) return toast('나눌 자리를 음표 안에서 정해 주세요. 위쪽 시간 눈금을 누르면 재생 위치가 옮겨져요.');
  const list = [...notes()];
  list.splice(i, 1, crop(n, n.a, at), crop(n, at, n.b));
  picked = new Set([i, i + 1]);
  return commit(list);
}
// 떨림 한 번마다 음표를 나눈다. 크게 벗어난 떨림만 골라 음을 맞출 때 쓴다.
function splitCycles() {
  const [i] = picked, n = notes()[i], cuts = cycles(project().pitch.pitch, n);
  if (!cuts.length) return toast('이 음표에서는 나눌 만큼 뚜렷한 떨림을 찾지 못했어요.');
  const at = (t) => n.a + ((t - n.s) / (n.e - n.s)) * (n.b - n.a), edges = [n.a, ...cuts.map(at), n.b];
  const parts = edges.slice(1).map((b, k) => crop(n, edges[k], b)), list = [...notes()];
  list.splice(i, 1, ...parts);
  picked = new Set(parts.map((_, k) => i + k));
  toast(`떨림마다 ${parts.length}개로 나눴어요. 벗어난 조각만 골라 맞추세요.`);
  return commit(list);
}
function join() {
  const ids = [...picked].sort((a, b) => a - b), list = [...notes()];
  const first = list[ids[0]], last = list[ids.at(-1)];
  const apart = (x, y) => Math.abs(y.s - x.e) > 0.05 || Math.abs(y.a - x.b) > 0.05 || x.c !== y.c;
  if (ids.some((id, k) => k && apart(list[ids[k - 1]], list[id])) || ids.at(-1) - ids[0] !== ids.length - 1) return toast('바로 붙어 있는 음표끼리만 합칠 수 있어요.');
  const p = measure(project().pitch.pitch, first.s, last.e);
  list.splice(ids[0], ids.length, { ...first, e: last.e, b: last.b, t: last.t, p, d: sung(first) - p });
  picked = new Set([ids[0]]);
  return commit(list);
}

export function initTune(hooks) {
  studio = hooks;
  const keys = [['major', '장조'], ['minor', '단조']].flatMap(([mode, label]) => LETTERS.map((l, i) => `<option value="${i}-${mode}">${l} ${label}</option>`));
  $('#tuneKey').innerHTML = `<option value="all">모든 반음</option>${keys.join('')}`;
  $('#tuneKey').onchange = (e) => { project().pitch.key = e.target.value; paintTune(); studio.redraw(); };
  $('#tuneKeyFind').onclick = () => { project().pitch.key = findKey(notes()); paintTune(); studio.redraw(); };
  for (const id of ['#tunePower', '#tuneCalm']) { const show = () => { $(`${id}Out`).textContent = `${$(id).value}%`; }; $(id).oninput = show; show(); }
  $('#tuneAuto').onclick = auto;
  $('#tuneReset').onclick = resetPicked;
  $('#tuneUp').onclick = () => nudge(1);
  $('#tuneDown').onclick = () => nudge(-1);
  $('#tuneSplit').onclick = split;
  $('#tuneCycles').onclick = splitCycles;
  $('#tuneJoin').onclick = join;
  $('#tuneCopy').onclick = copyNotes;
  $('#tuneCut').onclick = cutNotes;
  $('#tunePaste').onclick = pasteNotes;

  $('#tuneHandling').onclick = (e) => { if (e.target.dataset.v) { handling = e.target.dataset.v; paintHandling(); } };
  const paintHandling = () => $$('#tuneHandling button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === handling));
  paintHandling();
  $('#tuneZoom').oninput = () => { zoomPitch(); studio.redraw(); };
  // 버튼은 누르고 있으면 계속 움직인다.
  let hold = 0;
  const letGo = () => { clearTimeout(hold); clearInterval(hold); if (pressing) { pressing = false; if (tweak) tweak.timer = setTimeout(settle, 260); } };
  $$('[data-fine]').forEach((b) => {
    const go = () => fine(b.dataset.fine, +b.dataset.by);
    b.onpointerdown = (e) => { if (e.button) return; letGo(); pressing = true; go(); hold = setTimeout(() => { hold = setInterval(go, 70); }, 400); };
    b.onclick = (e) => { if (!e.detail) go(); }; // 키보드로 눌렀을 때
    b.oncontextmenu = (e) => e.preventDefault(); // 터치로 길게 누를 때 메뉴가 뜨지 않게 한다.
  });
  for (const type of ['pointerup', 'pointercancel', 'blur']) addEventListener(type, letGo);
  const typed = (id, kind, now) => { $(id).onchange = (e) => { const v = parseFloat(e.target.value), n = notes()[[...picked][0]]; if (n && Number.isFinite(v)) fine(kind, v - now(n)); e.target.blur(); }; };
  typed('#fineCent', 'cent', (n) => n.d * 100);
  typed('#fineStart', 'start', (n) => shownTime(n.a) ?? n.a);
  typed('#fineLen', 'len', (n) => n.b - n.a);
  for (const [id] of SLIDERS) $(id).oninput = (e) => { const v = +e.target.value; if (tweak?.kind === id) tweak.sum = 0; fine(id, v); };
  $('#tuneVib').onclick = addVibrato;

  const el = canvas();
  const spot = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const hit = (px, py) => { const l = layout(), tall = Math.max(16, l.row); return boxes(l).findLast((b) => px >= b.a - 1 && px <= b.b + 1 && Math.abs(py - l.y(sung(b.n))) <= tall / 2); };
  // 음표의 양 끝 가까이를 잡으면 길이를 바꾼다.
  const sideOf = (f, px) => { const zone = Math.min(matchMedia('(pointer:coarse)').matches ? 18 : 8, (f.b - f.a) / 4); return px > f.b - zone && Math.abs(f.e - f.n.b) < 1e-6 ? 'b' : px < f.a + zone && Math.abs(f.s - f.n.a) < 1e-6 ? 'a' : null; };
  el.addEventListener('pointerdown', (e) => {
    if (e.button || !project()?.pitch || player.busy || tweak) return;
    const [px, py] = spot(e);
    if (px < GUTTER && py > TOP && $('#tuneZoom').value > 0) { el.setPointerCapture(e.pointerId); drag = { pan: (range[0] + range[1]) / 2, py }; return; } // 확대했을 때 왼쪽 음 이름을 끌면 위아래로 움직인다.
    const found = py > TOP && hit(px, py), more = e.shiftKey || e.ctrlKey || e.metaKey;
    el.setPointerCapture(e.pointerId);
    if (found) {
      if (more) { if (!picked.delete(found.i)) picked.add(found.i); } else if (!picked.has(found.i)) picked = new Set([found.i]);
      const side = more ? null : sideOf(found, px);
      drag = { px, py, base: notes(), lead: found.i, row: layout().row, side };
      if (side) picked = new Set([found.i]);
    } else {
      if (!more) picked.clear();
      drag = { px, py, time: py <= TOP, keep: new Set(picked) };
    }
    paintTune(); studio.redraw();
  });
  el.addEventListener('pointermove', (e) => {
    const [px, py] = spot(e);
    if (!drag) { const f = project()?.pitch && py > TOP && hit(px, py); el.style.cursor = !f ? 'default' : sideOf(f, px) ? 'ew-resize' : 'move'; return; }
    if (tweak) return;
    if (drag.pan) { zoomPitch(drag.pan + (py - drag.py) / layout().row); studio.redraw(); return; }
    const slow = handling === 'fine' ? 1 / 6 : 1;
    if (drag.side) {
      if (!drag.notes && Math.abs(px - drag.px) < 3) return;
      const win = studio.view(), n = drag.base[drag.lead];
      const by = ((px - drag.px) / el.clientWidth) * (win[1] - win[0]) * slow;
      const seen = shownTime(n[drag.side]);
      const to = seen === null ? n[drag.side] + by : n[drag.side] + studio.snap(seen + by, true) - seen;
      const next = stretched(drag.base, drag.lead, drag.side, to);
      drag.notes = next.list; drag.holes = next.holes;
    } else if (drag.base) {
      const dx = px - drag.px, dy = drag.py - py;
      if (!drag.notes && Math.hypot(dx, dy) < 4) return;
      drag.slide ||= Math.abs(dx) > (slow < 1 ? 12 : 6); // 음만 고치려다 박자가 조금씩 밀리지 않게, 옆으로 확실히 끌었을 때만 옮긴다.
      const lead = drag.base[drag.lead];
      let by = (dy / drag.row) * slow;
      if ((handling === 'step') !== e.altKey) by = Math.round(sung(lead) + by) - sung(lead);
      if (Math.abs(dy) < 4 && !drag.lift) by = 0; else drag.lift = true;
      const next = drag.base.map((n, i) => (picked.has(i) ? { ...n, d: clamp(n.d + by, -12, 12) } : n));
      const win = studio.view(), shown = shownTime(lead.a), dt = (dx / el.clientWidth) * (win[1] - win[0]) * slow;
      drag.notes = drag.slide ? slid(next, shown === null ? dt : studio.snap(shown + dt, true) - shown) : next;
    } else if (!drag.time && (drag.box || Math.hypot(px - drag.px, py - drag.py) > 4)) {
      drag.box = [Math.min(px, drag.px), Math.min(py, drag.py), Math.max(px, drag.px), Math.max(py, drag.py)];
      const [a, b, c, d] = drag.box, l = layout();
      picked = new Set([...drag.keep, ...boxes(l).filter((x) => x.b > a && x.a < c && l.y(sung(x.n)) > b - l.row / 2 && l.y(sung(x.n)) < d + l.row / 2).map((x) => x.i)]);
    }
    paintTune(); studio.redraw();
  });
  const end = (e) => {
    if (tweak) return;
    const was = drag;
    drag = null;
    if (!was || was.pan) return;
    if (e.type === 'pointerup' && was.slide) drop(was.base, was.notes);
    else if (e.type === 'pointerup' && was.notes) commit(was.notes, [...mute(), ...(was.holes || [])]);
    else if (e.type === 'pointerup' && !was.base && !was.box) { const win = studio.view(); player.seek(win[0] + (spot(e)[0] / el.clientWidth) * (win[1] - win[0])); }
    paintTune(); studio.redraw();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('dblclick', (e) => { const [px, py] = spot(e); if (py > TOP && hit(px, py)) change((n) => ({ d: nearest(key(), sung(n)) - n.p })); });
}
