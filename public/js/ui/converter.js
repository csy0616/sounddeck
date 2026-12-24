import { $, esc, safeName, saveFile, toast } from '../common.js';
import * as store from '../store.js';
import { decode, encodeMp3, encodeWav, readTags, tagMp3 } from '../audio/codec.js';
import { trackFromFile } from './import.js';

let items = [];
let busy = false;
const size = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.ceil(n / 1024)}KB`);

function render() {
  $('#convList').innerHTML = items.map((it, i) => `<li><b>${esc(it.file.name)}</b><small class="${it.error ? 'bad' : ''}">${esc(it.error || it.text || size(it.file.size))}</small><div class="acts">${it.out ? `<button class="btn btn-sm btn-primary" data-save="${i}">저장</button><button class="btn btn-sm btn-metal" data-add="${i}" ${it.added ? 'disabled' : ''}>${it.added ? '보관함에 있음' : '보관함에 넣기'}</button>` : busy ? '' : `<button class="btn btn-sm btn-metal" data-drop="${i}">빼기</button>`}</div></li>`).join('');
  $('#convGo').disabled = busy || !items.some((it) => !it.out && !it.error);
}
function add(files) { items.push(...files.map((file) => ({ file }))); render(); }

async function convert() {
  busy = true;
  const [kind, value] = $('#convFormat').value.split('-');
  for (const it of items.filter((x) => !x.out && !x.error)) {
    try {
      it.text = '여는 중'; render();
      const buffer = await decode(it.file);
      const tags = await readTags(it.file);
      const base = it.file.name.replace(/\.[^.]+$/, '');
      if (kind === 'wav') it.out = new Blob([encodeWav(buffer, +value)], { type: 'audio/wav' });
      else it.out = tagMp3(await encodeMp3(buffer, +value, (v) => { const t = `변환 중 ${Math.round(v * 100)}%`; if (t !== it.text) { it.text = t; render(); } }), { ...tags, title: tags.title || base }, tags.cover ? await tags.cover.arrayBuffer() : null);
      it.name = `${safeName(base)}.${kind}`;
      it.text = `${size(it.file.size)}에서 ${size(it.out.size)} ${kind.toUpperCase()}로 바꿨어요.`;
    } catch (err) { it.error = err.message; }
    render();
  }
  busy = false;
  render();
}

export function initConverter() {
  const drop = $('#convDrop');
  drop.onclick = () => $('#convFile').click();
  $('#convFile').onchange = (e) => { add([...e.target.files]); e.target.value = ''; };
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  $('#view-convert').addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); add([...e.dataTransfer.files]); });
  $('#convGo').onclick = convert;
  $('#convList').onclick = async (e) => {
    const { save, add: put, drop: out } = e.target.dataset;
    try {
      if (save) await saveFile(items[save].name, items[save].out);
      if (put) { const it = items[put]; await store.saveTrack(await trackFromFile(new File([it.out], it.name, { type: it.out.type }))); it.added = true; render(); toast('보관함에 넣었어요.'); }
      if (out) { items.splice(out, 1); render(); }
    } catch (err) { toast(err.message, true); }
  };
}
