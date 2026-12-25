import { $, $$, hasServer, toast } from './common.js';
import * as store from './store.js';
import { demoTracks } from './demo.js';
import { initLibrary, renderLibrary, lib } from './ui/library.js';
import { initInfo } from './ui/info.js';
import { initTransport } from './ui/transport.js';
import { initStudio, showStudio } from './ui/studio.js';
import { initMix, leaveMix, showMix } from './ui/mix.js';
import { initExport } from './ui/export.js';
import { initRecorder } from './ui/recorder.js';
import { initConverter } from './ui/converter.js';
import { initImport } from './ui/import.js';
import { initAuth, restoreSession } from './ui/auth.js';
import { initShortcuts } from './ui/shortcuts.js';
import { player } from './audio/player.js';

const VIEWS = { songs: 'library', albums: 'library', studio: 'studio', mix: 'mix', record: 'record', convert: 'convert' };

function route() {
  const view = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'songs';
  if (document.body.dataset.view === 'mix' && view !== 'mix') leaveMix();
  document.body.dataset.view = view;
  if (view === 'songs' || view === 'albums') { lib.view = view; if (view === 'albums') lib.playlist = null; renderLibrary(); }
  $$('.view').forEach((el) => { el.hidden = el.id !== `view-${VIEWS[view]}`; });
  $$('.side a[data-view]').forEach((a) => a.classList.toggle('on', a.dataset.view === view && !(view === 'songs' && lib.playlist)));
  $('#side').classList.remove('open');
  if (view === 'studio') showStudio();
  if (view === 'mix') showMix();
}

async function boot() {
  initLibrary(); initInfo(); initTransport(); initStudio(); initMix(); initExport(); initRecorder(); initConverter(); initImport(); initAuth(); initShortcuts();
  $$('.side a[data-view]').forEach((a) => a.addEventListener('click', () => { lib.playlist = null; lib.album = null; if (location.hash === a.hash) route(); }));
  $('#playlists').addEventListener('click', () => setTimeout(route));
  $('#menuBtn').onclick = () => $('#side').classList.toggle('open');
  $('#sideShade').onclick = () => $('#side').classList.remove('open');
  addEventListener('hashchange', route);
  const user = hasServer ? await restoreSession() : null;
  const kept = await store.openLibrary(user);
  if (!user && !store.tracks.size && !(await store.getKv('seeded'))) {
    const demo = demoTracks();
    await store.saveTracks(demo, { touch: false, quiet: true });
    await store.savePlaylist({ name: '비 오는 날', trackIds: [demo[0].id, demo[4].id, demo[1].id] }, { touch: false, quiet: true });
    await store.setKv('seeded', true);
  }
  if (!kept) toast('이 창에서는 저장이 막혀 있어서 닫으면 곡이 사라져요. 일반 창에서 열어 주세요.', true);
  route();
  document.body.dataset.ready = '1';
}
window.player = player; // 브라우저 콘솔에서 상태를 볼 때 쓴다.
boot();
