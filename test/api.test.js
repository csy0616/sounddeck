// MySQL이 있어야 돈다. DB_NAME을 테스트용 데이터베이스로 지정하세요.
import 'dotenv/config';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';

process.env.PORT = '0'; // 비어 있는 포트를 쓴다.
const { server } = await import('../app.js');
const { pool } = await import('../db/connection.js');
let url;
const mail = () => `test-${crypto.randomUUID()}@example.com`;
const made = [];
before(async () => {
  if (!server.listening) await once(server, 'listening');
  url = `http://localhost:${server.address().port}/api/`;
});
after(async () => {
  for (const m of made) await pool.execute('DELETE FROM users WHERE email = ?', [m]);
  server.close();
  setTimeout(() => process.exit(), 100);
});

function client() {
  let cookie = '';
  return async (method, path, body, headers = {}) => {
    const raw = body instanceof Uint8Array;
    const res = await fetch(url + path, { method, headers: { ...(body && { 'Content-Type': raw ? 'image/jpeg' : 'application/json' }), cookie, ...headers }, body: raw ? body : body && JSON.stringify(body) });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return { status: res.status, body: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.arrayBuffer() };
  };
}
async function join(name = '테스터') {
  const call = client(), email = mail();
  made.push(email);
  const res = await call('POST', 'auth/register', { name, email, password: 'password-1234' });
  assert.equal(res.status, 201);
  return { call, email };
}

test('가입, 로그아웃, 로그인', async () => {
  const { call, email } = await join();
  assert.equal((await call('GET', 'auth/me')).body.user.name, '테스터');
  await call('POST', 'auth/logout', {});
  assert.equal((await call('GET', 'library')).status, 401);
  assert.equal((await call('POST', 'auth/login', { email, password: 'wrong-password' })).status, 401);
  assert.equal((await call('POST', 'auth/login', { email, password: 'password-1234' })).status, 200);
  assert.equal((await call('POST', 'auth/register', { name: 'x', email, password: 'password-1234' })).status, 409);
});

test('곡 정보는 새로 고친 쪽만 남고 다른 사람에게 보이지 않는다', async () => {
  const a = await join(), b = await join();
  const id = crypto.randomUUID(), now = Date.now();
  const track = { title: '첫 제목 🎵', lyrics: '가사\n둘째 줄', catalogNo: 'ABC-1', duration: 12.5, addedAt: now, updatedAt: now, studio: { fx: { tempo: 1.1 }, segs: null } };
  assert.equal((await a.call('PUT', `tracks/${id}`, track)).status, 200);
  await a.call('PUT', `tracks/${id}`, { ...track, title: '오래된 제목', updatedAt: now - 5000 });
  let [got] = (await a.call('GET', 'library')).body.tracks;
  assert.equal(got.title, '첫 제목 🎵');
  assert.equal(got.studio.fx.tempo, 1.1);
  await a.call('PUT', `tracks/${id}`, { ...track, title: '새 제목', updatedAt: now + 5 });
  [got] = (await a.call('GET', 'library')).body.tracks;
  assert.equal(got.title, '새 제목');
  assert.equal(got.lyrics, '가사\n둘째 줄');
  await b.call('DELETE', `tracks/${id}`);
  assert.equal((await b.call('GET', 'library')).body.tracks.length, 0);
  assert.equal((await a.call('GET', 'library')).body.tracks.length, 1);
});

test('플레이리스트 순서와 커버', async () => {
  const { call } = await join();
  const id = crypto.randomUUID(), trackIds = [1, 2, 3].map(() => crypto.randomUUID());
  await call('PUT', `playlists/${id}`, { name: '밤 산책', trackIds, createdAt: Date.now(), updatedAt: Date.now() });
  assert.deepEqual((await call('GET', 'library')).body.playlists[0].trackIds, trackIds);
  const cover = crypto.randomUUID();
  assert.equal((await call('PUT', `covers/${cover}`, new Uint8Array([0xff, 0xd8, 1, 2]))).status, 200);
  assert.equal((await call('GET', `covers/${cover}`)).body.byteLength, 4);
  assert.equal((await call('PUT', `covers/${cover}`, new Uint8Array([1, 2, 3]))).status, 400);
});

test('다른 사이트에서 온 요청은 막는다', async () => {
  const { call } = await join();
  assert.equal((await call('POST', 'auth/logout', {}, { origin: 'https://evil.example' })).status, 403);
});
