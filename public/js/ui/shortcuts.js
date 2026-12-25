// 단축키. 한글 입력 상태에서는 e.key가 'ㅑ'나 'Process'로 들어오므로 글쇠 위치인 e.code로 판별한다.
import { $, toast } from '../common.js';
import { player } from '../audio/player.js';
import { travelEdits } from './edits.js';
import { lib, act, step, targetIds, moveSelection, selectAll, clearSelection, renameSelected } from './library.js';

const TYPING = 'input:not([type=range]):not([type=checkbox]),textarea,select,audio';

function libraryKey(e, ctrl) {
  if (ctrl) return { KeyA: e.shiftKey ? null : selectAll, KeyZ: () => travelEdits(e.shiftKey ? 1 : -1), KeyY: () => travelEdits(1) }[e.code];
  if (e.code === 'ArrowUp' || e.code === 'ArrowDown') return e.target.type === 'range' ? null : () => moveSelection(e.code === 'ArrowUp' ? -1 : 1, e.shiftKey);
  if (e.code === 'Delete' || e.code === 'Backspace') return () => (lib.selected.size ? act(lib.playlist ? 'take-out' : 'delete') : toast('지울 곡을 먼저 골라 주세요.'));
  if (e.code === 'Enter' || e.code === 'NumpadEnter') return lib.selected.size ? () => act('play') : null;
  if (e.code === 'F2') return renameSelected;
  if (e.code === 'Escape') return clearSelection;
  return null;
}

function anywhere(e, ctrl) {
  if (ctrl && !e.shiftKey) {
    return {
      KeyI: () => { const ids = targetIds(); if (ids.length) act('info', null, ids); else toast('정보를 고칠 곡을 먼저 골라 주세요.'); },
      KeyF: () => { const box = $('#search').offsetParent ? $('#search') : $('#searchMobile'); box.focus(); box.select(); },
      KeyO: () => $('#importFile').click(),
      ArrowRight: () => step(1),
      ArrowLeft: () => step(-1),
    }[e.code];
  }
  if (ctrl) return null;
  if (e.code === 'Space') return () => $('#playBtn').click();
  if (e.key === '?') return showKeys;
  return null;
}
const showKeys = () => bootstrap.Modal.getOrCreateInstance('#keysModal').show();

export function initShortcuts() {
  $('#keysBtn').onclick = showKeys;
  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.target.closest(TYPING) || $('.modal.show') || $('.dropdown-menu.show')) return;
    // Tab으로 옮겨 간 버튼에서는 Space와 Enter가 그 버튼을 누르는 원래 동작을 한다.
    if ((['Space', 'Enter'].includes(e.code) && e.target.matches('button:focus-visible,a:focus-visible')) || (e.code === 'Enter' && e.target.id === 'flow')) return;
    if (document.body.dataset.view === 'mix' && e.key !== '?') return; // 작업실은 자기 단축키를 따로 쓴다.
    const ctrl = e.ctrlKey || e.metaKey;
    const run = (['songs', 'albums'].includes(document.body.dataset.view) && libraryKey(e, ctrl)) || anywhere(e, ctrl);
    if (!run) return;
    e.preventDefault();
    run();
  });
}
