// IndexedDB를 약속(Promise)으로 감싼 얇은 층. 계정마다 다른 DB를 쓴다.
const STORES = ['tracks', 'playlists', 'blobs', 'kv'];
let db = null;
const memory = Object.fromEntries(STORES.map((s) => [s, new Map()]));

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

export async function openDb(scope) {
  db?.close();
  db = null;
  STORES.forEach((s) => memory[s].clear());
  try {
    const request = indexedDB.open(`sounddeck-${scope}`, 1);
    request.onupgradeneeded = () => STORES.forEach((s) => request.result.createObjectStore(s));
    db = await done(request);
    return true;
  } catch {
    return false; // 시크릿 창처럼 저장이 막힌 곳에서는 메모리에만 둔다.
  }
}

const store = (name, mode) => db.transaction(name, mode).objectStore(name);
export const get = async (name, key) => (db ? done(store(name, 'readonly').get(key)) : memory[name].get(key));
export const all = async (name) => (db ? done(store(name, 'readonly').getAll()) : [...memory[name].values()]);
export const del = async (name, key) => (db ? done(store(name, 'readwrite').delete(key)) : memory[name].delete(key));
export async function put(name, key, value) {
  if (!db) return memory[name].set(key, value);
  try {
    return await done(store(name, 'readwrite').put(value, key));
  } catch (err) {
    if (err?.name === 'QuotaExceededError') throw new Error('브라우저 저장 공간이 부족해요. 쓰지 않는 곡을 지워 주세요.');
    throw err;
  }
}
