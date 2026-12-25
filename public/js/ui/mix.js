// 작업실: 여러 트랙을 한 화면에 놓고 편집한다. 끌기와 단축키, 트랙 머리, 재생 단추를 맡는다.
import { $, $$, ask, clamp, closeModal, esc, fmt, safeName, saveFile, setIcon, toast } from '../common.js';
import * as store from '../store.js';
import { player } from '../audio/player.js';
import { asTrack, bounce, loadSounds, masterPeaks, meterOf, mixer, soundLength, syncDesk, trackSound, working } from '../audio/mixer.js';
import { endOf, lay, lineAt, trim } from '../audio/arrange.js';
import { encodeWav } from '../audio/codec.js';
import { detectBpm } from '../audio/bpm.js';
import { makeZip } from '../zip.js';
import { uid } from '../common.js';
import { openExport } from './export.js';
import { openStudio } from './studio.js';
import { COLORS, S, canRedo, canUndo, commit, events, newTrack, openMix, pickedClips, redraw, repaint, saveNow, song, trackOf, travel, remake } from './mixState.js';
import { HEAD, drawLanes, drawRuler, lineRest, lineV, lineY, timeOf, view, xOf } from './mixDraw.js';
import { OPS, addFiles, addTracks, louder, makeSample, nudge, pickAll, pickNone, record } from './mixOps.js';
import { initPanel, livePanel, loadPresets, paintPanel } from './mixPanel.js';
import { unmark } from './mixVocal.js';

let drag = null;
let account; // 어느 계정의 작업을 열어 두었는지
const shown = () => document.body.dataset.view === 'mix';
const seconds = () => { const s = song(); return Math.max(20, mixer.length + 20, (60 / s.bpm) * s.num * 16); }; // 화면에서 옮겨 다닐 수 있는 길이
const canvas = () => $('#mixCanvas');

// 박자에 맞추기. free면 그대로 둔다.
function snap(t, free = false) {
  const { bpm, num } = song(), beat = 60 / bpm, step = { bar: beat * num, beat, half: beat / 2, quarter: beat / 4 }[$('#mixSnap').value];
  return free || !step ? Math.max(0, t) : Math.max(0, Math.round(t / step) * step);
}
// 클립의 앞이나 뒤 끝이 눈금이나 다른 클립의 끝에 붙게 한다.
function snapClip(c, dt, free) {
  if (free) return dt;
  const start = c.at + dt, near = 9 / view.pps, edges = song().tracks.flatMap((t) => t.clips.filter((k) => !S.picked.has(k.id)).flatMap((k) => [k.at, endOf(k)]));
  for (const e of edges) { if (Math.abs(start - e) < near) return e - c.at; if (Math.abs(start + c.len - e) < near) return e - c.len - c.at; }
  return snap(start) - c.at;
}

// 화면
export async function showMix() {
  player.pause();
  if (!song() || account !== store.currentUser()?.id || !store.songs.has(song().id) && song().tracks.length) {
    account = store.currentUser()?.id;
    mixer.stop(); mixer.song = null;
    await loadPresets();
    await openMix();
    zoomToFit();
  } else if (await studioChanged()) await remake('고친 소리를 가져오는 중');
  paint();
}
let opened = null; // 스튜디오에서 고치려고 연 원본 { id, before }
async function studioChanged() { const was = opened; opened = null; return was && JSON.stringify(song().sources[was.id]?.studio || null) !== was.before; }

export async function openPart(kind) {
  const c = pickedClips()[0] || trackOf()?.clips[0], src = c && song().sources[c.src];
  if (!src) return toast('고칠 클립을 먼저 골라 주세요.');
  mixer.pause();
  if (player.project?.track.part) player.project = null; // 정리한 내용이 바뀌었을 수 있어 늘 새로 연다.
  opened = { id: src.id, before: JSON.stringify(src.studio || null) };
  const part = { ...store.newTrack(asTrack(src, `part-${src.id}`)), care: src.care, part: true };
  part.keep = () => { const s = song()?.sources[src.id]; if (!s) return; if (part.studio) s.studio = structuredClone(part.studio); else delete s.studio; saveNow(); };
  return openStudio(part, kind);
}

function paint() {
  if (!shown() || !song()) return;
  const s = song();
  const list = [...store.songs.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  $('#mixList').innerHTML = [...(store.songs.has(s.id) ? [] : [s]), ...list].map((x) => `<option value="${x.id}">${esc(x.id === s.id ? s.name : x.name)}</option>`).join('');
  $('#mixList').value = s.id;
  $('#mixEmpty').hidden = s.tracks.length > 0;
  if (document.activeElement !== $('#mixBpm')) $('#mixBpm').value = s.bpm;
  $('#mixNum').value = s.num; $('#mixVol').value = s.bus.master.vol;
  $('#mixUndo').disabled = !canUndo(); $('#mixRedo').disabled = !canRedo();
  $('#mixLoop').setAttribute('aria-pressed', Boolean(mixer.loop));
  $('#mixClick').setAttribute('aria-pressed', mixer.click);
  $('#mixRec').classList.toggle('on', mixer.recording);
  $('#mixRec').setAttribute('aria-label', mixer.recording ? '녹음 끝내기' : '고른 트랙에 녹음');
  $('#mixLine').value = view.line;
  paintHeads(); paintPanel(); draw();
}
function paintHeads() {
  const box = $('#mixHeads');
  if (box.contains(document.activeElement) && document.activeElement.matches('input[type=text]')) return;
  const key = song().tracks.map((t) => t.id).join() + view.tall;
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    box.innerHTML = song().tracks.map((t) => `<div class="mix-head${view.tall < 68 ? ' small' : ''}" data-track="${t.id}" style="height:${view.tall}px">
      <button type="button" class="swatch" data-head="color" aria-label="트랙 색 바꾸기"></button><button type="button" class="name" data-head="name" title="두 번 누르면 이름을 바꿔요"></button><button type="button" class="more" data-head="menu" aria-label="트랙 메뉴">⋯</button>
      <div class="ctl"><button type="button" data-head="mute" aria-label="음소거">M</button><button type="button" data-head="solo" aria-label="이 트랙만 듣기">S</button><input type="range" data-head="vol" min="0" max="100" step="0.5" aria-label="트랙 볼륨"><output></output></div>
      <div class="ctl low"><span class="meter"><i></i></span><input type="range" class="pan" data-head="pan" min="-1" max="1" step="0.02" aria-label="좌우 위치"><output></output></div></div>`).join('');
  }
  for (const t of song().tracks) {
    const el = $(`[data-track="${t.id}"]`, box);
    el.classList.toggle('on', t.id === S.track);
    el.style.setProperty('--color', t.color);
    $('[data-head=name]', el).textContent = t.name;
    $('[data-head=mute]', el).setAttribute('aria-pressed', t.mute); $('[data-head=solo]', el).setAttribute('aria-pressed', t.solo);
    paintFader(el, t);
  }
}
// 페이더는 0dB 근처를 넓게, 아주 작은 소리 쪽을 좁게 쓴다.
const toFader = (db) => (db >= -12 ? 50 + ((db + 12) / 24) * 50 : Math.max(0, 50 * (1 - (-12 - db) / 48))), fromFader = (x) => (x >= 50 ? -12 + ((x - 50) / 50) * 24 : x <= 0 ? -100 : -12 - (1 - x / 50) * 48);
function paintFader(el, t) {
  const vol = $('[data-head=vol]', el), pan = $('[data-head=pan]', el);
  if (!vol.matches(':active')) vol.value = toFader(t.vol);
  if (!pan.matches(':active')) pan.value = t.pan;
  vol.nextElementSibling.textContent = t.vol <= -99 ? '−∞' : `${t.vol > 0 ? '+' : ''}${Math.round(t.vol * 10) / 10}`;
  pan.nextElementSibling.textContent = Math.abs(t.pan) < 0.01 ? '가운데' : `${t.pan < 0 ? '왼' : '오'} ${Math.round(Math.abs(t.pan) * 100)}`;
}

let queued = false;
function draw() { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; if (!shown() || !song()) return; drawRuler($('#mixRuler')); drawLanes(canvas(), drag); paintNow(); paintScroll(); }); }
function paintNow() {
  const t = mixer.time, x = xOf(t), { bpm, num } = song(), beat = Math.floor((t * bpm) / 60 + 1e-6);
  $('#mixNow').style.transform = `translateX(${x}px)`; $('#mixNow').hidden = x < -1 || x > canvas().clientWidth;
  $('#mixTime').textContent = fmt(t, 2); $('#mixBars').textContent = `${Math.floor(beat / num) + 1}.${(beat % num) + 1}`;
}
function live() {
  if (!shown() || !song()) return;
  const moving = mixer.playing || mixer.recording;
  if (moving) {
    const x = xOf(mixer.time), w = canvas().clientWidth;
    if (!drag && (x > w * 0.96 || x < 0)) { view.t0 = clamp(mixer.time - (w * 0.06) / view.pps, 0, Infinity); draw(); }
    if (mixer.recording) draw();
    paintNow();
  }
  const bar = (el, v) => { el.style.transform = `scaleX(${v > 0 ? clamp(1 + (20 * Math.log10(v)) / 54, 0, 1) : 0})`; el.classList.toggle('hot', v > 0.99); };
  for (const t of song().tracks) { const el = $(`[data-track="${t.id}"] .meter i`); if (el) bar(el, meterOf(t.id)?.peak || 0); }
  masterPeaks().forEach((v, i) => bar($$('#mixMeter i')[i], v));
  livePanel();
  if (moving) requestAnimationFrame(live);
}

// 확대와 이동
function zoomTo(pps, x = canvas().clientWidth / 2) { const t = timeOf(x); view.pps = clamp(pps, 1.5, 4000); view.t0 = clamp(t - x / view.pps, 0, Math.max(0, seconds() - 1)); $('#mixZoom').value = (Math.log(view.pps / 1.5) / Math.log(4000 / 1.5)) * 100; draw(); }
function zoomToFit() { view.t0 = 0; const w = canvas().clientWidth || 900; zoomTo(w / Math.max(16, mixer.length * 1.04), 0); }
let scrolling = false;
function paintScroll() { const el = $('#mixScroll'), inner = el.firstElementChild, w = `${Math.round(seconds() * Math.min(view.pps, 1e6 / seconds()))}px`; if (inner.style.width !== w) inner.style.width = w; const k = parseFloat(w) / seconds(); if (Math.abs(el.scrollLeft - view.t0 * k) > 1.5) { scrolling = true; el.scrollLeft = view.t0 * k; } }

// 트랙 메뉴와 클립 메뉴
function openMenu(e, items) {
  const menu = $('#mixMenu');
  menu.innerHTML = items.map(([label, , off]) => (label ? `<li><button class="dropdown-item" ${off ? 'disabled' : ''}>${esc(label)}</button></li>` : '<li><hr class="dropdown-divider"></li>')).join('');
  $$('li', menu).forEach((li, i) => { const b = $('button', li); if (b) b.onclick = () => { closeMenu(); items[i][1](); }; });
  menu.classList.add('show');
  menu.style.cssText = `position:fixed;z-index:60;left:${Math.min(e.clientX, innerWidth - menu.offsetWidth - 8)}px;top:${Math.max(8, Math.min(e.clientY, innerHeight - menu.offsetHeight - 8))}px`;
}
const closeMenu = () => $('#mixMenu').classList.remove('show');
function clipMenu(e) {
  const on = S.picked.size > 0, tab = (name) => () => { S.tab = name; repaint(); };
  openMenu(e, [['재생 위치에서 나누기', OPS.split], ['복사', OPS.copy, !on], ['잘라내기', OPS.cut, !on], ['붙여넣기', OPS.paste], ['이어서 복제', OPS.double, !on], [''], ['페이드 넣기', OPS.fade, !on], ['크로스페이드', OPS.cross, S.picked.size < 2], ['합치기', OPS.join, S.picked.size < 2], ['클립 끄고 켜기', OPS.mute, !on], [''], ['음정 고치기', () => openPart('tune'), !on], ['보컬 정리', tab('vocal'), !on], ['지우기', OPS.remove, !on]]);
}
function trackMenu(e, t) {
  const list = song().tracks, i = list.indexOf(t), move = (d) => () => { list.splice(i, 1); list.splice(i + d, 0, t); commit(); };
  openMenu(e, [['이름 바꾸기', () => rename(t)], ['이 트랙에 파일 넣기', () => pickFiles(t.id)], ['트랙 복제', () => { const copy = structuredClone(t); copy.id = uid(); copy.name = `${t.name} 2`; copy.clips.forEach((c) => { c.id = uid(); }); list.splice(i + 1, 0, copy); S.track = copy.id; commit(); }], ['이 트랙 클립 모두 고르기', () => { S.picked = new Set(t.clips.map((c) => c.id)); repaint(); }], ['위로 옮기기', move(-1), !i], ['아래로 옮기기', move(1), i === list.length - 1], [''], ['트랙 지우기', () => { list.splice(i, 1); t.clips.forEach((c) => S.picked.delete(c.id)); S.track = list[Math.min(i, list.length - 1)]?.id || null; commit(); }]]);
}
async function rename(t) { const v = await ask({ title: '트랙 이름', value: t.name }); if (v) { t.name = v; commit({ quiet: true }); } }
let fileTrack = null, fileAt = 0;
function pickFiles(trackId = null) { fileTrack = trackId; fileAt = trackId ? mixer.time : 0; $('#mixFile').click(); }

// 내보내기
const about = () => ({ ...store.newTrack({ title: song().name, demo: null }), studio: null });
async function toLibrary() {
  const name = await ask({ title: '보관함에 새 곡으로 넣기', text: '모든 트랙을 섞은 소리가 새 곡으로 들어가요. 이 작업은 그대로 있어요.', value: song().name, ok: '넣기' });
  if (!name) return;
  await working('곡을 만드는 중', async () => { const out = await bounce(); await store.saveTrack(store.newTrack({ title: name, audioId: await store.putBlob(new Blob([encodeWav(out, 32)], { type: 'audio/wav' })), duration: out.duration })); });
  toast('보관함에 새 곡으로 넣었어요.');
}
async function stems() {
  const files = [];
  await working('트랙마다 저장하는 중', async () => { for (const [i, t] of song().tracks.entries()) if (t.clips.length) files.push({ name: `${String(i + 1).padStart(2, '0')} ${safeName(t.name)}.wav`, blob: new Blob([encodeWav(await bounce({ only: t.id }), 24)], { type: 'audio/wav' }) }); });
  if (!files.length) return toast('먼저 트랙에 소리를 넣어 주세요.');
  return await saveFile(`${safeName(song().name)} 트랙별.zip`, await makeZip(files)) && toast('트랙마다 따로 저장했어요. 다른 편집 앱에서도 0초에 맞춰 놓으면 그대로 맞아요.');
}
function findTempo() {
  const t = trackOf() || song().tracks[0];
  if (!t?.clips.length) return toast('먼저 드럼이나 반주가 있는 트랙을 골라 주세요.');
  const got = detectBpm(trackSound(t), song().rate);
  if (!got) return toast('박자를 찾지 못했어요. 드럼처럼 박자가 또렷한 트랙을 골라 주세요.');
  song().bpm = got.bpm;
  commit();
  return toast(`‘${t.name}’에서 약 ${got.bpm} BPM을 찾았어요. 절반이나 두 배로 느껴지면 숫자를 고쳐 주세요.`);
}
function openPick() {
  const list = [...store.tracks.values()].sort((a, b) => b.addedAt - a.addedAt);
  $('#pickList').innerHTML = list.length ? list.map((t) => `<label class="pick"><input type="checkbox" value="${t.id}"><span><b>${esc(t.title)}</b>${esc([t.artist, t.album].filter(Boolean).join(' · '))}</span><em>${fmt(t.duration)}</em></label>`).join('') : '<p>보관함이 비어 있어요. 음악 파일을 먼저 추가해 주세요.</p>';
  bootstrap.Modal.getOrCreateInstance('#pickModal').show();
}
const COMMANDS = {
  new: async () => { await openMix('new'); zoomToFit(); }, sample: async () => { await makeSample(); zoomToFit(); },
  rename: async () => { const v = await ask({ title: '작업 이름', value: song().name }); if (v) { song().name = v; commit({ quiet: true }); } },
  remove: async () => { if (!await ask({ title: '이 작업을 지울까요?', text: `‘${song().name}’와 여기에만 있는 소리가 지워지고 되돌릴 수 없어요. 보관함의 곡은 남아요.`, ok: '지우기' })) return; const { id } = song(); mixer.stop(); song().tracks = []; await store.removeSong(id); mixer.song = null; await openMix(); zoomToFit(); },
  files: () => pickFiles(), pick: openPick, export: () => (mixer.length ? openExport(about(), () => bounce()) : toast('먼저 트랙에 소리를 넣어 주세요.')), library: toLibrary, stems,
};

// 클립 위의 어디를 잡았는지
const spot = (e) => { const r = canvas().getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
function hit(px, py, coarse) {
  const row = Math.floor(py / view.tall), t = song().tracks[row];
  if (!t) return { row: -1 };
  const c = [...t.clips].sort((a, b) => S.picked.has(b.id) - S.picked.has(a.id) || b.at - a.at).find((k) => px >= xOf(k.at) - 3 && px <= xOf(endOf(k)) + 3);
  if (!c) return { row, t };
  const a = xOf(c.at), b = xOf(endOf(c)), y = py - row * view.tall - 2, zone = Math.min(coarse ? 16 : 7, (b - a) / 4);
  if (S.picked.has(c.id) && b - a > 40 && y > HEAD - 3 && y < HEAD + (coarse ? 26 : 16)) {
    const reach = coarse ? 16 : 9;
    if (Math.abs(px - Math.max(a + 5, xOf(c.at + c.fi))) < reach) return { row, t, c, part: 'fi' };
    if (Math.abs(px - Math.min(b - 5, xOf(endOf(c) - c.fo))) < reach) return { row, t, c, part: 'fo' };
  }
  const src = song().sources[c.src];
  if (y > view.tall - 16 && src?.care && c.speed === 1 && !src.studio) for (const kind of ['breaths', 'pops', 'clicks']) { const m = (src.care[kind] || []).find(([x, z]) => px >= xOf(c.at + x - c.s) - 3 && px <= Math.max(xOf(c.at + z - c.s), xOf(c.at + x - c.s) + 3) + 3); if (m) return { row, t, c, part: 'mark', mark: { src, kind, m } }; }
  return { row, t, c, part: px < a + zone ? 'l' : px > b - zone ? 'r' : 'body' };
}
const cursors = { l: 'ew-resize', r: 'ew-resize', fi: 'ew-resize', fo: 'ew-resize', mark: 'pointer', body: 'grab' };
const neighbours = (t, c) => { const others = t.clips.filter((k) => !S.picked.has(k.id)); return { left: others.filter((k) => endOf(k) <= c.at + 0.001).sort((a, b) => endOf(b) - endOf(a))[0], right: others.filter((k) => k.at >= endOf(c) - 0.001).sort((a, b) => a.at - b.at)[0] }; };
// 끄는 동안 보여줄 배치. 손을 놓기 전에는 실제 기록을 바꾸지 않는다.
function preview(d, dt, rows) {
  const tracks = song().tracks, live = tracks.map((t) => ({ ...t, clips: d.copy ? [...t.clips] : t.clips.filter((c) => !S.picked.has(c.id)) }));
  tracks.forEach((t, i) => { for (const c of t.clips) if (S.picked.has(c.id)) live[i + rows].clips.push({ ...c, at: c.at + dt }); });
  return live;
}
function resize(side, by) {
  return song().tracks.map((t) => ({ ...t, clips: t.clips.map((c) => { if (!S.picked.has(c.id)) return c; const n = neighbours(t, c); return trim(c, side, by, soundLength(c), side === 'l' ? n.left : n.right); }) }));
}
const take = (tracks) => { song().tracks.forEach((t, i) => { t.clips = tracks[i].clips; }); };

function initLanes() {
  const el = canvas();
  el.addEventListener('pointerdown', (e) => {
    closeMenu();
    if (e.button || !song()?.tracks.length || mixer.busy || mixer.recording) return;
    const [px, py] = spot(e), h = hit(px, py, e.pointerType === 'touch'), more = e.shiftKey || e.ctrlKey || e.metaKey;
    el.setPointerCapture(e.pointerId); el.focus({ preventScroll: true });
    if (h.t) S.track = h.t.id;
    if (view.line && h.t) { // 자동 조절선
      const list = h.t.auto[view.line] || [], i = list.findIndex((p) => Math.hypot(xOf(p.t) - px, lineY(h.row, view.line, p.v) - py) < (e.pointerType === 'touch' ? 20 : 10));
      drag = { line: true, t: h.t, row: h.row, base: list, i, px, py };
    } else if (h.part === 'mark') { unmark(h.mark.src, h.mark.kind, h.mark.m); return; }
    else if (h.c) {
      const was = S.picked.has(h.c.id);
      if (more) { if (was) S.picked.delete(h.c.id); else S.picked.add(h.c.id); } else if (!was) S.picked = new Set([h.c.id]);
      drag = S.picked.has(h.c.id) ? { px, py, row: h.row, c: h.c, part: h.part, only: was && !more ? h.c.id : null } : null;
    } else if (e.pointerType === 'touch') drag = { pan: view.t0, px, py, top: $('#mixArrange').scrollTop, touch: true };
    else { const keep = more ? new Set(S.picked) : new Set(); if (!more) S.picked.clear(); drag = { px, py, keep, empty: true }; }
    repaint();
  });
  el.addEventListener('pointermove', (e) => {
    if (!song()) return;
    const [px, py] = spot(e), free = e.shiftKey || $('#mixSnap').value === 'off';
    if (!drag) { const h = hit(px, py); el.style.cursor = view.line ? 'crosshair' : cursors[h.part] || 'default'; return; }
    if (drag.touch) { view.t0 = clamp(drag.pan - (px - drag.px) / view.pps, 0, seconds()); $('#mixArrange').scrollTop -= e.movementY; drag.moved ||= Math.abs(px - drag.px) > 6; draw(); return; }
    if (!drag.moved && Math.hypot(px - drag.px, py - drag.py) < 4) return;
    drag.moved = true;
    const dt = (px - drag.px) / view.pps;
    if (drag.line) {
      const v = lineV(drag.row, view.line, py), list = drag.base.filter((_, i) => i !== drag.i), t = Math.max(0, snap(timeOf(px), free));
      drag.t.auto[view.line] = [...list.filter((p) => Math.abs(p.t - t) > 0.004), { t, v: round(v) }].sort((a, b) => a.t - b.t);
    } else if (drag.empty) {
      const box = [Math.min(px, drag.px), Math.min(py, drag.py), Math.max(px, drag.px), Math.max(py, drag.py)];
      drag.box = box;
      S.picked = new Set(drag.keep);
      song().tracks.forEach((t, i) => { if ((i + 1) * view.tall > box[1] && i * view.tall < box[3]) t.clips.forEach((c) => { if (xOf(endOf(c)) > box[0] && xOf(c.at) < box[2]) S.picked.add(c.id); }); });
    } else if (drag.part === 'body') {
      const list = pickedClips(), rowsOf = song().tracks.map((t, i) => (t.clips.some((c) => S.picked.has(c.id)) ? i : -1)).filter((i) => i >= 0);
      const rows = clamp(Math.floor(py / view.tall) - drag.row, -rowsOf[0], song().tracks.length - 1 - rowsOf.at(-1));
      const by = Math.max(-Math.min(...list.map((c) => c.at)), Math.abs(px - drag.px) < 5 && rows ? 0 : snapClip(drag.c, dt, free));
      drag.copy = e.altKey; drag.by = by; drag.rows = rows; drag.tracks = preview(drag, by, rows);
    } else if (drag.part === 'l' || drag.part === 'r') {
      const edge = drag.part === 'l' ? drag.c.at : endOf(drag.c);
      drag.tracks = resize(drag.part, snap(edge + dt, free) - edge);
    } else {
      const v = drag.c[drag.part] + (drag.part === 'fi' ? dt : -dt);
      drag.tracks = song().tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (S.picked.has(c.id) ? { ...c, [drag.part]: clamp(v, 0, c.len - c[drag.part === 'fi' ? 'fo' : 'fi']) } : c)) }));
    }
    draw();
  });
  const round = (v) => Math.round(v * 100) / 100;
  const end = (e) => {
    const d = drag, ok = e.type === 'pointerup';
    drag = null;
    if (!d) return;
    if (d.line) {
      if (!d.moved && ok && d.i < 0) { const [px, py] = spot(e); d.t.auto[view.line] = [...d.base, { t: timeOf(px), v: round(lineV(d.row, view.line, py)) }].sort((a, b) => a.t - b.t); d.moved = true; }
      if (!ok) d.t.auto[view.line] = d.base;
      if (d.moved) commit(); else repaint();
      return;
    }
    if (!ok || !d.moved) { if (ok && d.only) S.picked = new Set([d.only]); if (ok && (d.empty || d.touch)) { S.picked.clear(); if (!S.range) mixer.seek(snap(timeOf(d.px), e.shiftKey)); } repaint(); return; }
    if (d.part === 'body' && d.tracks && (d.by || d.rows)) {
      const fresh = [];
      take(song().tracks.map((t, i) => {
        const from = song().tracks[i - d.rows], mine = (from?.clips || []).filter((c) => S.picked.has(c.id)).map((c) => ({ ...c, at: c.at + d.by, ...(d.copy ? { id: uid() } : {}) }));
        fresh.push(...mine);
        return { clips: lay(d.copy ? t.clips : t.clips.filter((c) => !S.picked.has(c.id)), mine) };
      }));
      S.picked = new Set(fresh.map((c) => c.id));
      if (fresh.length) S.track = song().tracks.find((t) => t.clips.some((c) => c.id === fresh[0].id))?.id;
      commit();
    } else if (d.tracks && d.part !== 'body') { take(d.tracks); commit(); } else repaint();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('dblclick', (e) => {
    const [px, py] = spot(e), h = hit(px, py);
    if (view.line && h.t) { const list = h.t.auto[view.line] || [], near = list.filter((p) => Math.hypot(xOf(p.t) - px, lineY(h.row, view.line, p.v) - py) < 12); if (near.length) { const rest = list.filter((p) => !near.includes(p)); if (rest.length) h.t.auto[view.line] = rest; else delete h.t.auto[view.line]; commit(); } } else if (h.c && h.part === 'body') openPart('tune');
  });
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!song()?.tracks.length) return; const h = hit(...spot(e)); if (h.t) S.track = h.t.id; if (h.c && !S.picked.has(h.c.id)) S.picked = new Set([h.c.id]); repaint(); clipMenu(e); });

  // 눈금: 누르면 재생 위치, 끌면 구간
  const ruler = $('#mixRuler');
  let mark = null;
  const at = (e) => timeOf(e.clientX - ruler.getBoundingClientRect().left);
  ruler.addEventListener('pointerdown', (e) => {
    if (e.button || !song()) return;
    ruler.setPointerCapture(e.pointerId);
    const t = at(e), near = 7 / view.pps, edge = S.range?.findIndex((x) => Math.abs(x - t) < near) ?? -1;
    mark = { from: edge >= 0 ? S.range[1 - edge] : t, x: e.clientX, moved: edge >= 0 };
  });
  ruler.addEventListener('pointermove', (e) => {
    if (!mark) return;
    if (Math.abs(e.clientX - mark.x) > 4) mark.moved = true;
    if (!mark.moved) return;
    const free = e.shiftKey || $('#mixSnap').value === 'off', r = [snap(mark.from, free), snap(at(e), free)].sort((a, b) => a - b);
    S.range = r[1] - r[0] > 0.01 ? r : null;
    draw();
  });
  ruler.addEventListener('pointerup', (e) => { const m = mark; mark = null; if (!m) return; if (!m.moved) { S.range = null; if (mixer.loop) mixer.setLoop(null); mixer.seek(Math.max(0, at(e))); } else if (S.range) { S.picked.clear(); if (mixer.loop) mixer.setLoop(S.range); } repaint(); });
  ruler.addEventListener('pointercancel', () => { mark = null; });
  const wheel = (e) => {
    if (!song()) return;
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomTo(view.pps * Math.exp(-e.deltaY * 0.002), e.clientX - canvas().getBoundingClientRect().left); return; }
    const by = e.shiftKey ? e.deltaY || e.deltaX : Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : 0;
    if (by) { e.preventDefault(); view.t0 = clamp(view.t0 + by / view.pps, 0, seconds()); draw(); }
  };
  $('#mixLanes').addEventListener('wheel', wheel, { passive: false });
  $('#mixScroll').addEventListener('scroll', (e) => { if (scrolling) { scrolling = false; return; } view.t0 = (e.target.scrollLeft / e.target.scrollWidth) * seconds(); draw(); });
}

function initHeads() {
  const box = $('#mixHeads');
  const of = (e) => trackOf(e.target.closest('[data-track]')?.dataset.track);
  box.addEventListener('click', (e) => {
    const t = of(e), what = e.target.dataset.head;
    if (!t) return;
    const same = S.track === t.id;
    S.track = t.id;
    if (!same) S.picked.clear();
    if (what === 'mute' || what === 'solo') { t[what] = !t[what]; syncDesk(); commit({ quiet: true }); } else if (what === 'color') { t.color = COLORS[(COLORS.indexOf(t.color) + 1) % COLORS.length]; commit({ quiet: true }); } else if (what === 'menu') { repaint(); trackMenu(e, t); } else repaint();
  });
  box.addEventListener('dblclick', (e) => { const t = of(e), what = e.target.dataset.head; if (!t) return; if (what === 'name') rename(t); if (what === 'vol' || what === 'pan') { t[what] = 0; syncDesk(); commit({ quiet: true }); } });
  box.addEventListener('input', (e) => { const t = of(e), what = e.target.dataset.head; if (!t || !what) return; if (what === 'vol') { const v = fromFader(+e.target.value); t.vol = Math.abs(v) < 0.4 ? 0 : Math.round(v * 10) / 10; } else t.pan = Math.abs(+e.target.value) < 0.05 ? 0 : +e.target.value; paintFader(e.target.closest('.mix-head'), t); syncDesk(); });
  box.addEventListener('change', () => commit({ quiet: true }));
  box.addEventListener('contextmenu', (e) => { const t = of(e); if (t) { e.preventDefault(); S.track = t.id; repaint(); trackMenu(e, t); } });
  $('#mixAddTrack').onclick = () => { S.track = newTrack(`트랙 ${song().tracks.length + 1}`).id; commit(); };
}

function keys(e) {
  if (!shown() || !song() || e.altKey || e.target.closest('input:not([type=range]):not([type=checkbox]),textarea,select,.modal') || $('.modal.show')) return;
  if (e.code === 'Escape' && $('#mixMenu.show')) { closeMenu(); return; }
  const mod = e.ctrlKey || e.metaKey, range = e.target.type === 'range';
  const run = mod ? { KeyZ: () => travel(e.shiftKey ? 1 : -1), KeyY: () => travel(1), KeyC: OPS.copy, KeyX: OPS.cut, KeyV: OPS.paste, KeyD: OPS.double, KeyA: pickAll }[e.code]
    : { Space: e.target.matches('button:focus-visible') ? null : () => $('#mixPlay').click(), Delete: OPS.remove, Backspace: OPS.remove, KeyS: OPS.split, KeyM: OPS.mute, KeyR: () => record(), KeyL: () => $('#mixLoop').click(), Home: () => mixer.seek(0), Escape: pickNone, ArrowLeft: range ? null : () => nudge(e.shiftKey ? -0.1 : -0.01), ArrowRight: range ? null : () => nudge(e.shiftKey ? 0.1 : 0.01), ArrowUp: range || !S.picked.size ? null : () => louder(1), ArrowDown: range || !S.picked.size ? null : () => louder(-1) }[e.code];
  if (!run) return;
  e.preventDefault();
  if (mixer.busy || (mixer.recording && !['KeyR', 'Space'].includes(e.code))) return;
  if (mixer.recording) record(); else run();
}

export function initMix() {
  initLanes(); initHeads();
  initPanel({
    studio: openPart, resized: draw,
    showLine: (name) => { view.line = name; paint(); },
    move: (by) => nudge(by),
    resize: (len) => { const c = pickedClips()[0]; take(resize('r', len - c.len)); commit(); },
  });
  events.addEventListener('change', () => { if (shown()) paint(); });
  events.addEventListener('draw', draw);
  mixer.addEventListener('busy', () => { $('#mixBusy').hidden = !mixer.busy; $('#mixBusy span:last-child').textContent = mixer.busy; });
  mixer.addEventListener('state', () => { setIcon($('#mixPlay'), mixer.playing ? 'pause' : 'play'); $('#mixPlay').setAttribute('aria-label', mixer.playing ? '일시정지' : '재생'); paint(); requestAnimationFrame(live); });
  player.addEventListener('state', () => { if (player.playing && mixer.playing) mixer.pause(); });
  $('#volume').addEventListener('input', (e) => mixer.setVolume(+e.target.value));
  mixer.setVolume(+$('#volume').value);

  $('#mixPlay').onclick = () => { if (mixer.recording) return record(); if (mixer.busy) return null; if (!mixer.playing) player.pause(); return Promise.resolve(mixer.toggle()).catch((err) => toast(err.message, true)); };
  $('#mixHome').onclick = () => { view.t0 = 0; mixer.seek(0); };
  $('#mixRec').onclick = () => { player.pause(); record(); };
  $('#mixLoop').onclick = () => { if (mixer.loop) mixer.setLoop(null); else { const list = pickedClips(), r = S.range || (list.length ? [Math.min(...list.map((c) => c.at)), Math.max(...list.map(endOf))] : null); if (!r) { toast('위쪽 시간 눈금을 끌어 반복할 구간을 골라 주세요.'); return; } S.range = r; mixer.setLoop(r); } paint(); };
  $('#mixClick').onclick = () => { mixer.click = !mixer.click; paint(); };
  $('#mixUndo').onclick = () => travel(-1);
  $('#mixRedo').onclick = () => travel(1);
  $('#mixBpm').onchange = (e) => { song().bpm = clamp(+e.target.value || 120, 20, 400); commit(); };
  $('#mixNum').onchange = (e) => { song().num = +e.target.value; commit(); };
  $('#mixFindBpm').onclick = findTempo;
  $('#mixVol').oninput = (e) => { song().bus.master.vol = +e.target.value; syncDesk(); };
  $('#mixVol').onchange = () => commit({ quiet: true });
  $('#mixVol').ondblclick = () => { song().bus.master.vol = 0; syncDesk(); commit({ quiet: true }); };
  $('#mixList').onchange = async (e) => { await openMix(e.target.value); zoomToFit(); };
  $('#mixZoom').oninput = (e) => zoomTo(1.5 * (4000 / 1.5) ** (e.target.value / 100), clamp(xOf(mixer.time), 0, canvas().clientWidth));
  $('#mixTall').oninput = (e) => { view.tall = +e.target.value; paint(); };
  $('#mixLine').onchange = (e) => { view.line = e.target.value; paint(); };
  const root = $('#view-mix');
  root.addEventListener('click', async (e) => {
    const op = e.target.dataset.op, name = e.target.dataset.mix;
    if (!e.target.closest('#mixMenu,[data-head=menu]')) closeMenu();
    if (mixer.busy || mixer.recording) return;
    if (op) OPS[op]();
    if (name) { try { await COMMANDS[name](); } catch (err) { toast(err.message, true); } paint(); }
  });
  $('#mixFile').onchange = async (e) => { const files = [...e.target.files], first = !song().tracks.length; if (!files.length) return; await addFiles(files, fileAt, fileTrack); if (first) zoomToFit(); };
  $('#pickForm').onsubmit = async (e) => { e.preventDefault(); const list = $$('#pickList input:checked').map((x) => store.tracks.get(x.value)), first = !song().tracks.length; closeModal('#pickModal'); if (list.length) { await addTracks(list); if (first) zoomToFit(); } };
  // 파일을 트랙 위에 놓으면 그 자리에, 빈 곳에 놓으면 새 트랙에 넣는다.
  const area = $('#mixArrange');
  area.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); area.classList.add('over'); } });
  area.addEventListener('dragleave', () => area.classList.remove('over'));
  area.addEventListener('drop', async (e) => { e.preventDefault(); area.classList.remove('over'); const files = [...(e.dataTransfer?.files || [])]; if (!files.length || mixer.busy) return; const h = song().tracks.length && e.target === canvas() ? hit(...spot(e)) : {}, first = !song().tracks.length; await addFiles(files, h.t ? snap(timeOf(spot(e)[0])) : 0, h.t?.id); if (first) zoomToFit(); });
  addEventListener('keydown', keys);
  addEventListener('pointerdown', (e) => { if (!e.target.closest('#mixMenu')) closeMenu(); });
  // 조절판의 위쪽 띠를 끌면 트랙 화면과 조절판의 크기를 나눌 수 있다.
  const panel = $('#mixPanel'), grip = $('.mix-tabs');
  grip.addEventListener('pointerdown', (e) => {
    if (e.button || e.target.closest('button')) return;
    const from = e.clientY, tall = panel.offsetHeight;
    grip.setPointerCapture(e.pointerId);
    const move = (k) => { panel.style.flexBasis = `${clamp(tall + from - k.clientY, 60, $('.mix').offsetHeight - 330)}px`; draw(); };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('lostpointercapture', () => grip.removeEventListener('pointermove', move), { once: true });
  });
  new ResizeObserver(draw).observe($('#mixLanes'));
  addEventListener('beforeunload', (e) => { saveNow(); if (mixer.recording) e.preventDefault(); });
}
export function leaveMix() { if (mixer.recording) record(); else if (mixer.playing) mixer.pause(); saveNow(); }
// 보관함에서 고른 곡을 작업실로 가져온다.
export async function sendToMix(tracks) {
  location.hash = '#mix';
  await new Promise((r) => { setTimeout(r, 60); });
  while (mixer.busy) await new Promise((r) => { setTimeout(r, 60); });
  const first = !song()?.tracks.length;
  await addTracks(tracks);
  if (first) zoomToFit();
}
window.mixer = mixer; // 브라우저 콘솔에서 상태를 볼 때 쓴다.
