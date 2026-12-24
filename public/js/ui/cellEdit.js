// 노래 표에서 바로 고치기. 고른 곡의 칸을 한 번 더 누르거나 F2를 누르면 입력칸으로 바뀐다.
import { $, $$, toast } from '../common.js';
import * as store from '../store.js';
import { editTracks } from './edits.js';

let open = null; // 지금 고치는 칸. 이 동안에는 표를 다시 그리지 않는다.
export const isEditing = () => Boolean(open);

// 2024, 20240501, 2024.5.1처럼 적어도 받아서 2024-05-01로 맞춘다. 알 수 없으면 null
export function readDate(text) {
  if (!text || /^\d{4}$/.test(text)) return text;
  const m = /^(\d{4})(?:\D+(\d{1,2})\D+(\d{1,2})\D*|(\d\d)(\d\d))$/.exec(text);
  if (!m) return null;
  const date = `${m[1]}-${(m[2] || m[4]).padStart(2, '0')}-${(m[3] || m[5]).padStart(2, '0')}`;
  const real = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(+real) && real.toISOString().startsWith(date) ? date : null;
}

function clean(key, text) {
  if (key === 'title') return text || '제목 없음';
  if (key === 'trackNo') return text.replace(/\D/g, '').slice(0, 10);
  return key === 'date' ? readDate(text) : text;
}

export function editCell(id, key, redraw) {
  const cell = $$('#songTable [data-key]').find((td) => td.dataset.key === key && td.parentElement.dataset.id === id);
  const track = store.tracks.get(id);
  if (!cell || !track || open) return;
  const label = $(`#songTable [data-sort="${key}"]`).textContent;
  const input = Object.assign(document.createElement('input'), { className: 'cell-input', value: track[key] || '', placeholder: key === 'date' ? '2026-01-31' : label, maxLength: 255 });
  input.setAttribute('aria-label', `${track.title} ${label}`);
  open = input;
  cell.parentElement.draggable = false; // 글자를 끌어서 고를 때 줄이 끌려가지 않게 한다.
  (key === 'title' ? $('.t span', cell) : cell).replaceChildren(input);
  input.focus();
  input.select();

  const finish = (save, move = 0) => {
    if (open !== input) return;
    open = null;
    const value = clean(key, input.value.trim());
    if (save && value === null) toast('발매일은 2026-01-31이나 2026처럼 적어 주세요.', true);
    else if (save && value !== (track[key] || '')) {
      // 저장을 기다리지 않고 바로 다음 칸으로 넘어가야 Tab을 빠르게 눌러도 놓치지 않는다.
      editTracks([track], () => { track[key] = value; }).catch((err) => toast(err.message, true));
    }
    redraw();
    if (!move) return;
    const keys = $$('#songTable [data-key]').filter((td) => td.parentElement.dataset.id === id && td.offsetParent).map((td) => td.dataset.key);
    const next = keys[keys.indexOf(key) + move];
    if (next) editCell(id, next, redraw);
  };
  input.onblur = () => finish(true);
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.isComposing) return; // 한글을 조합하는 중의 Enter는 글자를 확정하는 데 쓴다.
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
    else if (e.key === 'Tab') { e.preventDefault(); finish(true, e.shiftKey ? -1 : 1); }
  };
}
