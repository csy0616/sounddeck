import { closeModal, $, toast, saveFile } from '../common.js';
import * as store from '../store.js';
import { readTags, decode } from '../audio/codec.js';
import { resizeCover } from '../covers.js';
import { makeZip, readZip } from '../zip.js';
import { lib } from './library.js';

export async function trackFromFile(file, extra = {}) {
  const { cover, duration, ...tags } = await readTags(file);
  const seconds = duration || (await decode(file)).duration;
  let coverId = null;
  if (cover) { try { coverId = await store.putBlob(await resizeCover(cover)); await store.loadCover(coverId); } catch { /* 깨진 커버는 건너뛴다. */ } }
  return store.newTrack({ ...tags, title: tags.title || file.name?.replace(/\.[^.]+$/, '') || '제목 없음', duration: seconds, audioId: await store.putBlob(file), coverId, ...extra });
}

export async function importFiles(files) {
  const made = [];
  const failed = [];
  if (files.length > 3) toast(`${files.length}개 파일을 넣는 중이에요.`);
  for (const file of files) {
    try { const t = await trackFromFile(file); await store.saveTrack(t); made.push(t); } catch (err) { failed.push(`${file.name}: ${err.message}`); }
  }
  if (made.length) {
    lib.selected = new Set(made.map((t) => t.id));
    if (lib.playlist) { const p = store.playlists.get(lib.playlist); await store.savePlaylist({ ...p, trackIds: [...p.trackIds, ...made.map((t) => t.id)] }); }
    toast(`${made.length}곡을 보관함에 넣었어요.`);
    navigator.storage?.persist?.();
    store.events.dispatchEvent(new Event('change'));
  }
  if (failed.length) toast(`${failed.slice(0, 3).join('\n')}${failed.length > 3 ? ` 외 ${failed.length - 3}개` : ''}`, true);
}

async function backup() {
  const files = [];
  const data = { version: 1, tracks: [...store.tracks.values()], playlists: [...store.playlists.values()], songs: [...store.songs.values()] };
  files.push({ name: 'library.json', blob: new Blob([JSON.stringify(data)]) });
  const ids = new Set([...data.tracks.flatMap(store.blobIds), ...data.songs.flatMap(store.songBlobs)]);
  const types = {};
  for (const id of ids) { const blob = await store.getBlob(id); if (blob) { files.push({ name: `blobs/${id}`, blob }); types[id] = blob.type; } }
  files.push({ name: 'types.json', blob: new Blob([JSON.stringify(types)]) });
  const d = new Date();
  if (await saveFile(`SoundDeck 백업 ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.zip`, await makeZip(files))) toast('백업 파일을 저장했어요.');
}
async function restore(file) {
  const zip = await readZip(file);
  if (!zip.has('library.json')) throw new Error('SoundDeck 백업 파일이 아니에요.');
  const data = JSON.parse(await zip.get('library.json').text());
  const types = JSON.parse(await zip.get('types.json').text());
  for (const [name, blob] of zip) if (name.startsWith('blobs/')) { const id = name.slice(6); await store.putBlob(new Blob([await blob.arrayBuffer()], { type: types[id] }), id); }
  await Promise.all(data.tracks.map((t) => t.coverId && store.loadCover(t.coverId)));
  await store.saveTracks(data.tracks, { quiet: true });
  for (const p of data.playlists) await store.savePlaylist(p, { quiet: true });
  for (const s of data.songs || []) await store.saveSong(s);
  store.events.dispatchEvent(new Event('change'));
  toast(`${data.tracks.length}곡을 복원했어요.`);
}

export function initImport() {
  $('#importBtn').onclick = () => $('#importFile').click();
  $('#importFile').onchange = (e) => { const files = [...e.target.files]; importFiles(files); };
  const app = $('.app');
  const isFile = (e) => e.dataTransfer?.types.includes('Files') && !['convert', 'mix'].includes(document.body.dataset.view);
  let depth = 0;
  app.addEventListener('dragenter', (e) => { if (isFile(e)) { depth++; app.classList.add('dragging'); } });
  app.addEventListener('dragleave', (e) => { if (isFile(e) && --depth <= 0) { depth = 0; app.classList.remove('dragging'); } });
  addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  addEventListener('drop', (e) => { const ok = isFile(e); if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); depth = 0; app.classList.remove('dragging'); if (ok) importFiles([...e.dataTransfer.files]); });

  $('#backupBtn').onclick = () => bootstrap.Modal.getOrCreateInstance('#backupModal').show();
  const guard = (fn) => async (arg) => { const buttons = [$('#bkSave'), $('#bkLoad')]; buttons.forEach((b) => { b.disabled = true; }); try { await fn(arg); closeModal('#backupModal'); } catch (err) { toast(err.message, true); } finally { buttons.forEach((b) => { b.disabled = false; }); } };
  $('#bkSave').onclick = guard(() => backup());
  $('#bkLoad').onclick = () => $('#bkFile').click();
  $('#bkFile').onchange = (e) => { const f = e.target.files[0]; if (f) guard(restore)(f); };
}
