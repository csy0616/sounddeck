export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const base = document.body.dataset.base;
export const hasServer = document.body.dataset.server === '1';
export const uid = () => crypto.randomUUID();
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function fmt(seconds, digits = 0) {
  const total = Math.max(0, seconds || 0);
  const unit = 10 ** digits;
  const rounded = (digits ? Math.round(total * unit) : Math.floor(total)) / (digits ? unit : 1);
  const m = Math.floor(rounded / 60);
  return `${m}:${(rounded - m * 60).toFixed(digits).padStart(digits ? 3 + digits : 2, '0')}`;
}

export function parseTime(text) {
  const parts = String(text).trim().split(':').map(Number);
  if (!parts.length || parts.some(Number.isNaN)) return null;
  return parts.reduce((sum, n) => sum * 60 + n, 0);
}

export const icon = (name) => `<svg><use href="#i-${name}"/></svg>`;
export const setIcon = (button, name) => $('use', button).setAttribute('href', `#i-${name}`);

export function toast(message, bad = false) {
  const el = document.createElement('div');
  el.className = `toast align-items-center ${bad ? 'text-bg-danger' : 'text-bg-dark'}`;
  el.innerHTML = '<div class="d-flex"><div class="toast-body"></div><button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast" aria-label="닫기"></button></div>';
  $('.toast-body', el).textContent = message;
  if (!bad) $$('#toasts .text-bg-dark').forEach((old) => old.remove()); // 안내가 쌓여 화면을 가리지 않게 새것만 둔다.
  $('#toasts').append(el);
  el.addEventListener('hidden.bs.toast', () => el.remove());
  new bootstrap.Toast(el, { delay: bad ? 7000 : 3500 }).show();
}

// 확인창과 입력창. 입력창은 글자를, 확인창은 true를 돌려주고 취소하면 null을 돌려준다.
export function ask({ title, text = '', value = null, ok = '확인' }) {
  const modalEl = $('#askModal');
  const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
  const input = $('#askInput');
  $('#askHead').textContent = title;
  $('#askText').textContent = text;
  $('#askText').hidden = !text;
  input.hidden = value === null;
  input.value = value ?? '';
  $('#askOk').textContent = ok;
  return new Promise((resolve) => {
    let answer = null;
    $('#askForm').onsubmit = (e) => {
      e.preventDefault();
      answer = value === null ? true : input.value.trim() || null;
      closeModal('#askModal');
    };
    modalEl.addEventListener('shown.bs.modal', () => (value === null ? $('#askOk') : input).focus(), { once: true });
    modalEl.addEventListener('hidden.bs.modal', () => resolve(answer), { once: true });
    modal.show();
  });
}

export const safeName = (name) => (name || '제목 없음').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 120);

// 파일 저장. 일반 웹에서는 다운로드 링크, 미리보기 페이지에서는 그쪽 저장 기능을 쓴다.
export async function saveFile(filename, blob) {
  if (window.claude?.use) {
    const downloads = await window.claude.use('downloads');
    if (!downloads) throw new Error('이 미리보기에서는 파일을 저장할 수 없어요.');
    let data = blob;
    let name = filename;
    if (/\.wav$/i.test(name)) {
      const { makeZip } = await import('./zip.js');
      data = await makeZip([{ name, blob }]);
      name = name.replace(/\.wav$/i, '.zip');
    }
    try {
      await downloads.save({ filename: name, data });
      return true;
    } catch (err) {
      if (err.code === 'declined') return false;
      throw new Error(err.code === 'rate_limited' ? '저장 창이 이미 열려 있어요. 잠시 뒤 다시 눌러 주세요.' : '파일을 저장하지 못했어요.');
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}

// 창이 열리는 움직임이 끝나기 전에는 Bootstrap이 hide()를 무시하므로, 다 열린 뒤에 닫는다.
const opening = new WeakSet();
document.addEventListener('show.bs.modal', (e) => opening.add(e.target));
document.addEventListener('shown.bs.modal', (e) => opening.delete(e.target));
export function closeModal(target) {
  const el = $(target);
  const hide = () => bootstrap.Modal.getOrCreateInstance(el).hide();
  if (opening.has(el)) el.addEventListener('shown.bs.modal', hide, { once: true }); else hide();
}

// 같은 파일을 다시 골라도 알아채게, 고르기 직전에 비운다. 고른 뒤에 비우면 아이폰이 임시 파일을 먼저 지울 수 있다.
document.addEventListener('click', (e) => { if (e.target.type === 'file') e.target.value = ''; }, true);

// 폼은 늘 스크립트로 처리한다. 폼 전송을 막아 둔 미리보기 창에서는 브라우저가 submit을 알려 주지 않아서 직접 알린다.
export function submitForm(form) {
  if (form.reportValidity()) form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}
document.addEventListener('click', (e) => {
  const button = e.target.closest?.('button');
  if (!button?.form || button.type !== 'submit') return;
  e.preventDefault();
  submitForm(button.form);
});
