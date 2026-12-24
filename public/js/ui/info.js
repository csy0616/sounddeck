// 곡 정보 편집. 여러 곡을 골랐을 때는 고친 칸만 모두에 적용한다.
import { $, closeModal, esc, toast, fmt } from '../common.js';
import * as store from '../store.js';
import { trackCover, resizeCover, drawnCover } from '../covers.js';
import { editTracks, resetInfo } from './edits.js';
import { player } from '../audio/player.js';

const FIELDS = [['title', '제목', ''], ['artist', '아티스트', 'w3'], ['albumArtist', '앨범 아티스트', 'w3'], ['album', '앨범', ''], ['date', '발매일', 'w3', 'date'], ['genre', '장르', 'w3'],
  ['trackNo', '트랙 번호', 'w3'], ['trackTotal', '전체 트랙 수', 'w3'], ['disc', '디스크', 'w2'], ['discTotal', '전체 디스크 수', 'w2'], ['catalogNo', '음반 번호', 'w2'], ['composer', '작곡', '']];
let editing = [];
let cover; // undefined: 그대로, null: 지움, Blob: 새 커버
const modal = () => bootstrap.Modal.getOrCreateInstance('#infoModal');
const preview = (src) => { $('#infoCover').src = src; };

export function openInfo(ids, focus) {
  editing = ids.map((id) => store.tracks.get(id)).filter(Boolean);
  if (!editing.length) return;
  cover = undefined;
  const many = editing.length > 1;
  $('#infoHead').textContent = many ? `${editing.length}곡 정보 편집` : '곡 정보';
  $('#infoFields').innerHTML = FIELDS.map(([key, label, cls, type]) => {
    const values = new Set(editing.map((t) => t[key] || ''));
    const same = values.size === 1;
    // 연도만 있는 발매일도 받을 수 있게, 날짜 형식이 아니면 글자 칸으로 둔다.
    const kind = type === 'date' && (!same || /^(\d{4}-\d\d-\d\d)?$/.test([...values][0])) ? 'date' : 'text';
    return `<label class="${cls}">${label}<input class="form-control" id="f-${key}" type="${kind}" data-key="${key}" value="${same ? esc([...values][0]) : ''}" placeholder="${same ? '' : '여러 값'}" ${/No$|Total|disc$/.test(key) && key !== 'catalogNo' ? 'inputmode="numeric"' : ''}></label>`;
  }).join('');
  $('div.info-lyrics').hidden = many;
  $('#infoMany').hidden = !many;
  $('#f-lyrics').value = many ? '' : editing[0].lyrics;
  $('#stampBtn').hidden = player.project?.track.id !== editing[0].id;
  $('#coverAlbum').closest('label').hidden = !many && !editing[0].album;
  preview(trackCover(editing[0]));
  modal().show();
  $('#infoModal').addEventListener('shown.bs.modal', () => $(focus === 'lyrics' ? '#f-lyrics' : many ? '#f-album' : '#f-title').focus(), { once: true });
}

async function useCover(file) {
  if (!file?.type.startsWith('image/')) return;
  try { cover = await resizeCover(file); preview(URL.createObjectURL(cover)); } catch (err) { toast(err.message, true); }
}

export function initInfo() {
  $('#coverPick').onclick = () => $('#coverFile').click();
  $('#coverFile').onchange = (e) => { useCover(e.target.files[0]); e.target.value = ''; };
  $('#coverClear').onclick = () => { cover = null; preview(drawnCover(store.albumKey(editing[0]))); };
  const box = $('#infoModal');
  box.addEventListener('paste', (e) => useCover([...e.clipboardData.files][0]));
  box.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); });
  box.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); useCover(e.dataTransfer.files[0]); });
  box.addEventListener('keydown', (e) => { if (e.code === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('#infoForm').requestSubmit(); } });
  $('#stampBtn').onclick = () => {
    const area = $('#f-lyrics');
    const start = area.value.lastIndexOf('\n', area.selectionStart - 1) + 1;
    const next = area.value.indexOf('\n', start);
    const end = next < 0 ? area.value.length : next;
    const [m, s] = fmt(player.time, 2).split(':');
    area.setRangeText(`[${m.padStart(2, '0')}:${s}]${area.value.slice(start, end).replace(/^\[[\d:.]+\]/, '')}`, start, end, 'end');
    const after = area.value.indexOf('\n', area.selectionStart);
    if (after >= 0) area.setSelectionRange(after + 1, after + 1);
    area.focus();
  };
  $('#infoReset').onclick = async () => { try { await resetInfo(editing.map((t) => t.id)); closeModal('#infoModal'); } catch (err) { toast(err.message, true); } };
  $('#infoForm').onsubmit = async (e) => {
    e.preventDefault();
    const patch = {};
    for (const input of $('#infoFields').querySelectorAll('input')) {
      const value = input.value.trim();
      if (value !== input.defaultValue) patch[input.dataset.key] = value;
    }
    if (patch.title === '') patch.title = '제목 없음';
    if (editing.length === 1) patch.lyrics = $('#f-lyrics').value.replace(/\r/g, '').trimEnd();
    try {
      const keys = new Set(editing.map(store.albumKey));
      const id = cover ? await store.putBlob(cover) : null;
      if (id) await store.loadCover(id);
      const wide = cover !== undefined && $('#coverAlbum').checked;
      if (wide) editing.forEach((t) => keys.add(store.albumKey({ ...t, ...patch })));
      const targets = wide ? [...store.tracks.values()].filter((t) => editing.includes(t) || keys.has(store.albumKey(t))) : editing;
      await editTracks(targets, () => {
        editing.forEach((t) => Object.assign(t, patch));
        if (cover !== undefined) targets.forEach((t) => { t.coverId = id; });
      });
      closeModal('#infoModal');
    } catch (err) { toast(err.message, true); }
  };
}
