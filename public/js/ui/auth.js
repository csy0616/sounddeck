import { $, closeModal, hasServer, toast, ask } from '../common.js';
import * as store from '../store.js';
import { player } from '../audio/player.js';
import { api, startSync, pullAll, pushAll } from '../sync.js';

let joining = false;
const modal = () => bootstrap.Modal.getOrCreateInstance('#authModal');

export async function restoreSession() {
  try { const { user } = await api('GET', 'auth/me'); if (user) { paint(user); startSync(); setTimeout(() => pullAll().catch(() => {}), 0); } return user; } catch { return null; }
}
function paint(user) { $('#loginLabel').textContent = user ? user.name : '로그인'; $('#loginBtn').title = user ? '로그아웃' : ''; }
function mode(join) {
  joining = join;
  $('#authHead').textContent = join ? '회원가입' : '로그인';
  $('#authGo').textContent = join ? '가입하기' : '로그인';
  $('#authSwap').textContent = join ? '이미 계정이 있어요' : '회원가입';
  $('#authNameRow').hidden = !join;
  $('#authName').required = join;
  $('#authPw').autocomplete = join ? 'new-password' : 'current-password';
  $('#authErr').textContent = '';
}
async function enter(user) {
  player.stop(); player.project = null; player.dispatchEvent(new Event('load'));
  // 로그인 전 이 기기에 넣어 둔 곡은 계정 보관함으로 옮길지 물어본다.
  const guest = !store.currentUser() ? [...store.tracks.values()].filter((t) => !t.demo || t.audioId) : [];
  const lists = !store.currentUser() ? [...store.playlists.values()] : [];
  const blobs = new Map();
  if (guest.length && await ask({ title: '이 기기의 곡도 담을까요?', text: `로그인 전에 넣은 ${guest.length}곡을 계정 보관함에도 담아요.`, ok: '담기' })) {
    for (const t of guest) for (const id of store.blobIds(t)) { const b = await store.getBlob(id); if (b) blobs.set(id, b); }
  } else guest.length = 0;
  await store.openLibrary(user);
  startSync();
  await pullAll();
  if (guest.length) {
    const ids = new Map(guest.map((t) => [t.id, crypto.randomUUID()]));
    for (const [id, b] of blobs) await store.putBlob(b, id);
    for (const t of guest) if (t.coverId) await store.loadCover(t.coverId);
    await store.saveTracks(guest.map((t) => ({ ...t, id: ids.get(t.id) })));
    for (const p of lists) { const trackIds = p.trackIds.map((id) => ids.get(id)).filter(Boolean); if (trackIds.length) await store.savePlaylist({ name: p.name, trackIds }); }
  }
  await pushAll();
}

export function initAuth() {
  $('#loginBtn').onclick = async () => {
    const user = store.currentUser();
    if (!hasServer) return toast('로그인은 서버에 올린 버전에서 쓸 수 있어요. 여기서는 로그인 없이 모든 기능을 써 볼 수 있어요.');
    if (!user) { mode(false); return modal().show(); }
    if (!await ask({ title: '로그아웃할까요?', text: '음원 파일은 이 기기에 남아 있고, 다시 로그인하면 그대로 보여요.', ok: '로그아웃' })) return null;
    try { await pushAll(); await api('POST', 'auth/logout', {}); } catch (err) { return toast(err.message, true); }
    store.setSync(null);
    player.stop(); player.project = null; player.dispatchEvent(new Event('load'));
    paint(null);
    return store.openLibrary(null);
  };
  $('#authSwap').onclick = () => mode(!joining);
  $('#authForm').onsubmit = async (e) => {
    e.preventDefault();
    $('#authGo').disabled = true; $('#authErr').textContent = '';
    try {
      const { user } = await api('POST', joining ? 'auth/register' : 'auth/login', { name: $('#authName').value.trim(), email: $('#authEmail').value.trim(), password: $('#authPw').value });
      $('#authPw').value = '';
      $('#authModal').addEventListener('hidden.bs.modal', () => enter(user).catch((err) => toast(err.message, true)), { once: true });
      closeModal('#authModal');
      paint(user);
      toast(`${user.name} 님, 반가워요.`);
    } catch (err) { $('#authErr').textContent = err.message; } finally { $('#authGo').disabled = false; }
  };
}
