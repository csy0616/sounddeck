// IndexedDB를 약속(Promise)으로 감싼 얇은 층. 계정마다 다른 DB를 쓴다.
// 아이폰은 앱을 잠깐 떠났다 오면 연결을 끊거나 저장소를 비울 때가 있어서, 실패하면 다시 열고 한 번 더 한다.
const STORES = ['tracks', 'playlists', 'blobs', 'kv'];
const memory = Object.fromEntries(STORES.map((s) => [s, new Map()]));
let db = null;
let dbName = '';
let reopening = null;
let refill = null; // 저장소가 비워졌을 때, 화면에 남아 있는 내용을 다시 넣는 함수

export const onLost = (fn) => { refill = fn; };

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

// 새로 만들었으면 fresh가 true다.
async function connect(version) {
  let fresh = false;
  const request = indexedDB.open(dbName, version);
  request.onupgradeneeded = () => {
    const { result } = request;
    fresh = !result.objectStoreNames.contains('tracks');
    STORES.forEach((s) => { if (!result.objectStoreNames.contains(s)) result.createObjectStore(s); });
  };
  const next = await done(request);
  next.onversionchange = () => next.close();
  if (STORES.every((s) => next.objectStoreNames.contains(s))) { db = next; return fresh; }
  next.close(); // 만들다 멈춘 저장소는 빠진 칸을 채워서 다시 연다.
  return connect(next.version + 1);
}

export async function openDb(scope) {
  db?.close();
  db = null;
  dbName = `sounddeck-${scope}`;
  STORES.forEach((s) => memory[s].clear());
  try {
    await connect();
    return true;
  } catch {
    return false; // 시크릿 창처럼 저장이 막힌 곳에서는 메모리에만 둔다.
  }
}

function reopen() {
  reopening ??= (async () => {
    try { db?.close(); } catch { /* 이미 끊긴 연결 */ }
    db = null;
    let fresh = true;
    try { fresh = await connect(); } catch { /* 다시 열지 못하면 메모리에만 둔다. */ }
    if (fresh) await refill?.(async (name, key, value) => { if (db) await ask(name, 'readwrite', (s) => s.put(value, key)); else memory[name].set(key, value); }, Boolean(db));
  })().finally(() => { reopening = null; });
  return reopening;
}

const ask = async (name, mode, work) => done(work(db.transaction(name, mode).objectStore(name)));
const FINAL = ['QuotaExceededError', 'DataCloneError', 'DataError'];
async function run(name, mode, work, local) {
  await reopening;
  if (!db) return local(memory[name]);
  try {
    return await ask(name, mode, work);
  } catch (err) {
    if (FINAL.includes(err?.name)) throw explain(err);
  }
  await reopen();
  if (!db) return local(memory[name]);
  try { return await ask(name, mode, work); } catch (err) { throw explain(err); }
}
const explain = (err) => new Error(err?.name === 'QuotaExceededError'
  ? '브라우저 저장 공간이 부족해요. 쓰지 않는 곡을 지워 주세요.'
  : `이 기기에 저장하지 못했어요. 페이지를 새로 열고 다시 해 주세요. (${err?.name}: ${err?.message})`);

export const get = (name, key) => run(name, 'readonly', (s) => s.get(key), (m) => m.get(key));
export const all = (name) => run(name, 'readonly', (s) => s.getAll(), (m) => [...m.values()]);
export const del = (name, key) => run(name, 'readwrite', (s) => s.delete(key), (m) => m.delete(key));
export const put = (name, key, value) => run(name, 'readwrite', (s) => s.put(value, key), (m) => m.set(key, value));
