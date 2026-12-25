// 여러 트랙 작업의 재생, 녹음, 내보내기. 곡(song)은 숫자와 이름만 담은 기록이고, 소리는 sounds에 따로 둔다.
import { endOf, fadeAt, lastEnd, lineRange, seamless } from './arrange.js';
import { channels, openProject, renderProject, toBuffer } from './player.js';
import { resample } from './codec.js';
import { stretch } from './stretch.js';
import { lookInto } from './clean.js';
import { fromDb, levels } from './vocal.js';
import { LOOKAHEAD, busTail, makeBuses, makeMaster, makeStrip, prepareContext } from './strip.js';

export const mixer = new EventTarget();
const emit = (type) => mixer.dispatchEvent(new Event(type));
const EDGE = 0.003; // 클립을 자른 곳에서 딱 소리가 나지 않게 다듬는 길이(초)
let ctx = null, desk = null; // desk: 재생용 연결 { strips, buses, master }
let volume = null;
let pass = null; // 지금 재생 중인 한 번의 흐름 { from, at, voices, loops }
let timer = 0;
let rec = null;
const sounds = new Map(); // 원본 id -> { buffer, peaks, stamp }
const shifted = new Map(); // 빠르기나 키를 바꾼 소리

Object.defineProperties(mixer, Object.getOwnPropertyDescriptors({
  song: null, playing: false, position: 0, busy: '', loop: null, click: false, level: 0.85,
  get recording() { return Boolean(rec?.on); },
  get length() { return this.song ? lastEnd(this.song.tracks) : 0; },
  get time() {
    if (!pass) return this.position;
    const t = pass.from + Math.max(0, ctx.currentTime - pass.at);
    if (!pass.loop || t < pass.loop[1]) return t;
    return pass.loop[0] + ((t - pass.loop[0]) % (pass.loop[1] - pass.loop[0]));
  },
  setVolume(v) { this.level = v; if (volume) volume.gain.value = v * v; },
}));

const busy = (text) => { mixer.busy = text; emit('busy'); };
export async function working(text, fn) { busy(text); try { return await fn(); } finally { busy(''); } }

// 소리 불러오기
export const asTrack = (src, id = src.id) => ({ id, title: src.name, artist: '', album: '', albumArtist: '', genre: '', composer: '', date: '', lyrics: '', coverId: null, audioId: src.audioId, demo: src.demo || null, studio: src.studio || null, care: src.care || null });
const stampOf = (src) => JSON.stringify([src.studio || null, src.care || null]);
function sameSides(b) { const l = b.getChannelData(0), r = b.getChannelData(1); for (let i = 0; i < l.length; i++) if (l[i] !== r[i]) return false; return true; }
async function fetchSound(src) {
  const made = await renderProject(await openProject(asTrack(src)));
  if (!sounds.size && !mixer.song.tracks.some((t) => t.clips.length)) mixer.song.rate = made.sampleRate; // 첫 소리의 샘플레이트를 작업 전체의 기준으로 삼는다.
  let buffer = await resample(made, mixer.song.rate);
  if (buffer.numberOfChannels === 2 && sameSides(buffer)) buffer = toBuffer([buffer.getChannelData(0)], buffer.sampleRate); // 양쪽이 같은 소리면 한쪽만 들고 있어 메모리를 아낀다.
  return { buffer, peaks: peaksOf(buffer), stamp: stampOf(src) };
}
export async function loadSounds() {
  const { sources } = mixer.song;
  for (const id of sounds.keys()) if (!sources[id]) drop(id);
  for (const src of Object.values(sources)) if (sounds.get(src.id)?.stamp !== stampOf(src)) { const fresh = await fetchSound(src); drop(src.id); sounds.set(src.id, fresh); }
  for (const c of mixer.song.tracks.flatMap((t) => t.clips)) await shift(c);
}
function drop(id) { sounds.delete(id); for (const key of shifted.keys()) if (key.startsWith(id)) shifted.delete(key); }
const keyOf = (c) => `${c.src}|${c.speed}|${c.key}`;
async function shift(c) {
  if ((c.speed === 1 && c.key === 0) || shifted.has(keyOf(c)) || !sounds.has(c.src)) return;
  const { buffer } = sounds.get(c.src), out = toBuffer(await stretch(channels(buffer), buffer.sampleRate, c.speed, c.key), buffer.sampleRate);
  shifted.set(keyOf(c), { buffer: out, peaks: peaksOf(out) });
}
export const soundOf = (c) => (c.speed === 1 && c.key === 0 ? sounds.get(c.src) : shifted.get(keyOf(c)));
export const soundLength = (c) => soundOf(c)?.buffer.duration ?? c.s + c.len;
export function putSound(id, buffer) { sounds.set(id, { buffer, peaks: peaksOf(buffer), stamp: stampOf({}) }); }
export async function listenTo(src) { // 정리하기 전의 원본을 살핀다.
  return lookInto((await openProject({ ...asTrack(src), care: null, studio: null })).main);
}
// 화면에 그릴 파형. 256샘플마다, 그리고 멀리서 볼 때 쓰도록 4096샘플마다 가장 큰 값과 작은 값
function peaksOf(buffer) {
  const list = channels(buffer), n = Math.ceil(buffer.length / 256), near = new Float32Array(n * 2), far = new Float32Array(Math.ceil(n / 16) * 2);
  for (const d of list) for (let i = 0; i < n; i++) {
    let lo = near[i * 2], hi = near[i * 2 + 1];
    for (let k = i * 256, end = Math.min(d.length, k + 256); k < end; k++) { const v = d[k]; if (v < lo) lo = v; else if (v > hi) hi = v; }
    near[i * 2] = lo; near[i * 2 + 1] = hi;
    const j = i >> 4;
    if (lo < far[j * 2]) far[j * 2] = lo;
    if (hi > far[j * 2 + 1]) far[j * 2 + 1] = hi;
  }
  return { near, far };
}

// 연결 만들기
const heard = (song, t) => !t.mute && (!song.tracks.some((x) => x.solo) || t.solo);
function connectTrack(c, d, t, live) {
  const strip = makeStrip(c, t.fx, { live, onCut: (cut) => { const s = d.strips.get(t.id); if (s) s.cut = { ...s.cut, ...cut }; } });
  const stereo = { channelCount: 2, channelCountMode: 'explicit' };
  const auto = new GainNode(c, stereo), fader = new GainNode(c, { gain: fromDb(t.vol), ...stereo }), pan = new StereoPannerNode(c, { pan: t.pan, ...stereo }), gate = new GainNode(c, { gain: heard(mixer.song, t) ? 1 : 0, ...stereo });
  const verb = new GainNode(c, { gain: t.fx.verb, ...stereo }), echo = new GainNode(c, { gain: t.fx.echo, ...stereo });
  strip.output.connect(auto).connect(fader).connect(pan).connect(gate).connect(d.master.input);
  gate.connect(verb).connect(d.buses.verb.input);
  gate.connect(echo).connect(d.buses.echo.input);
  const meter = live ? new AnalyserNode(c, { fftSize: 1024 }) : null;
  if (meter) gate.connect(meter);
  d.strips.set(t.id, { strip, auto, fader, pan, gate, verb, echo, meter, cut: {} });
}
function makeDesk(c, song, live) {
  const d = { strips: new Map(), buses: makeBuses(c, song.bus, song.bpm), master: makeMaster(c, song.bus.master) };
  d.buses.out.connect(d.master.input);
  song.tracks.forEach((t) => connectTrack(c, d, t, live));
  return d;
}
// 자동 조절: 볼륨은 페이더에 더하는 dB, 나머지는 그 순간의 값이다.
const LINES = { vol: ['auto', 'gain', (v) => fromDb(v)], pan: ['pan', 'pan', (v) => v], verb: ['verb', 'gain', (v) => v], echo: ['echo', 'gain', (v) => v] };
const restOf = (t, name) => ({ vol: 1, pan: t.pan, verb: t.fx.verb, echo: t.fx.echo })[name];
function scheduleLines(node, t, from, to, at, first) {
  for (const [name, [key, param, conv]] of Object.entries(LINES)) {
    const p = node[key][param], line = lineRange(t.auto[name] || [], from, to);
    if (first) p.cancelScheduledValues(0);
    if (!line.length) { if (first) p.setValueAtTime(restOf(t, name), at); continue; }
    line.forEach((x, i) => {
      const when = at + x.t - from;
      if (!i) p.setValueAtTime(conv(x.v), when);
      else if (name === 'vol') p.exponentialRampToValueAtTime(conv(x.v), Math.max(when, at + 1e-4)); // dB로 곧은 선이 된다.
      else p.linearRampToValueAtTime(conv(x.v), Math.max(when, at + 1e-4));
    });
  }
}
// from~to 구간의 클립을 c의 시각 at부터 울리도록 예약한다.
function scheduleClips(c, d, song, from, to, at, only) {
  const out = [], rate = song.rate, grid = (t) => Math.round(t * rate) / rate; // 샘플 단위에 맞춰야 원본 샘플이 그대로 나온다.
  for (const t of song.tracks) {
    if (only && only !== t.id) continue;
    const node = d.strips.get(t.id);
    if (!node) continue;
    const list = [...t.clips].sort((a, b) => a.at - b.at);
    list.forEach((clip, i) => {
      const sound = soundOf(clip);
      if (clip.mute || !sound || endOf(clip) <= from || clip.at >= to) return;
      const soft = { ...clip };
      if (!clip.fi && clip.s > 1e-4 && !seamless(list[i - 1], clip)) soft.fi = Math.min(EDGE, clip.len / 2);
      if (!clip.fo && clip.s + clip.len < sound.buffer.duration - 1e-4 && !seamless(clip, list[i + 1])) soft.fo = Math.min(EDGE, clip.len / 2);
      const x0 = Math.max(0, from - clip.at), x1 = Math.min(clip.len, to - clip.at), when = at + grid(Math.max(0, clip.at - from));
      const source = new AudioBufferSourceNode(c, { buffer: sound.buffer }), gain = new GainNode(c), base = fromDb(clip.gain);
      const curve = (a, b) => Float32Array.from({ length: 64 }, (_, k) => base * fadeAt(soft, a + ((b - a) * k) / 63));
      gain.gain.setValueAtTime(base * fadeAt(soft, x0), when);
      if (x0 < soft.fi) gain.gain.setValueCurveAtTime(curve(x0, soft.fi), when, soft.fi - x0);
      const out0 = Math.max(x0, soft.len - soft.fo);
      if (soft.fo && out0 < soft.len - 1e-4) gain.gain.setValueCurveAtTime(curve(out0, soft.len), when + out0 - x0 + 1e-5, soft.len - out0);
      source.connect(gain).connect(node.strip.input);
      source.start(when, grid(clip.s + x0), grid(x1 - x0));
      out.push({ source, gain });
    });
  }
  return out;
}

async function open() {
  const { rate } = mixer.song;
  if (ctx && ctx.sampleRate !== rate) { await ctx.close(); ctx = null; desk = null; }
  if (!ctx) {
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    ctx = new AudioContext({ sampleRate: rate, latencyHint: 'interactive' });
    volume = new GainNode(ctx, { gain: mixer.level ** 2 });
    volume.connect(ctx.destination);
  }
  if (ctx.state !== 'running') ctx.resume();
  await prepareContext(ctx);
  if (!desk) {
    desk = makeDesk(ctx, mixer.song, true);
    desk.master.output.connect(volume);
    desk.meters = [0, 1].map(() => new AnalyserNode(ctx, { fftSize: 1024 }));
    const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    desk.master.output.connect(split);
    desk.meters.forEach((m, i) => split.connect(m, i));
  }
}
function closeDesk() { if (!desk) return; desk.strips.forEach((s) => s.strip.end()); desk.master.output.disconnect(); desk = null; }

export function openSong(song) {
  mixer.stop();
  closeDesk();
  sounds.clear(); shifted.clear();
  mixer.song = song; mixer.loop = null; mixer.position = 0;
}
// 트랙 설정이 바뀌면 소리를 끊지 않고 값만 옮긴다.
export function syncDesk() {
  if (!desk) return;
  const { song } = mixer, now = ctx.currentTime, move = (p, v) => p.setTargetAtTime(v, now, 0.012);
  for (const [id, s] of desk.strips) if (!song.tracks.some((t) => t.id === id)) { s.strip.end(); s.gate.disconnect(); desk.strips.delete(id); }
  for (const t of song.tracks) {
    if (!desk.strips.has(t.id)) connectTrack(ctx, desk, t, true);
    const s = desk.strips.get(t.id);
    s.strip.update(t.fx);
    move(s.fader.gain, fromDb(t.vol));
    move(s.gate.gain, heard(song, t) ? 1 : 0);
    for (const name of ['pan', 'verb', 'echo']) if (!t.auto[name]?.length) move(s[name][LINES[name][1]], restOf(t, name));
  }
  desk.buses.update(song.bus, song.bpm);
  desk.master.update(song.bus.master);
}
export function meterOf(id) {
  const s = desk?.strips.get(id);
  return s && mixer.playing ? { peak: peakOf(s.meter), cut: s.cut } : null;
}
export const spectrumOf = (id, data) => { const s = desk?.strips.get(id); if (!s || !mixer.playing) return false; s.meter.getFloatFrequencyData(data); return true; };
export const masterPeaks = () => (desk?.meters && mixer.playing ? desk.meters.map(peakOf) : [0, 0]);
const scope = new Float32Array(1024);
function peakOf(node) { node.getFloatTimeDomainData(scope); let top = 0; for (const v of scope) if (Math.abs(v) > top) top = Math.abs(v); return top; }

// 재생
function endPass() {
  clearInterval(timer);
  if (!pass) return;
  const old = pass;
  pass = null;
  for (const { source, gain } of old.voices) { try { gain.gain.cancelScheduledValues(0); gain.gain.setTargetAtTime(0, ctx.currentTime, 0.004); source.stop(ctx.currentTime + 0.03); } catch { /* 이미 끝난 소리 */ } }
  setTimeout(() => old.voices.forEach(({ gain }) => gain.disconnect()), 80);
}
function begin(from) {
  endPass();
  const { song, loop } = mixer, at = ctx.currentTime + 0.06, end = Math.max(mixer.length, from) + 60;
  const looping = loop && from < loop[1] ? loop : null;
  pass = { from, at, loop: looping, voices: [], next: at };
  const go = (a, b, when, first) => {
    pass.voices.push(...scheduleClips(ctx, desk, song, a, b, when));
    song.tracks.forEach((t) => scheduleLines(desk.strips.get(t.id), t, a, b, when, first));
  };
  go(from, looping ? looping[1] : end, at, true);
  pass.next = at + (looping ? looping[1] : end) - from;
  clicks.last = null;
  timer = setInterval(() => {
    if (looping && pass.next - ctx.currentTime < 0.6) { go(looping[0], looping[1], pass.next, false); pass.next += looping[1] - looping[0]; if (pass.voices.length > 600) pass.voices.splice(0, 200); }
    clicks();
    if (!looping && !rec && mixer.time > mixer.length + tailNow()) mixer.stop();
  }, 40);
  clicks();
}
const tailNow = () => (mixer.song.tracks.some((t) => t.fx.verb || t.fx.echo || t.auto.verb?.length || t.auto.echo?.length) ? Math.min(6, busTail(mixer.song.bus, mixer.song.bpm)) : 0.15);
// 메트로놈. 파일에는 들어가지 않는다.
function clicks() {
  if (!pass || !(mixer.click || rec)) return;
  const { bpm, num } = mixer.song, beat = 60 / bpm, t = mixer.time, k = Math.ceil((t - 1e-3) / beat), left = k * beat - t;
  if (left > 0.12 || clicks.last === k) return;
  clicks.last = k;
  tick(ctx.currentTime + Math.max(0, left), k % num === 0);
}
function tick(when, strong) {
  const o = new OscillatorNode(ctx, { frequency: strong ? 1600 : 1000 }), g = new GainNode(ctx, { gain: 0 });
  g.gain.setValueAtTime(0.3, when); g.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
  o.connect(g).connect(volume); o.start(when); o.stop(when + 0.06);
}

mixer.play = async (at = mixer.position) => {
  if (!mixer.song) return;
  await open();
  if (mixer.loop && (at < mixer.loop[0] || at >= mixer.loop[1])) at = mixer.loop[0];
  else if (!mixer.loop && !rec && at >= mixer.length - 0.02) at = 0;
  syncDesk();
  begin(at);
  mixer.playing = true;
  emit('state');
};
mixer.pause = () => { mixer.position = mixer.time; endPass(); mixer.playing = false; emit('state'); };
mixer.stop = () => { endPass(); mixer.playing = false; emit('state'); };
mixer.toggle = () => (mixer.playing ? mixer.pause() : mixer.play());
mixer.seek = (t) => { mixer.position = Math.max(0, t); if (mixer.playing) begin(mixer.position); emit('state'); };
mixer.setLoop = (range) => { const t = mixer.time; mixer.loop = range; if (mixer.playing) begin(range && (t < range[0] || t >= range[1]) ? range[0] : t); emit('state'); };
// 클립이나 자동 조절선이 바뀌었을 때, 재생 중이면 그 자리에서 이어서 새 배치로 울린다.
mixer.refresh = () => { syncDesk(); if (mixer.playing) begin(mixer.time); emit('state'); };

// 파일로 만들기. 재생과 똑같은 연결을 컴퓨터가 낼 수 있는 가장 빠른 속도로 돌린다.
export async function bounce({ only = null, range = null, dry = false } = {}) {
  const { song } = mixer, [from, to] = range || [0, mixer.length], rate = song.rate;
  if (to - from < 0.05) throw new Error('먼저 트랙에 소리를 넣어 주세요.');
  const tail = range || dry ? 0 : tailNow(), skip = song.bus.master.limit && !only ? Math.round(LOOKAHEAD * rate) : 0;
  const length = Math.ceil((to - from + tail) * rate);
  const c = new OfflineAudioContext(2, length + skip, rate);
  await prepareContext(c);
  const plain = dry ? { ...song, tracks: song.tracks.map((t) => (t.id === only ? { ...t, mute: false, solo: false, vol: 0, pan: 0, auto: {}, fx: { ...t.fx, verb: 0, echo: 0 } } : t)) } : song;
  const use = only ? { ...plain, tracks: plain.tracks.filter((t) => t.id === only).map((t) => ({ ...t, solo: false, mute: false })), bus: { ...plain.bus, master: { vol: 0, limit: false } } } : plain;
  const was = mixer.song;
  mixer.song = use; // 솔로와 음소거를 이 묶음 안에서만 따진다.
  let d;
  try { d = makeDesk(c, use, false); } finally { mixer.song = was; }
  d.master.output.connect(c.destination);
  scheduleClips(c, d, use, from, to + (range ? 0 : 1), 0);
  use.tracks.forEach((t) => scheduleLines(d.strips.get(t.id), t, from, to + tail + 1, 0, true));
  const out = await c.startRendering();
  // 리미터가 미리 보느라 늦어진 만큼 앞을 자르고, 끝의 들리지 않는 여운도 자른다.
  const list = channels(out);
  let end = length + skip;
  const least = Math.ceil((to - from) * rate) + skip;
  while (end > least && list.every((x) => Math.abs(x[end - 1]) < 0.00005)) end--;
  return toBuffer(list.map((x) => x.slice(skip, end)), rate);
}
// 트랙 하나의 크기(10ms마다 dB). 문턱값을 맞추거나 볼륨선을 그릴 때 쓴다.
export function trackSound(t) {
  const { rate } = mixer.song, out = new Float32Array(Math.ceil(mixer.length * rate));
  for (const c of t.clips) {
    const sound = soundOf(c);
    if (c.mute || !sound) continue;
    const list = channels(sound.buffer), at = Math.round(c.at * rate), s = Math.round(c.s * rate), g = fromDb(c.gain) / list.length;
    for (const d of list) for (let i = 0, n = Math.min(Math.round(c.len * rate), out.length - at); i < n; i++) out[at + i] += (d[s + i] || 0) * g;
  }
  return out;
}
export const trackLevels = (t) => levels(trackSound(t), mixer.song.rate);

// 녹음. 다른 트랙을 들으면서 부르고, 소리가 나가고 들어오는 데 걸린 시간만큼 당겨서 제자리에 놓는다.
export async function startRecording(deviceId, countIn) {
  let stream;
  if (navigator.audioSession) navigator.audioSession.type = 'play-and-record';
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: 'NotSupported' });
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 1 }, ...(deviceId && { deviceId: { exact: deviceId } }) } });
  } catch (err) {
    throw new Error({ NotAllowedError: '마이크 권한이 꺼져 있어요. 브라우저 주소창 옆 설정에서 마이크를 허용해 주세요.', NotFoundError: '연결된 마이크를 찾지 못했어요.', NotReadableError: '다른 앱이 마이크를 쓰고 있어요.' }[err.name] || '이 브라우저에서는 바로 녹음할 수 없어요. 녹음한 파일을 트랙에 넣어 주세요.');
  }
  await open();
  const mic = ctx.createMediaStreamSource(stream), tap = new AudioWorkletNode(ctx, 'sd-capture', { numberOfOutputs: 0 }), meter = new AnalyserNode(ctx, { fftSize: 1024 });
  mic.connect(tap); mic.connect(meter);
  rec = { stream, mic, tap, meter, chunks: [], on: true, at: mixer.playing ? mixer.time : mixer.position };
  tap.port.onmessage = ({ data }) => rec?.chunks.push(data);
  const { bpm, num } = mixer.song, beat = 60 / bpm;
  if (countIn && !mixer.playing) { // 한 마디를 세고 시작한다.
    const start = ctx.currentTime + 0.1;
    for (let i = 0; i < num; i++) tick(start + i * beat, i === 0);
    emit('state');
    await new Promise((r) => setTimeout(r, (num * beat + 0.04) * 1000));
    if (!rec) return;
  }
  if (!mixer.playing) await mixer.play(rec.at);
  if (!rec) return;
  rec.from = pass.from; rec.start = pass.at;
  emit('state');
}
export const micPeak = () => (rec ? peakOf(rec.meter) : 0);
export const recordedFrom = () => (rec?.start === undefined ? null : rec.at);
export function stopRecording(extra = 0) {
  if (!rec) return null;
  const { stream, tap, mic, chunks, start, from, at } = rec, { rate } = mixer.song;
  const delay = (ctx.outputLatency || ctx.baseLatency || 0) + (stream.getAudioTracks()[0]?.getSettings().latency || 0) + extra;
  tap.port.postMessage('end'); mic.disconnect();
  stream.getTracks().forEach((t) => t.stop());
  if (navigator.audioSession) navigator.audioSession.type = 'playback';
  rec = null;
  mixer.pause();
  if (start === undefined || !chunks.length) return null;
  const first = chunks[0].frame, last = chunks.at(-1), n = last.frame - first + last.data[0].length;
  const list = chunks[0].data.map((_, c) => { const x = new Float32Array(n); chunks.forEach((k) => x.set(k.data[c] || k.data[0], k.frame - first)); return x; });
  const skip = Math.max(0, Math.round((start + (at - from) + delay) * rate) - first); // 재생이 시작된 순간보다 앞에 들어온 소리는 뺀다.
  if (n - skip < rate * 0.1) return null;
  return { buffer: toBuffer(list.map((x) => x.subarray(skip)), rate), at };
}
