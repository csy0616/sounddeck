// 로그인했을 때 곡 정보와 플레이리스트를 서버(MySQL)와 맞춘다. 음원 파일은 보내지 않는다.
// 같은 항목이 양쪽에서 바뀌었다면 나중에 고친 쪽(updatedAt)이 남는다.
import { base, toast } from './common.js';
import * as store from './store.js';

export async function api(method, path, body) {
  let res;
  try {
    const raw = body instanceof Blob;
    res = await fetch(`${base}api/${path}`, { method, headers: body ? { 'Content-Type': raw ? body.type : 'application/json' } : {}, body: raw ? body : body && JSON.stringify(body) });
  } catch { throw new Error('서버에 연결하지 못했어요. 인터넷을 확인해 주세요.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || '서버에서 문제가 생겼어요.'), { status: res.status });
  return data;
}

// 보내지 못한 변경은 IndexedDB에 남겨 두고 다음에 다시 보낸다.
let queue = new Map();
let timer = 0;
let sending = null;
export function startSync() {
  queue = new Map();
  store.setSync((kind, item) => { queue.set(`${kind.replace('-delete', '')}:${item.id}`, { kind, item }); store.setKv('queue', [...queue.values()].map((q) => ({ kind: q.kind, item: { id: q.item.id } }))); clearTimeout(timer); timer = setTimeout(() => pushAll().catch(() => {}), 800); });
}
export function pushAll() {
  clearTimeout(timer);
  sending = (sending || Promise.resolve()).catch(() => {}).then(send);
  return sending;
}
async function send() {
  for (const [key, entry] of [...queue]) {
    const { kind, item } = entry;
    if (kind === 'track') {
      if (item.coverId) await sendCover(item.coverId);
      await api('PUT', `tracks/${item.id}`, item);
    } else if (kind === 'playlist') await api('PUT', `playlists/${item.id}`, item);
    else await api('DELETE', `${kind === 'track-delete' ? 'tracks' : 'playlists'}/${item.id}`);
    if (queue.get(key) === entry) queue.delete(key);
  }
  // 안 쓰는 커버는 서버에서 지워질 수 있으니, 되돌리기로 다시 쓰게 되면 새로 보낸다.
  const used = new Set([...store.tracks.values()].map((t) => t.coverId));
  sent.forEach((id) => { if (!used.has(id)) sent.delete(id); });
  await store.setKv('queue', [...queue.values()].map((q) => ({ kind: q.kind, item: { id: q.item.id } })));
}
const sent = new Set();
async function sendCover(id) {
  if (sent.has(id)) return;
  const blob = await store.getBlob(id);
  if (blob) await api('PUT', `covers/${id}`, blob);
  sent.add(id);
}

export async function pullAll() {
  for (const { kind, item } of (await store.getKv('queue')) || []) {
    const now = kind.endsWith('-delete') ? item : (kind === 'track' ? store.tracks : store.playlists).get(item.id);
    if (now) queue.set(`${kind.replace('-delete', '')}:${item.id}`, { kind, item: now });
  }
  await pushAll();
  const remote = await api('GET', 'library');
  const keepRemote = (map, list) => list.filter((r) => !map.has(r.id) || map.get(r.id).updatedAt < r.updatedAt);
  const fresh = keepRemote(store.tracks, remote.tracks);
  for (const id of new Set(fresh.flatMap((t) => [t.coverId, t.origin?.coverId]))) if (id && !await store.getBlob(id)) {
    const res = await fetch(`${base}api/covers/${id}`);
    if (res.ok) await store.putBlob(await res.blob(), id);
  }
  await Promise.all(fresh.map((t) => t.coverId && store.loadCover(t.coverId)));
  await store.saveTracks(fresh, { touch: false, quiet: true });
  for (const p of keepRemote(store.playlists, remote.playlists)) await store.savePlaylist(p, { touch: false, quiet: true });
  const alive = new Set([...remote.tracks, ...remote.playlists].map((x) => x.id));
  const goneTracks = [...store.tracks.keys()].filter((id) => !alive.has(id));
  if (goneTracks.length) await store.removeTracks(goneTracks, { remote: false });
  for (const id of [...store.playlists.keys()]) if (!alive.has(id)) await store.removePlaylist(id, { remote: false });
  store.events.dispatchEvent(new Event('change'));
}
addEventListener('online', () => { if (store.currentUser()) pushAll().catch((err) => toast(err.message, true)); });
