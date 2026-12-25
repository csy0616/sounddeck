import { $, closeModal, safeName, saveFile, toast } from '../common.js';
import * as store from '../store.js';
import { player, renderProject } from '../audio/player.js';
import { encodeMp3, encodeWav, tagMp3 } from '../audio/codec.js';
import { trackCover } from '../covers.js';

let track = null;
let source = null; // 작업실에서 열었을 때 소리를 만드는 함수
const modal = () => bootstrap.Modal.getOrCreateInstance('#exportModal');
const plain = (t) => !t.studio || (!t.studio.segs && !t.studio.tune && JSON.stringify(t.studio.fx) === '{}');

export async function coverBytes(t) {
  const blob = t.coverId ? await store.getBlob(t.coverId) : null;
  return blob ? blob.arrayBuffer() : (await (await fetch(trackCover(t))).arrayBuffer());
}

export async function openExport(t, make = null) {
  track = t; source = make;
  $('#exName').value = [t.artist, t.title].filter(Boolean).join(' - ');
  const blob = t.audioId && !t.studio ? await store.getBlob(t.audioId) : null;
  $('#exFormat option[value=original]')?.remove();
  if (blob && /mpeg|mp3/.test(blob.type) && plain(t)) {
    $('#exFormat').insertAdjacentHTML('afterbegin', '<option value="original">원본 MP3 그대로, 곡 정보만 새로 넣기 (음질 손실 없음)</option>');
    $('#exFormat').value = 'original';
  } else $('#exFormat').value = 'mp3-320';
  note();
  $('#exProg').hidden = true;
  modal().show();
}
const note = () => { $('#exNote').textContent = $('#exFormat').value.startsWith('wav') ? 'WAV에는 커버와 가사가 들어가지 않아요. 음질을 가장 온전하게 남길 때 고르세요.' : '커버, 제목, 가사, 발매일, 트랙 번호가 MP3 안에 함께 들어가요.'; };

export function initExport() {
  $('#exFormat').onchange = note;
  $('#exportForm').onsubmit = async (e) => {
    e.preventDefault();
    const go = $('#exGo');
    const bar = (v) => { $('#exBar').style.width = `${Math.round(v * 100)}%`; };
    go.disabled = true; $('#exProg').hidden = false; bar(0.03);
    try {
      const [kind, value] = $('#exFormat').value.split('-');
      const name = safeName($('#exName').value.trim() || track.title);
      let file;
      if (kind === 'original') file = tagMp3(await (await store.getBlob(track.audioId)).arrayBuffer(), track, await coverBytes(track));
      else {
        if (!source && player.project?.track.id !== track.id) await player.load(track);
        bar(0.1);
        const out = source ? await source() : await renderProject(player.project);
        bar(0.35);
        file = kind === 'wav' ? new Blob([encodeWav(out, +value)], { type: 'audio/wav' }) : tagMp3(await encodeMp3(out, +value, (v) => bar(0.35 + v * 0.6)), track, await coverBytes(track));
      }
      bar(1);
      window.lastExport = file;
      if (await saveFile(`${name}.${kind === 'wav' ? 'wav' : 'mp3'}`, file)) { closeModal('#exportModal'); toast(`저장했어요. (${(file.size / 1048576).toFixed(1)}MB)`); }
    } catch (err) { toast(err.message, true); } finally { go.disabled = false; $('#exProg').hidden = true; }
  };
}
