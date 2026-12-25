// 작업실의 편집 동작. 고른 클립 여러 개에 한꺼번에 적용하고, 클립을 고르지 않고 구간만 골랐으면 모든 트랙의 그 구간에 적용한다.
import { toast, uid } from '../common.js';
import * as store from '../store.js';
import { mixer, putSound, loadSounds, soundLength, startRecording, stopRecording, working } from '../audio/mixer.js';
import { clearRange, crossfade, cropRange, endOf, fitFades, joinClips, lay, makeClip, splitClip } from '../audio/arrange.js';
import { encodeWav } from '../audio/codec.js';
import { demoBeat, demoParts } from '../demo.js';
import { S, commit, newTrack, openMix, pickedClips, redraw, repaint, song, trackOf } from './mixState.js';

let board = null; // 복사한 것 { length, rows: [{ row, clips }] }
const onRange = () => S.range && !S.picked.size;
const need = () => { toast('클립을 누르거나, 위쪽 시간 눈금을 끌어 구간을 먼저 골라 주세요.'); };
const each = (fn) => song().tracks.forEach((t) => { t.clips = t.clips.map((c) => (S.picked.has(c.id) ? fitFades({ ...c, ...fn(c, t) }) : c)); });

export function patchPicked(fn) { each(fn); redraw(); }
export function nudge(by) {
  const list = pickedClips();
  if (!list.length) return;
  const dt = Math.max(by, -Math.min(...list.map((c) => c.at)));
  for (const t of song().tracks) { const mine = t.clips.filter((c) => S.picked.has(c.id)).map((c) => ({ ...c, at: c.at + dt })); if (mine.length) t.clips = lay(t.clips.filter((c) => !S.picked.has(c.id)), mine); }
  commit();
}
export function louder(db) { if (S.picked.size) { each((c) => ({ gain: Math.max(-40, Math.min(24, c.gain + db)) })); commit(); } }

function grab() {
  const tracks = song().tracks;
  const rows = tracks.map((t, row) => ({ row, clips: onRange() ? cropRange(t.clips, ...S.range) : t.clips.filter((c) => S.picked.has(c.id)) })).filter((r) => r.clips.length);
  if (!rows.length) return null;
  const from = onRange() ? S.range[0] : Math.min(...rows.flatMap((r) => r.clips.map((c) => c.at))), to = onRange() ? S.range[1] : Math.max(...rows.flatMap((r) => r.clips.map(endOf)));
  return { song: song().id, length: to - from, top: rows[0].row, wide: onRange(), rows: rows.map((r) => ({ row: r.row - rows[0].row, clips: r.clips.map((c) => ({ ...c, at: c.at - from })) })), from };
}
function put(what, at, top) {
  const fresh = [];
  for (const { row, clips } of what.rows) {
    const t = song().tracks[Math.min(song().tracks.length - 1, top + row)];
    const made = clips.map((c) => ({ ...c, id: uid(), at: c.at + at }));
    t.clips = lay(t.clips, made);
    fresh.push(...made);
  }
  S.picked = new Set(fresh.map((c) => c.id));
}
function erase() {
  if (onRange()) song().tracks.forEach((t) => { t.clips = clearRange(t.clips, ...S.range); });
  else { song().tracks.forEach((t) => { t.clips = t.clips.filter((c) => !S.picked.has(c.id)); }); S.picked.clear(); }
}

export const OPS = {
  split() {
    const at = mixer.time, cuts = onRange() ? S.range : [at], all = !S.picked.size;
    let made = 0;
    song().tracks.forEach((t) => { t.clips = t.clips.flatMap((c) => { if (!all && !S.picked.has(c.id)) return [c]; const parts = cuts.reduce((list, x) => list.flatMap((k) => splitClip(k, x)), [c]); made += parts.length - 1; if (!all) parts.forEach((k) => S.picked.add(k.id)); return parts; }); });
    if (!made) return toast('재생 위치를 클립 안에 두고 나눠 주세요. 위쪽 시간 눈금을 누르면 옮겨져요.');
    return commit();
  },
  copy() { const g = grab(); if (!g) return need(); board = g; toast('복사했어요. 재생 위치를 옮기고 붙여넣으세요.'); return true; },
  cut() { if (OPS.copy()) { erase(); commit(); } },
  paste() {
    if (!board || board.song !== song().id) return toast(board ? '복사한 작업 안에서만 붙여넣을 수 있어요.' : '먼저 클립이나 구간을 복사해 주세요.');
    const at = mixer.time, top = board.wide ? board.top : Math.max(0, song().tracks.findIndex((t) => t.id === S.track));
    put(board, at, top);
    commit();
    if (!mixer.playing) mixer.seek(at + board.length);
    return null;
  },
  double() { const g = grab(); if (!g) return need(); put(g, g.from + g.length, g.top); if (S.range && g.wide) { S.range = S.range.map((t) => t + g.length); S.picked.clear(); if (mixer.loop) mixer.setLoop(S.range); } return commit(); },
  remove() { if (!S.picked.size && !S.range) return need(); erase(); return commit(); },
  fade() { if (!S.picked.size) return toast('페이드를 넣을 클립을 골라 주세요. 고른 클립의 흰 점을 끌면 길이를 바꿀 수 있어요.'); each((c) => ({ fi: Math.min(0.5, c.len / 3), fo: Math.min(0.5, c.len / 3) })); return commit(); },
  cross() {
    let made = 0;
    for (const t of song().tracks) {
      const list = [...t.clips].sort((a, b) => a.at - b.at);
      for (let i = 0; i < list.length - 1; i++) if (S.picked.has(list[i].id) && S.picked.has(list[i + 1].id)) { const pair = crossfade(list[i], list[i + 1], 0.12, soundLength); if (pair) { [list[i], list[i + 1]] = pair; made++; } }
      t.clips = list;
    }
    return made ? commit() : toast('같은 트랙에서 서로 붙어 있는 클립 두 개를 골라 주세요. Shift를 누르고 누르면 여러 개를 고를 수 있어요.');
  },
  join() {
    let less = 0;
    for (const t of song().tracks) { const mine = t.clips.filter((c) => S.picked.has(c.id)), done = joinClips(mine); less += mine.length - done.length; if (done.length < mine.length) t.clips = [...t.clips.filter((c) => !S.picked.has(c.id)), ...done].sort((a, b) => a.at - b.at); }
    return less ? commit() : toast('나누기 전에 이어져 있던 클립끼리만 합칠 수 있어요. 다른 소리는 크로스페이드로 이어 주세요.');
  },
  mute() { if (!S.picked.size) return need(); const off = pickedClips().some((c) => !c.mute); each(() => ({ mute: off })); return commit(); },
};
export function pickAll() { S.picked = new Set(song().tracks.flatMap((t) => t.clips.map((c) => c.id))); repaint(); }
export function pickNone() { S.picked.clear(); S.range = null; if (mixer.loop) mixer.setLoop(null); repaint(); }

// 소리 넣기
function addSource(name, more) { const src = { id: uid(), name, audioId: null, ...more }; song().sources[src.id] = src; return src; }
async function place(list, at, trackId) {
  if (!song()) await openMix();
  let target = trackId && trackOf(trackId);
  const failed = [];
  await working('소리를 넣는 중', async () => {
    for (const { name, more, get, track } of list) {
      let src = null;
      try {
        src = addSource(name, more || { audioId: await store.putBlob(await get()) });
        await loadSounds();
        const c = makeClip(src.id, at, 0);
        c.len = soundLength(c);
        const t = target || newTrack(name, track);
        target = null; // 두 번째 파일부터는 새 트랙에 넣는다.
        t.clips = lay(t.clips, [c]);
        S.track = t.id; S.picked = new Set([c.id]);
        repaint();
      } catch (err) { if (src) delete song().sources[src.id]; failed.push(`${name}: ${err.message}`); }
    }
  });
  if (failed.length) toast(failed.slice(0, 3).join('\n'), true);
  navigator.storage?.persist?.();
  commit();
}
const bare = (name) => name.replace(/\.[^.]+$/, '');
export const addFiles = (files, at = 0, trackId = null) => place([...files].map((f) => ({ name: bare(f.name), get: () => f })), at, trackId);
export const addTracks = (tracks) => place(tracks.map((t) => ({ name: t.title, more: { audioId: t.audioId, demo: t.demo && { n: t.demo.n }, studio: t.studio ? structuredClone(t.studio) : null } })), 0, null);
export async function makeSample() {
  await openMix('new');
  const n = 0, { bpm, num, title } = demoBeat(n);
  Object.assign(song(), { name: `${title} (샘플 작업)`, bpm, num });
  const vol = { drum: -3, bass: -4, chord: -5, lead: -8, voice: 0 };
  await place(demoParts.map(([part, name]) => ({ name, more: { demo: { n, part } }, track: { vol: vol[part] } })), 0, null);
  const voice = song().tracks.at(-1);
  S.track = voice.id;
  repaint();
}

// 녹음
export async function record() {
  if (mixer.recording) return finish();
  if (mixer.busy) return null;
  if (!trackOf()) { S.track = newTrack('녹음').id; }
  repaint();
  try { await startRecording(localStorage.getItem('mixMic') || '', localStorage.getItem('mixCount') !== '0'); } catch (err) { stopRecording(); toast(err.message, true); }
  repaint();
  return null;
}
async function finish() {
  const got = stopRecording(+(localStorage.getItem('mixShift') || 0) / 1000), t = trackOf();
  repaint();
  if (!got) return toast('녹음된 소리가 없어요. 마이크를 확인해 주세요.');
  const count = Object.values(song().sources).filter((s) => s.take).length + 1;
  return working('녹음을 넣는 중', async () => {
    const src = addSource(`녹음 ${count}`, { take: count, audioId: await store.putBlob(new Blob([encodeWav(got.buffer, 32)], { type: 'audio/wav' })) });
    putSound(src.id, got.buffer);
    const c = makeClip(src.id, got.at, got.buffer.duration);
    t.clips = lay(t.clips, [c]);
    S.picked = new Set([c.id]);
    mixer.position = got.at;
    commit();
  });
}
