// 작업실(여러 트랙)의 현재 상태와 되돌리기. 화면 조각들이 이 모듈을 함께 본다.
import { toast, uid } from '../common.js';
import * as store from '../store.js';
import { mixer, loadSounds, openSong, working } from '../audio/mixer.js';
import { busDefaults, stripDefaults } from '../audio/strip.js';

export const COLORS = ['#3f7fd6', '#3d9a5e', '#c4922b', '#c2583f', '#7f6ac6', '#2f93a1', '#b3578d', '#7c8b3a'];
export const S = { picked: new Set(), track: null, range: null, tab: 'clip' };
export const events = new EventTarget();
let history = [], index = -1, timer = 0;

export const song = () => mixer.song;
export const trackOf = (id = S.track) => song()?.tracks.find((t) => t.id === id) || null;
export const pickedClips = () => (song()?.tracks || []).flatMap((t) => t.clips.filter((c) => S.picked.has(c.id)));
export const ownerOf = (clipId) => song().tracks.find((t) => t.clips.some((c) => c.id === clipId));
export const redraw = () => events.dispatchEvent(new Event('draw'));
export const repaint = () => events.dispatchEvent(new Event('change'));

export function newTrack(name, more = {}) {
  const used = song().tracks.map((t) => t.color), color = COLORS.find((c) => !used.includes(c)) || COLORS[used.length % COLORS.length];
  const t = { id: uid(), name, color, vol: 0, pan: 0, mute: false, solo: false, fx: stripDefaults(), auto: {}, clips: [], ...more };
  song().tracks.push(t);
  return t;
}
const blank = (name) => ({ id: uid(), name, rate: 48000, bpm: 120, num: 4, tracks: [], sources: {}, bus: busDefaults(), updatedAt: Date.now() });

export async function openMix(id) {
  save(true);
  const list = [...store.songs.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  const next = structuredClone(id === 'new' || !list.length ? blank(`새 작업 ${list.length + 1}`) : store.songs.get(id) || list[0]);
  // 어느 클립도 쓰지 않는 원본은 다시 열 때 정리한다.
  const used = new Set(next.tracks.flatMap((t) => t.clips.map((c) => c.src)));
  for (const key of Object.keys(next.sources)) if (!used.has(key)) delete next.sources[key];
  openSong(next);
  S.picked.clear(); S.range = null; S.track = next.tracks[0]?.id || null;
  history = [JSON.stringify(next)]; index = 0;
  repaint();
  try { await working('소리를 불러오는 중', loadSounds); } catch (err) { toast(err.message, true); }
  repaint();
}
export const canUndo = () => index > 0;
export const canRedo = () => index < history.length - 1;

function save(now = false) {
  clearTimeout(timer);
  const s = song();
  if (!s || (!s.tracks.length && !store.songs.has(s.id))) return;
  const write = () => store.saveSong(structuredClone(s)).catch((err) => toast(err.message, true));
  if (now) { if (timer) write(); timer = 0; } else timer = setTimeout(() => { timer = 0; write(); }, 500);
}
export const saveNow = () => save(true);
addEventListener('pagehide', saveNow);

// 바뀐 내용을 되돌리기에 기록하고 소리에 반영한다.
export function commit({ quiet = false } = {}) {
  const text = JSON.stringify(song());
  if (text !== history[index]) {
    history = [...history.slice(0, index + 1), text].slice(-150);
    index = history.length - 1;
    save();
  }
  if (!quiet) mixer.refresh();
  repaint();
}
export async function travel(step) {
  if (!history[index + step] || mixer.busy) return;
  index += step;
  const s = song(), next = JSON.parse(history[index]);
  Object.keys(s).forEach((k) => delete s[k]);
  Object.assign(s, next);
  if (!trackOf()) S.track = s.tracks[0]?.id || null;
  S.picked = new Set(pickedClips().map((c) => c.id));
  save();
  repaint();
  try { await working('소리를 바꾸는 중', loadSounds); } catch (err) { toast(err.message, true); }
  mixer.refresh();
  repaint();
}
// 원본이나 빠르기가 바뀌어 소리를 다시 만들어야 하는 변경
export async function remake(text, fn) {
  if (mixer.busy) return false;
  try {
    await working(text, async () => { await fn?.(); await loadSounds(); });
    commit();
    return true;
  } catch (err) { toast(err.message, true); await travelBack(); return false; }
}
async function travelBack() { // 소리를 만들지 못했으면 마지막으로 기록한 상태로 돌아간다.
  const s = song(), next = JSON.parse(history[index]);
  Object.keys(s).forEach((k) => delete s[k]);
  Object.assign(s, next);
  repaint();
}
