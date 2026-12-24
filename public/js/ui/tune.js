// 스튜디오의 음정 화면. 부른 음을 음표로 보여주고, 음표를 위아래로 끌어 고친다.
// 음표의 시간은 원본 기준이라 앞뒤를 잘라도 어긋나지 않고, 그릴 때만 편집된 시간으로 옮긴다.
import { $, clamp, toast } from '../common.js';
import { player } from '../audio/player.js';
import { listen } from '../audio/tune.js';
import { HOP, findKey, inKey, isTuned, measure, nearest } from '../audio/pitch.js';

const NAMES = ['도', '도#', '레', '레#', '미', '파', '파#', '솔', '솔#', '라', '라#', '시'];
const LETTERS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const OFF = 0.25; // 이만큼(반음) 넘게 벗어나면 어긋난 음으로 본다.
const TOP = 20, GUTTER = 44, SHORT = 0.06; // SHORT: 음표의 가장 짧은 길이(초)
let studio; // { view(), snap(t), commit(tune), redraw() }
let picked = new Set();
let drag = null;
let range = [48, 72];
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
const isMoved = (n) => Boolean(n.d || n.v || n.c);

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
  if (!all.length) { range = [48, 72]; return; }
  let lo = Math.floor(all[Math.floor(all.length * 0.01)]) - 2, hi = Math.ceil(all[Math.ceil(all.length * 0.99) - 1]) + 2;
  while (hi - lo < 14) { lo--; if (hi - lo < 14) hi++; }
  range = [lo, hi];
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
  const black = (m) => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);
  for (let m = range[0]; m <= range[1]; m++) {
    g.fillStyle = !inKey(key(), m) ? '#08090a' : black(m) ? '#121417' : '#171a1e';
    g.fillRect(0, y(m) - row / 2, w, row);
    g.fillStyle = '#2b3036'; g.fillRect(0, y(m) + row / 2 - 0.5, w, 1);
  }
  grid(l.x, TOP);
  const { pitch, level } = p.pitch;
  const loud = level.reduce((a, b) => Math.max(a, b), 1e-6);
  const list = boxes(l), tall = Math.max(10, row);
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
        const v = pitch[Math.round(sourceAt(n, s + ((px - a) / (b - a)) * (e - s)) / HOP)];
        if (Number.isNaN(v) || v === undefined) { pen = false; continue; }
        if (pen) g.lineTo(px, y(value(v, n))); else g.moveTo(px, y(value(v, n)));
        pen = true;
      }
      before = { b, n };
    }
    g.stroke(); g.lineWidth = 1;
  };
  if (list.some(({ n }) => n.d || n.v)) line('#8b9299', 1, (v) => v);
  line('#f1f6cf', 1.75, (v, n) => v + n.d - clamp(v - n.p, -1.5, 1.5) * n.v);
  if (drag?.box) { g.fillStyle = '#5b95ef33'; g.strokeStyle = '#7fb0ff'; const [a, b, c, d] = drag.box; g.fillRect(a, b, c - a, d - b); g.strokeRect(a, b, c - a, d - b); }
  g.fillStyle = '#0b0c0d66'; g.fillRect(0, TOP, GUTTER, h - TOP); // 곡 맨 앞의 음표가 가려지지 않게 비쳐 보이게 한다.
  g.font = '12px Pretendard,sans-serif';
  for (let m = range[0]; m <= range[1]; m++) {
    if (row < 13 && black(m)) continue;
    g.fillStyle = inKey(key(), m) ? '#d5dade' : '#6b727a';
    g.fillText(`${LETTERS[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`, 8, y(m) + 4);
  }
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
  $('#tuneReset').textContent = chosen.length ? '고른 음표 원래대로' : '음정 모두 원래대로';
  $('#tuneReset').disabled = chosen.length ? !chosen.some(isMoved) : !isTuned(project().tune);
  ['#tuneAuto', '#tuneKey'].forEach((s) => { $(s).disabled = !list.length; });
  ['#tuneUp', '#tuneDown', '#tuneCopy', '#tuneCut'].forEach((s) => { $(s).disabled = !chosen.length; });
  $('#tunePaste').disabled = clip?.owner !== p.track.id;
  $('#tuneSplit').disabled = chosen.length !== 1;
  $('#tuneJoin').disabled = chosen.length < 2;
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
  return commit(list.map((n, i) => (picked.has(i) ? { ...n, d: 0, v: 0, b: Math.min(n.a + n.e - n.s, Math.max(n.b, list[i + 1]?.a ?? Infinity)) } : n)));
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
export async function pasteNotes() {
  if (clip?.owner !== project().track.id) return toast(clip ? '음표는 복사한 곡에만 붙여넣을 수 있어요.' : '먼저 음표를 복사해 주세요.');
  const at = originalTime(studio.snap(player.time));
  if (at === null) return toast('이어 붙인 소리나 거꾸로 한 구간에는 음표를 붙여넣을 수 없어요.');
  const fresh = clip.notes.map((n) => ({ ...n, a: n.a + at, b: n.b + at }));
  const from = fresh[0].a, to = fresh.at(-1).b;
  const rest = notes().flatMap((n) => {
    if (n.b <= from || n.a >= to) return [n];
    return [[n.a, Math.min(n.b, from)], [Math.max(n.a, to), n.b]].filter(([a, b]) => b - a >= SHORT).map(([a, b]) => crop(n, a, b));
  });
  const before = Math.max(0, ...rest.filter((n) => n.b <= from).map((n) => n.b)), after = Math.min(Infinity, ...rest.filter((n) => n.a >= to).map((n) => n.a - n.l));
  const hole = [Math.max(before, from - fresh[0].l), Math.max(to, Math.min(after, to + fresh.at(-1).t))];
  picked = new Set(fresh.keys());
  const done = await commit([...fresh, ...rest], [...mute(), hole]);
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
  $('#tuneJoin').onclick = join;
  $('#tuneCopy').onclick = copyNotes;
  $('#tuneCut').onclick = cutNotes;
  $('#tunePaste').onclick = pasteNotes;

  const el = canvas();
  const spot = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const hit = (px, py) => { const l = layout(), tall = Math.max(16, l.row); return boxes(l).findLast((b) => px >= b.a - 1 && px <= b.b + 1 && Math.abs(py - l.y(sung(b.n))) <= tall / 2); };
  // 음표의 양 끝 가까이를 잡으면 길이를 바꾼다.
  const sideOf = (f, px) => { const zone = Math.min(8, (f.b - f.a) / 4); return px > f.b - zone && Math.abs(f.e - f.n.b) < 1e-6 ? 'b' : px < f.a + zone && Math.abs(f.s - f.n.a) < 1e-6 ? 'a' : null; };
  el.addEventListener('pointerdown', (e) => {
    if (e.button || !project()?.pitch || player.busy) return;
    const [px, py] = spot(e), found = py > TOP && hit(px, py), more = e.shiftKey || e.ctrlKey || e.metaKey;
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
    if (!drag) { const f = project()?.pitch && py > TOP && hit(px, py); el.style.cursor = !f ? 'default' : sideOf(f, px) ? 'ew-resize' : 'ns-resize'; return; }
    if (drag.side) {
      if (!drag.notes && Math.abs(px - drag.px) < 3) return;
      const win = studio.view(), n = drag.base[drag.lead];
      const by = ((px - drag.px) / el.clientWidth) * (win[1] - win[0]);
      const seen = shownTime(n[drag.side]);
      const to = seen === null ? n[drag.side] + by : n[drag.side] + studio.snap(seen + by, true) - seen;
      const next = stretched(drag.base, drag.lead, drag.side, to);
      drag.notes = next.list; drag.holes = next.holes;
    } else if (drag.base) {
      if (!drag.notes && Math.abs(py - drag.py) < 4) return;
      const lead = drag.base[drag.lead];
      let by = (drag.py - py) / drag.row;
      if (!e.altKey) by = Math.round(sung(lead) + by) - sung(lead); // Alt를 누르면 반음에 붙지 않고 잘게 움직인다.
      drag.notes = drag.base.map((n, i) => (picked.has(i) ? { ...n, d: clamp(n.d + by, -12, 12) } : n));
    } else if (!drag.time && (drag.box || Math.hypot(px - drag.px, py - drag.py) > 4)) {
      drag.box = [Math.min(px, drag.px), Math.min(py, drag.py), Math.max(px, drag.px), Math.max(py, drag.py)];
      const [a, b, c, d] = drag.box, l = layout();
      picked = new Set([...drag.keep, ...boxes(l).filter((x) => x.b > a && x.a < c && l.y(sung(x.n)) > b - l.row / 2 && l.y(sung(x.n)) < d + l.row / 2).map((x) => x.i)]);
    }
    paintTune(); studio.redraw();
  });
  const end = (e) => {
    const was = drag;
    drag = null;
    if (!was) return;
    if (e.type === 'pointerup' && was.notes) commit(was.notes, [...mute(), ...(was.holes || [])]);
    else if (e.type === 'pointerup' && !was.base && !was.box) { const win = studio.view(); player.seek(win[0] + (spot(e)[0] / el.clientWidth) * (win[1] - win[0])); }
    paintTune(); studio.redraw();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('dblclick', (e) => { const [px, py] = spot(e); if (py > TOP && hit(px, py)) change((n) => ({ d: nearest(key(), sung(n)) - n.p })); });
}
