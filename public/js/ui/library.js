import { $, $$, esc, fmt, icon, toast, ask } from '../common.js';
import * as store from '../store.js';
import { trackCover } from '../covers.js';
import { player } from '../audio/player.js';
import { openInfo } from './info.js';

export const lib = { view: 'songs', playlist: null, query: '', sort: { key: 'artist', dir: 1 }, selected: new Set(), queue: [], shuffle: false, repeat: 'off' };
const COLUMNS = [['title', '제목', ''], ['artist', '아티스트', 'c-artist'], ['album', '앨범', 'c-album'], ['genre', '장르', 'c-genre'], ['date', '발매일', 'c-date'], ['trackNo', '트랙', 'c-no num'], ['catalogNo', '음반 번호', 'c-cat'], ['duration', '시간', 'num']];
let albums = [];
let center = 0;
let anchor = null;

export function visible() {
  const p = lib.playlist && store.playlists.get(lib.playlist);
  let list = p ? p.trackIds.map((id) => store.tracks.get(id)).filter(Boolean) : [...store.tracks.values()];
  const q = lib.query.trim().toLowerCase();
  if (q) list = list.filter((t) => [t.title, t.artist, t.album, t.genre, t.lyrics, t.catalogNo].some((v) => v?.toLowerCase().includes(q)));
  const { key, dir } = lib.sort;
  if (p && key === 'artist') return list; // 플레이리스트는 직접 정한 순서가 기본이다.
  const num = key === 'duration' || key === 'trackNo';
  return list.sort((a, b) => dir * (num ? (+a[key] || 0) - (+b[key] || 0) : String(a[key]).localeCompare(String(b[key]), 'ko'))
    || a.album.localeCompare(b.album, 'ko') || (+a.trackNo || 0) - (+b.trackNo || 0));
}

export function renderLibrary() {
  const list = visible();
  const p = lib.playlist && store.playlists.get(lib.playlist);
  for (const id of lib.selected) if (!store.tracks.has(id)) lib.selected.delete(id);
  $('#songCount').textContent = store.tracks.size || '';
  $('#libTitle').textContent = p ? p.name : lib.view === 'albums' ? '앨범' : '노래';
  $('#libMeta').textContent = list.length ? `${list.length}곡, ${Math.max(1, Math.round(list.reduce((n, t) => n + t.duration, 0) / 60))}분` : '';
  renderActions(list, p);
  renderFlow(list);
  $('#albumGrid').hidden = lib.view !== 'albums';
  $('#songTable').hidden = lib.view === 'albums';
  if (lib.view === 'albums') renderAlbums(); else renderTable(list, p);
  renderPlaylists();
  renderLyrics();
}

function renderActions(list, p) {
  const n = lib.selected.size;
  const demo = [...store.tracks.values()].some((t) => t.demo);
  $('#libActions').innerHTML = [
    n && `<button class="btn btn-sm btn-metal" data-act="info">정보 편집${n > 1 ? ` (${n})` : ''}</button>`,
    n === 1 && '<button class="btn btn-sm btn-metal" data-act="studio">스튜디오에서 열기</button>',
    p && '<button class="btn btn-sm btn-metal" data-act="rename">이름 바꾸기</button><button class="btn btn-sm btn-metal" data-act="drop-list">플레이리스트 삭제</button>',
    !p && !n && demo && '<button class="btn btn-sm btn-metal" data-act="drop-demo">샘플 곡 지우기</button>',
  ].filter(Boolean).join('');
}

function renderTable(list, p) {
  if (!list.length) {
    $('#songTable').innerHTML = `<div class="empty"><h1>${lib.query ? '찾는 곡이 없어요' : p ? '아직 비어 있어요' : '음악을 넣어 주세요'}</h1><p>${lib.query ? '다른 낱말로 검색해 보세요.' : p ? '노래 목록에서 곡을 끌어다 왼쪽 플레이리스트 이름에 놓으세요. 곡 옆의 메뉴로도 넣을 수 있어요.' : '음악 파일을 이 창에 끌어다 놓거나 아래 버튼을 누르세요.'}</p>${lib.query || p ? '' : '<button class="btn btn-primary" data-act="import">음악 파일 추가</button>'}</div>`;
    return;
  }
  const now = player.project?.track.id;
  const { key, dir } = lib.sort;
  $('#songTable').innerHTML = `<table class="songs"><thead><tr>${COLUMNS.map(([k, name, cls]) => `<th class="${cls}" ${k === key ? `aria-sort="${dir > 0 ? 'ascending' : 'descending'}"` : ''}><button data-sort="${k}">${name}</button></th>`).join('')}<th class="act"></th></tr></thead><tbody>${list.map((t, i) => `
    <tr data-id="${esc(t.id)}" data-i="${i}" draggable="true" class="${lib.selected.has(t.id) ? 'sel' : ''} ${t.id === now ? 'now' : ''}">${COLUMNS.map(([k, , cls]) => {
    if (k === 'title') return `<td class="t-cell"><div class="t"><img src="${trackCover(t)}" alt="" loading="lazy"><span>${esc(t.title)}<i>${esc(t.artist)}</i></span>${t.id === now ? icon('vol') : ''}${t.demo && !t.audioId ? '<small>샘플</small>' : ''}${t.audioId || t.demo ? '' : '<small>파일 없음</small>'}</div></td>`;
    return `<td class="${cls}">${k === 'duration' ? fmt(t.duration) : esc(t[k])}</td>`;
  }).join('')}<td class="act"><div class="dropdown"><button data-bs-toggle="dropdown" data-bs-popper-config='{"strategy":"fixed"}' aria-label="${esc(t.title)} 메뉴">⋯</button><ul class="dropdown-menu"></ul></div></td></tr>`).join('')}</tbody></table>`;
}

function fillMenu(ul, id) {
  if (!lib.selected.has(id)) { lib.selected = new Set([id]); paintSelection(); }
  const p = lib.playlist;
  const item = (act, label, extra = '') => `<li><button class="dropdown-item" data-act="${act}" ${extra}>${label}</button></li>`;
  ul.innerHTML = item('play', '재생') + item('info', '정보 편집') + item('studio', '스튜디오에서 열기') + item('export', 'MP3로 내보내기')
    + '<li><hr class="dropdown-divider"></li>'
    + [...store.playlists.values()].filter((x) => x.id !== p).map((x) => item('add-to', `‘${esc(x.name)}’에 넣기`, `data-list="${esc(x.id)}"`)).join('')
    + item('add-new', '새 플레이리스트에 넣기')
    + (p ? item('move-up', '위로 옮기기') + item('move-down', '아래로 옮기기') + item('take-out', '이 플레이리스트에서 빼기') : '')
    + '<li><hr class="dropdown-divider"></li>' + item('delete', '보관함에서 지우기');
}

function paintSelection() {
  $$('#songTable tr[data-id]').forEach((tr) => tr.classList.toggle('sel', lib.selected.has(tr.dataset.id)));
  renderActions(visible(), lib.playlist && store.playlists.get(lib.playlist));
  renderLyrics();
}

function renderAlbums() {
  $('#albumGrid').innerHTML = albums.length ? albums.map((a, i) => `<button data-album="${i}"><img src="${trackCover(a.tracks[0])}" alt=""><strong>${esc(a.title)}</strong><span>${esc(a.artist)}</span></button>`).join('') : '<p class="fine">앨범이 없어요.</p>';
}

// 커버 플로
function renderFlow(list) {
  const keep = albums[center]?.key;
  albums = store.albums(list);
  const at = albums.findIndex((a) => a.key === keep);
  center = at >= 0 ? at : Math.min(Math.floor(albums.length / 2), 3);
  $('#flow').hidden = !albums.length;
  $('#flowRange').max = Math.max(0, albums.length - 1);
  $('#flowStage').innerHTML = '';
  layoutFlow();
}
function layoutFlow() {
  const stage = $('#flowStage');
  const from = Math.max(0, center - 8), to = Math.min(albums.length - 1, center + 8);
  const have = new Map($$('.flow-item', stage).map((el) => [+el.dataset.i, el]));
  for (let i = from; i <= to; i++) {
    let el = have.get(i);
    if (!el) {
      el = document.createElement('button');
      el.className = 'flow-item';
      el.dataset.i = i;
      el.tabIndex = -1;
      el.setAttribute('aria-label', `${albums[i].title}, ${albums[i].artist}`);
      el.innerHTML = `<img src="${trackCover(albums[i].tracks[0])}" alt="" draggable="false">`;
      stage.append(el);
    }
    have.delete(i);
    const d = i - center;
    const side = Math.sign(d);
    el.style.transform = d ? `translateX(calc(var(--s) * ${side * (0.72 + (Math.abs(d) - 1) * 0.36)})) translateZ(-130px) rotateY(${-side * 62}deg)` : 'none';
    el.style.zIndex = 50 - Math.abs(d);
  }
  have.forEach((el) => el.remove());
  $('#flowTitle').textContent = albums[center]?.title || '';
  $('#flowArtist').textContent = albums[center]?.artist || '';
  $('#flowRange').value = center;
}
function flowTo(i) { center = Math.max(0, Math.min(albums.length - 1, i)); layoutFlow(); }

function renderPlaylists() {
  $('#playlists').innerHTML = [...store.playlists.values()].sort((a, b) => a.createdAt - b.createdAt)
    .map((p) => `<a href="#songs" data-list="${esc(p.id)}" class="${lib.playlist === p.id && document.body.dataset.view === 'songs' ? 'on' : ''}">${icon('list')}<span>${esc(p.name)}</span><em>${p.trackIds.length}</em></a>`).join('');
}

// 가사
let lines = [];
export function parseLyrics(text) {
  return (text || '').split('\n').map((line) => {
    const m = /^\[(\d+):(\d+(?:[.:]\d+)?)\](.*)/.exec(line);
    return m ? { t: +m[1] * 60 + +m[2].replace(':', '.'), text: m[3].trim() } : { t: null, text: line };
  });
}
const lyricsTrack = () => player.project?.track || store.tracks.get([...lib.selected][0]);
export function renderLyrics() {
  if ($('#lyricsPane').hidden) return;
  const t = lyricsTrack();
  lines = parseLyrics(t?.lyrics);
  $('#lyricsText').innerHTML = t?.lyrics ? lines.map((l) => `<p ${l.t === null ? '' : `data-t="${l.t}"`}>${esc(l.text)}</p>`).join('') : `<p class="fine">${t ? '아직 가사가 없어요. 편집을 눌러 적어 주세요.' : '곡을 고르거나 재생하면 가사가 보여요.'}</p>`;
}
export function followLyrics(time) {
  if ($('#lyricsPane').hidden || !player.project) return;
  let on = -1;
  lines.forEach((l, i) => { if (l.t !== null && l.t <= time + 0.1) on = i; });
  const rows = $('#lyricsText').children;
  if (on >= 0 && rows[on] && !rows[on].classList.contains('on')) {
    $$('.on', $('#lyricsText')).forEach((p) => p.classList.remove('on'));
    rows[on].classList.add('on');
    rows[on].scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

// 재생 순서
export async function playTrack(id, queue = visible().map((t) => t.id)) {
  const t = store.tracks.get(id);
  if (!t) return;
  lib.queue = queue;
  try { await player.load(t, { autoplay: true }); } catch (err) { toast(err.message, true); }
}
export function step(dir, auto = false) {
  const now = player.project?.track.id;
  const q = lib.queue.filter((id) => store.tracks.has(id));
  if (!q.length) { const first = [...lib.selected][0] || visible()[0]?.id; return first && playTrack(first); }
  if (auto && lib.repeat === 'one') return player.play(0);
  if (dir < 0 && player.time > 3) return player.seek(0);
  let i = q.indexOf(now) + dir;
  if (lib.shuffle && q.length > 1) do i = Math.floor(Math.random() * q.length); while (q[i] === now);
  if (i >= q.length || i < 0) { if (auto && lib.repeat !== 'all') return null; i = (i + q.length) % q.length; }
  if (q[i] === now) return player.play(0);
  return playTrack(q[i], q);
}

async function act(name, el) {
  const ids = [...lib.selected];
  const first = store.tracks.get(ids[0]);
  const p = lib.playlist && store.playlists.get(lib.playlist);
  if (name === 'import') $('#importFile').click();
  if (name === 'play') playTrack(ids[0]);
  if (name === 'info' && ids.length) openInfo(ids);
  if (name === 'studio' && first) (await import('./studio.js')).openStudio(first);
  if (name === 'export' && first) (await import('./export.js')).openExport(first);
  if (name === 'add-to') addTo(el.dataset.list, ids);
  if (name === 'add-new') { const made = await newPlaylist(); if (made) addTo(made.id, ids); }
  if (name === 'take-out') store.savePlaylist({ ...p, trackIds: p.trackIds.filter((id) => !ids.includes(id)) });
  if (name === 'move-up' || name === 'move-down') {
    const order = [...p.trackIds];
    const i = order.indexOf(ids[0]), j = i + (name === 'move-up' ? -1 : 1);
    if (order[j]) { [order[i], order[j]] = [order[j], order[i]]; store.savePlaylist({ ...p, trackIds: order }); }
  }
  if (name === 'rename') { const v = await ask({ title: '플레이리스트 이름', value: p.name }); if (v) store.savePlaylist({ ...p, name: v }); }
  if (name === 'drop-list' && await ask({ title: '플레이리스트를 지울까요?', text: `‘${p.name}’만 지워지고 곡은 보관함에 남아요.`, ok: '지우기' })) { lib.playlist = null; store.removePlaylist(p.id); }
  if (name === 'delete' && await ask({ title: `${ids.length}곡을 지울까요?`, text: '음원과 편집한 내용이 이 기기에서 지워지고 되돌릴 수 없어요.', ok: '지우기' })) {
    if (ids.includes(player.project?.track.id)) { player.stop(); player.project = null; player.dispatchEvent(new Event('load')); }
    store.removeTracks(ids);
  }
  if (name === 'drop-demo' && await ask({ title: '샘플 곡을 지울까요?', text: '직접 추가한 곡은 그대로 있어요.', ok: '지우기' })) {
    if (player.project?.track.demo) { player.stop(); player.project = null; player.dispatchEvent(new Event('load')); }
    store.removeTracks([...store.tracks.values()].filter((t) => t.demo).map((t) => t.id));
  }
}
export async function newPlaylist() {
  const name = await ask({ title: '새 플레이리스트', value: '', ok: '만들기' });
  return name ? store.savePlaylist({ name }) : null;
}
export function addTo(listId, ids) {
  const p = store.playlists.get(listId);
  const fresh = ids.filter((id) => !p.trackIds.includes(id));
  if (fresh.length) store.savePlaylist({ ...p, trackIds: [...p.trackIds, ...fresh] });
  toast(fresh.length ? `‘${p.name}’에 ${fresh.length}곡을 넣었어요.` : '이미 들어 있는 곡이에요.');
}

export function initLibrary() {
  store.events.addEventListener('change', renderLibrary);
  player.addEventListener('load', renderLibrary);
  $('#libActions').addEventListener('click', (e) => e.target.dataset.act && act(e.target.dataset.act, e.target));
  const table = $('#songTable');
  table.addEventListener('show.bs.dropdown', (e) => fillMenu(e.target.nextElementSibling, e.target.closest('tr').dataset.id));
  table.addEventListener('click', (e) => {
    const sort = e.target.closest('[data-sort]')?.dataset.sort;
    if (sort) { lib.sort = { key: sort, dir: lib.sort.key === sort ? -lib.sort.dir : 1 }; return renderLibrary(); }
    if (e.target.dataset.act) return act(e.target.dataset.act, e.target);
    const tr = e.target.closest('tr[data-id]');
    if (!tr || e.target.closest('.dropdown')) return null;
    const { id } = tr.dataset;
    if (e.shiftKey && anchor) {
      const ids = visible().map((t) => t.id);
      const [a, b] = [ids.indexOf(anchor), ids.indexOf(id)].sort((x, y) => x - y);
      lib.selected = new Set(ids.slice(Math.max(0, a), b + 1));
    } else if (e.ctrlKey || e.metaKey) { if (!lib.selected.delete(id)) lib.selected.add(id); anchor = id; } else {
      if (matchMedia('(pointer:coarse)').matches && lib.selected.has(id)) playTrack(id);
      lib.selected = new Set([id]); anchor = id;
    }
    return paintSelection();
  });
  table.addEventListener('dblclick', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr && !e.target.closest('.dropdown')) playTrack(tr.dataset.id); });
  table.addEventListener('dragstart', (e) => {
    const id = e.target.closest?.('tr[data-id]')?.dataset.id;
    if (!id) return;
    if (!lib.selected.has(id)) { lib.selected = new Set([id]); paintSelection(); }
    e.dataTransfer.setData('text/x-tracks', JSON.stringify([...lib.selected]));
  });
  const over = (e) => (e.dataTransfer?.types.includes('text/x-tracks') ? e.target.closest('tr[data-id]') : null);
  table.addEventListener('dragover', (e) => { const tr = lib.playlist && over(e); if (tr) { e.preventDefault(); $$('.dropline').forEach((x) => x.classList.remove('dropline')); tr.classList.add('dropline'); } });
  table.addEventListener('drop', (e) => {
    const tr = lib.playlist && over(e);
    if (!tr) return;
    const ids = JSON.parse(e.dataTransfer.getData('text/x-tracks')).filter((id) => id !== tr.dataset.id);
    const p = store.playlists.get(lib.playlist);
    const rest = p.trackIds.filter((id) => !ids.includes(id));
    rest.splice(rest.indexOf(tr.dataset.id), 0, ...ids);
    lib.sort = { key: 'artist', dir: 1 };
    store.savePlaylist({ ...p, trackIds: rest });
  });

  const lists = $('#playlists');
  lists.addEventListener('click', (e) => { const a = e.target.closest('[data-list]'); if (a) { lib.playlist = a.dataset.list; lib.view = 'songs'; lib.selected.clear(); lib.sort = { key: 'artist', dir: 1 }; if (location.hash === '#songs') renderLibrary(); } });
  lists.addEventListener('dragover', (e) => { const a = e.target.closest('[data-list]'); if (a && e.dataTransfer.types.includes('text/x-tracks')) { e.preventDefault(); a.classList.add('drop'); } });
  lists.addEventListener('dragleave', (e) => e.target.closest('[data-list]')?.classList.remove('drop'));
  lists.addEventListener('drop', (e) => { const a = e.target.closest('[data-list]'); const d = e.dataTransfer.getData('text/x-tracks'); if (a && d) { e.preventDefault(); addTo(a.dataset.list, JSON.parse(d)); a.classList.remove('drop'); } });
  $('#newPlaylist').onclick = newPlaylist;

  const openAlbum = (a) => { lib.selected = new Set(a.tracks.map((t) => t.id)); playTrack(a.tracks[0].id, a.tracks.map((t) => t.id)); };
  $('#albumGrid').addEventListener('click', (e) => { const i = e.target.closest('[data-album]')?.dataset.album; if (i) openAlbum(albums[i]); });
  const flow = $('#flow');
  let drag = null;
  $('#flowRange').oninput = (e) => flowTo(+e.target.value);
  flow.addEventListener('keydown', (e) => { if (e.target !== flow) return; if (e.key === 'ArrowLeft') flowTo(center - 1); if (e.key === 'ArrowRight') flowTo(center + 1); if (e.key === 'Enter') openAlbum(albums[center]); });
  let wheel = 0;
  flow.addEventListener('wheel', (e) => { const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY; e.preventDefault(); wheel += d; if (Math.abs(wheel) > 40) { flowTo(center + Math.sign(wheel)); wheel = 0; } }, { passive: false });
  flow.addEventListener('pointerdown', (e) => { if (e.target.id !== 'flowRange') drag = { x: e.clientX, c: center, moved: false }; });
  addEventListener('pointermove', (e) => { if (!drag) return; const n = Math.round((drag.x - e.clientX) / 60); if (n) drag.moved = true; if (drag.moved) flowTo(drag.c + n); });
  addEventListener('pointerup', (e) => {
    const was = drag; drag = null;
    const i = e.target.closest?.('.flow-item')?.dataset.i;
    if (was && !was.moved && i !== undefined) { if (+i === center) openAlbum(albums[center]); else flowTo(+i); }
  });

  $('#lyricsBtn').onclick = (e) => { const open = $('#lyricsPane').toggleAttribute('hidden'); e.currentTarget.setAttribute('aria-pressed', !open); if (!open && !['songs', 'albums'].includes(document.body.dataset.view)) location.hash = '#songs'; renderLyrics(); };
  $('#lyricsEdit').onclick = () => { const t = lyricsTrack(); if (t) openInfo([t.id], 'lyrics'); };
  $('#lyricsText').onclick = (e) => { const t = e.target.closest('[data-t]')?.dataset.t; if (t && player.project) player.seek(+t); };
  $('#searchMobile').oninput = (e) => { $('#search').value = e.target.value; lib.query = e.target.value; renderLibrary(); };
  $('#search').oninput = (e) => { lib.query = e.target.value; if (!['songs', 'albums'].includes(document.body.dataset.view)) location.hash = '#songs'; renderLibrary(); };
}
