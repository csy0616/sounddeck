import { $, fmt, esc, toast, saveFile, safeName, ask } from '../common.js';
import * as store from '../store.js';
import { audioContext, player } from '../audio/player.js';
import { decode, encodeMp3, encodeWav, tagMp3 } from '../audio/codec.js';
import { openStudio } from './studio.js';

let rec = null; // { stream, recorder, chunks, node, analyser, levels, ms, since }
let take = null; // { buffer, track }
const HINT = '버튼을 누르면 마이크 권한을 묻고 녹음을 시작해요.';
// 가능하면 압축 없이(PCM) 받고, 안 되면 브라우저가 지원하는 가장 좋은 형식을 쓴다.
const TYPES = ['audio/webm;codecs=pcm', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];

async function start() {
  if (take && !take.track && !await ask({ title: '새로 녹음할까요?', text: '저장하지 않은 지금 녹음은 사라져요.', ok: '새로 녹음' })) return;
  drop();
  const voice = $('#recMode').value === 'voice';
  const deviceId = $('#recDevice').value;
  let stream;
  if (navigator.audioSession) navigator.audioSession.type = 'play-and-record';
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: 'NotSupported' });
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: voice, noiseSuppression: voice, autoGainControl: voice, channelCount: { ideal: 2 }, sampleRate: { ideal: 48000 }, ...(deviceId && { deviceId: { exact: deviceId } }) } });
  } catch (err) {
    const why = { NotAllowedError: '마이크 권한이 꺼져 있어요. 브라우저 주소창 옆 설정에서 마이크를 허용해 주세요.', NotFoundError: '연결된 마이크를 찾지 못했어요.', NotReadableError: '다른 앱이 마이크를 쓰고 있어요.', OverconstrainedError: '고른 마이크를 쓸 수 없어요.' }[err.name];
    $('#recHint').textContent = why || '이 브라우저에서는 바로 녹음할 수 없어요.';
    $('#recAlt').hidden = false;
    return;
  }
  player.pause();
  $('#recAlt').hidden = true;
  const ctx = audioContext();
  const node = ctx.createMediaStreamSource(stream);
  const analyser = new AnalyserNode(ctx, { fftSize: 2048 });
  node.connect(analyser);
  const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 320000 });
  rec = { stream, recorder, chunks: [], node, analyser, levels: [], ms: 0, since: performance.now(), last: 0 };
  recorder.ondataavailable = (e) => rec?.chunks.push(e.data);
  recorder.onstop = finish;
  stream.getAudioTracks()[0].onended = () => rec && stop();
  recorder.start(1000);
  $('#recBtn').classList.add('on');
  $('#recBtn').setAttribute('aria-label', '녹음 끝내기');
  $('#recPause').hidden = false;
  $('#recHint').textContent = '녹음 중이에요. 버튼을 다시 누르면 끝나요.';
  listDevices();
  requestAnimationFrame(meter);
}
const elapsed = () => rec.ms + (rec.recorder.state === 'recording' ? performance.now() - rec.since : 0);
function pause() {
  if (rec.recorder.state === 'recording') { rec.ms = elapsed(); rec.recorder.pause(); $('#recPause').textContent = '이어서 녹음'; } else { rec.since = performance.now(); rec.recorder.resume(); $('#recPause').textContent = '일시정지'; }
}
function stop() { if (rec?.recorder.state !== 'inactive') rec.recorder.stop(); }

async function finish() {
  const { chunks, stream, node, recorder } = rec;
  stream.getTracks().forEach((t) => t.stop());
  if (navigator.audioSession) navigator.audioSession.type = 'playback';
  node.disconnect();
  rec = null;
  $('#recBtn').classList.remove('on');
  $('#recBtn').setAttribute('aria-label', '녹음 시작');
  $('#recPause').hidden = true; $('#recPause').textContent = '일시정지';
  $('#recHint').textContent = '녹음을 정리하는 중이에요.';
  await receive(new Blob(chunks, { type: recorder.mimeType }));
}
async function receive(blob) {
  try {
    const buffer = await decode(blob);
    take = { buffer, track: null };
    const d = new Date();
    $('#recTitle').value = `녹음 ${d.getMonth() + 1}월 ${d.getDate()}일 ${d.getHours()}시 ${String(d.getMinutes()).padStart(2, '0')}분`;
    $('#recAudio').src = URL.createObjectURL(new Blob([encodeWav(buffer, 16)], { type: 'audio/wav' }));
    $('#recTime').textContent = fmt(buffer.duration, 1);
    $('#recDone').hidden = false;
    $('#recHint').textContent = '들어 보고 저장하세요.';
    draw(buffer);
  } catch (err) { $('#recHint').textContent = HINT; toast(err.message, true); }
}
function drop() { take = null; $('#recDone').hidden = true; $('#recAudio').removeAttribute('src'); $('#recTime').textContent = '0:00.0'; }

function board() {
  const canvas = $('#recWave');
  const r = devicePixelRatio || 1;
  canvas.width = canvas.clientWidth * r; canvas.height = canvas.clientHeight * r;
  const g = canvas.getContext('2d');
  g.scale(r, r);
  return [g, canvas.clientWidth, canvas.clientHeight];
}
function bars(levels) {
  const [g, w, h] = board();
  const shown = levels.slice(-Math.floor(w / 4));
  shown.forEach((v, i) => { g.fillStyle = v > 0.97 ? '#ff5147' : '#dfe6b4'; const b = Math.max(2, v * h * 0.9); g.fillRect(w - (shown.length - i) * 4, (h - b) / 2, 3, b); });
}
function meter(now) {
  if (!rec) return;
  if (rec.recorder.state === 'recording' && now - rec.last > 50) {
    const d = new Float32Array(2048);
    rec.analyser.getFloatTimeDomainData(d);
    rec.levels.push(Math.min(1, d.reduce((m, v) => Math.max(m, Math.abs(v)), 0)));
    rec.last = now;
    bars(rec.levels);
  }
  $('#recTime').textContent = fmt(elapsed() / 1000, 1);
  requestAnimationFrame(meter);
}
function draw(buffer) {
  const n = Math.floor($('#recWave').clientWidth / 4), d = buffer.getChannelData(0), step = d.length / n;
  bars(Array.from({ length: n }, (_, i) => { let m = 0; for (let k = Math.floor(i * step); k < (i + 1) * step; k += 7) m = Math.max(m, Math.abs(d[k] || 0)); return m; }));
}

async function keep() {
  const title = $('#recTitle').value.trim() || '녹음';
  if (take.track) { take.track.title = title; await store.saveTrack(take.track); return take.track; }
  const audioId = await store.putBlob(new Blob([encodeWav(take.buffer, 24)], { type: 'audio/wav' }));
  const d = new Date();
  take.track = store.newTrack({ title, album: '내 녹음', genre: '녹음', date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, duration: take.buffer.duration, audioId });
  await store.saveTrack(take.track);
  return take.track;
}
async function listDevices() {
  const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId && d.label);
  const now = $('#recDevice').value;
  $('#recDevice').innerHTML = `<option value="">기본 마이크</option>${list.map((d) => `<option value="${esc(d.deviceId)}">${esc(d.label)}</option>`).join('')}`;
  $('#recDevice').value = now;
}

export function initRecorder() {
  let starting = false;
  $('#recBtn').onclick = async () => { if (rec) return stop(); if (starting) return null; starting = true; try { await start(); } finally { starting = false; } return null; };
  $('#recPause').onclick = pause;
  $('#recDrop').onclick = drop;
  $('#recFileBtn').onclick = () => $('#recFile').click();
  $('#recFile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) receive(f); };
  const lock = async (button, fn) => { button.disabled = true; try { await fn(); } catch (err) { toast(err.message, true); } finally { button.disabled = false; } };
  $('#recMp3').onclick = (e) => lock(e.currentTarget, async () => {
    const t = await keep();
    const [kind, value] = $('#recQuality').value.split('-');
    const file = kind === 'wav' ? new Blob([encodeWav(take.buffer, +value)], { type: 'audio/wav' }) : tagMp3(await encodeMp3(take.buffer, +value), t, null);
    window.lastExport = file;
    if (await saveFile(`${safeName(t.title)}.${kind}`, file)) toast('파일로 저장했고 보관함에도 넣었어요.');
  });
  for (const [id, view] of [['#recEdit', 'wave'], ['#recTune', 'tune']]) $(id).onclick = (e) => lock(e.currentTarget, async () => { const t = await keep(); drop(); await openStudio(t, view); });
  addEventListener('beforeunload', (e) => { if (rec || (take && !take.track)) e.preventDefault(); });
}
