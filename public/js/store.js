// 보관함 상태. 화면은 이 모듈만 보고, 저장은 IndexedDB와 (로그인했다면) 서버로 나간다.
import * as db from './db.js';
import { toast, uid } from './common.js';

export const events = new EventTarget();
export const tracks = new Map();
export const playlists = new Map();
export const songs = new Map(); // 여러 트랙 작업. 기기에만 저장하고 서버로는 보내지 않는다.
let user = null;
let sync = null; // sync.js가 로그인했을 때 끼워 넣는다.

export const currentUser = () => user;
export const setSync = (fn) => { sync = fn; };
const changed = () => events.dispatchEvent(new Event('change'));
const notifySync = (kind, item) => sync?.(kind, item);

export async function openLibrary(nextUser) {
  user = nextUser;
  const persistent = await db.openDb(user ? `user-${user.id}` : 'guest');
  tracks.clear();
  playlists.clear();
  songs.clear();
  (await db.all('tracks')).forEach((t) => tracks.set(t.id, t));
  (await db.all('playlists')).forEach((p) => playlists.set(p.id, p));
  ((await db.get('kv', 'songs')) || []).forEach((s) => songs.set(s.id, s));
  coverUrls.forEach((url) => URL.revokeObjectURL(url));
  coverUrls.clear();
  await Promise.all([...new Set([...tracks.values()].map((t) => t.coverId).filter(Boolean))].map(loadCover));
  changed();
  return persistent;
}

// 사용자가 고칠 수 있는 곡 정보
const INFO = ['title', 'artist', 'album', 'albumArtist', 'genre', 'composer', 'date', 'trackNo', 'trackTotal', 'disc', 'discTotal', 'catalogNo', 'lyrics', 'coverId'];
export const infoOf = (t) => Object.fromEntries(INFO.map((key) => [key, t[key] ?? (key === 'coverId' ? null : '')]));

// origin은 보관함에 처음 넣었을 때의 정보다. 나중에 원래대로 되돌릴 때 쓴다.
export function newTrack(fields) {
  const t = { ...blank(), ...fields };
  return { ...t, origin: infoOf(t) };
}
const blank = () => ({
  id: uid(), title: '제목 없음', artist: '', album: '', albumArtist: '', genre: '', composer: '', date: '',
  trackNo: '', trackTotal: '', disc: '', discTotal: '', catalogNo: '', lyrics: '',
  duration: 0, addedAt: Date.now(), updatedAt: Date.now(), audioId: null, coverId: null, demo: null, studio: null,
});

export async function saveTracks(list, { touch = true, quiet = false } = {}) {
  for (const t of list) {
    if (touch) t.updatedAt = Date.now();
    await db.put('tracks', t.id, t);
    tracks.set(t.id, t);
    if (touch) notifySync('track', t);
  }
  if (!quiet) changed();
}
export const saveTrack = (t, opts) => saveTracks([t], opts);

export async function removeTracks(ids, { remote = true } = {}) {
  const gone = ids.map((id) => tracks.get(id)).filter(Boolean);
  for (const t of gone) {
    tracks.delete(t.id);
    await db.del('tracks', t.id);
    if (remote) notifySync('track-delete', t);
  }
  await sweep(gone.flatMap(blobIds));
  for (const p of playlists.values()) {
    const next = p.trackIds.filter((id) => !ids.includes(id));
    if (next.length !== p.trackIds.length) await savePlaylist({ ...p, trackIds: next }, { quiet: true });
  }
  changed();
}
// 아무 데서도 쓰지 않게 된 파일을 지운다.
async function sweep(ids) {
  const used = new Set([...[...tracks.values()].flatMap(blobIds), ...[...songs.values()].flatMap(songBlobs)]);
  for (const id of new Set(ids)) if (!used.has(id)) await db.del('blobs', id);
}
export const songBlobs = (song) => Object.values(song.sources).flatMap(blobIds);
const keepSongs = () => db.put('kv', 'songs', [...songs.values()]);
export async function saveSong(song) { songs.set(song.id, { ...song, updatedAt: Date.now() }); await keepSongs(); }
export async function removeSong(id) {
  const gone = songs.get(id);
  songs.delete(id);
  await keepSongs();
  if (gone) await sweep(songBlobs(gone));
}
export const blobIds = (t) => [t.audioId, t.coverId, t.origin?.coverId, ...(t.studio?.segs || []).map((s) => s.src)].filter((id) => id && id !== 'main');

export async function savePlaylist(p, { touch = true, quiet = false } = {}) {
  const item = { id: uid(), name: '새 플레이리스트', trackIds: [], createdAt: Date.now(), updatedAt: Date.now(), ...p };
  if (touch) item.updatedAt = Date.now();
  playlists.set(item.id, item);
  await db.put('playlists', item.id, item);
  if (touch) notifySync('playlist', item);
  if (!quiet) changed();
  return item;
}
export async function removePlaylist(id, { remote = true } = {}) {
  const p = playlists.get(id);
  playlists.delete(id);
  await db.del('playlists', id);
  if (remote && p) notifySync('playlist-delete', p);
  changed();
}

export async function putBlob(blob, id = uid()) {
  // 아이폰은 저장해 둔 Blob의 원본을 잃어버릴 때가 있어서 내용을 바이트로 풀어 넣는다.
  await db.put('blobs', id, { bytes: await blob.arrayBuffer(), type: blob.type, name: blob.name });
  return id;
}
export async function getBlob(id) {
  const kept = await db.get('blobs', id);
  if (!kept?.bytes) return kept; // 예전에 Blob 그대로 넣은 파일
  return kept.name ? new File([kept.bytes], kept.name, { type: kept.type }) : new Blob([kept.bytes], { type: kept.type });
}
// 쓰는 도중에 저장소가 비워졌으면 화면에 있는 내용으로 다시 채운다. 음원 파일은 되살릴 수 없다.
db.onLost(async (put, saved) => {
  for (const [id, t] of tracks) await put('tracks', id, t);
  for (const [id, p] of playlists) await put('playlists', id, p);
  await put('kv', 'songs', [...songs.values()]);
  await put('kv', 'seeded', true);
  if (!saved) toast('이 기기에 저장할 수 없는 상태예요. 이 창을 닫으면 고친 내용이 사라져요.', true);
});
export const getKv = (key) => db.get('kv', key);
export const setKv = (key, value) => db.put('kv', key, value);

const coverUrls = new Map();
export const coverUrl = (id) => coverUrls.get(id);
export async function loadCover(id) {
  if (coverUrls.has(id)) return;
  const blob = await getBlob(id);
  if (blob) coverUrls.set(id, URL.createObjectURL(blob));
}

export const albumKey = (t) => (t.album ? `${t.albumArtist || t.artist}\u0000${t.album}` : `single\u0000${t.id}`);
export function albums(list = [...tracks.values()]) {
  const map = new Map();
  for (const t of list) {
    const key = albumKey(t);
    if (!map.has(key)) map.set(key, { key, title: t.album || t.title, artist: t.albumArtist || t.artist, tracks: [] });
    map.get(key).tracks.push(t);
  }
  const no = (v) => parseInt(v, 10) || 999;
  map.forEach((a) => a.tracks.sort((x, y) => no(x.disc) - no(y.disc) || no(x.trackNo) - no(y.trackNo) || x.title.localeCompare(y.title)));
  return [...map.values()].sort((a, b) => a.artist.localeCompare(b.artist, 'ko') || a.title.localeCompare(b.title, 'ko'));
}
