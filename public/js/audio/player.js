// 재생 엔진. 보관함과 스튜디오가 같은 곡(project)을 함께 쓴다.
import * as edl from './edl.js';
import { buildGraph, defaults, shape, renderFx } from './effects.js';
import { decode, resample } from './codec.js';
import { stretch } from './stretch.js';
import { retuned } from './tune.js';
import { repaired } from './clean.js';
import { isTuned, tunedLength } from './pitch.js';
import { getBlob } from '../store.js';
import { renderDemo } from '../demo.js';

export const player = new EventTarget();
const emit = (type) => player.dispatchEvent(new Event(type));
let ctx = null;
let volume = null;
let voice = null; // 지금 울리는 소리 { source, graph, at, from }
let token = 0;

Object.defineProperties(player, Object.getOwnPropertyDescriptors({
  project: null, playing: false, position: 0, busy: '', loop: null, level: 0.85,

  get duration() { return this.project ? this.project.flat.duration : 0; },
  get time() {
    if (!voice) return this.position;
    const fx = this.project.fx;
    let t = voice.from + Math.max(0, ctx.currentTime - voice.at) * fx.tempo;
    if (voice.loop && t > voice.loop[1]) t = voice.loop[0] + ((t - voice.loop[0]) % (voice.loop[1] - voice.loop[0]));
    return Math.min(t, this.duration);
  },

  async load(track, { autoplay = false } = {}) {
    if (this.project?.track.id === track.id) { if (autoplay) await this.play(0); return this.project; }
    const mine = ++token;
    if (autoplay) unlock();
    this.stop();
    setBusy('곡을 여는 중');
    try {
      const project = await openProject(track);
      if (mine !== token) return null;
      this.project = project;
      this.position = 0;
      this.loop = null;
      emit('load');
      if (autoplay) await this.play(0);
      return project;
    } finally {
      if (mine === token) setBusy('');
    }
  },

  async play(at = this.position) {
    if (!this.project) return;
    unlock();
    if (ctx.state !== 'running') await ctx.resume();
    if (at >= this.duration - 0.02) at = 0;
    if (this.loop && (at < this.loop[0] || at >= this.loop[1])) at = this.loop[0];
    startVoice(at);
    this.playing = true;
    emit('state');
  },
  pause() {
    this.position = this.time;
    stopVoice();
    this.playing = false;
    emit('state');
  },
  stop() { stopVoice(); this.playing = false; this.position = 0; emit('state'); },
  toggle() { return this.playing ? this.pause() : this.play(); },
  seek(t) {
    this.position = Math.max(0, Math.min(t, this.duration));
    if (this.playing) this.play(this.position); else emit('state');
  },
  setLoop(range) {
    this.loop = range && range[1] - range[0] > 0.05 ? range : null;
    if (this.playing) this.play(this.time);
  },
  setVolume(v) { this.level = v; if (volume) volume.gain.value = v * v; },

  setFx(patch) {
    const p = this.project;
    const before = p.fx;
    p.fx = { ...before, ...patch };
    if (before.tempo !== p.fx.tempo || before.key !== p.fx.key) { p.fx = { ...p.fx, tempo: before.tempo, key: before.key }; return this.retime(patch); }
    if (voice) {
      if (shape(before) !== shape(p.fx)) startVoice(this.time);
      else voice.graph.update(p.fx, ctx.currentTime + 0.02, (this.time + 0.02) / p.fx.tempo);
    }
    return Promise.resolve();
  },
  async retime({ tempo = this.project.fx.tempo, key = this.project.fx.key }) { return this.rebuild(this.project.segs, { tempo, key }); },

  // 편집 목록이나 템포가 바뀌었을 때 소리를 다시 만든다. 준비되는 동안은 이전 소리가 계속 난다.
  async rebuild(segs, patch = {}, tune = this.project.tune) {
    const p = this.project;
    const mine = ++token;
    setBusy('소리를 바꾸는 중');
    try {
      const next = { ...p, segs, tune, fx: { ...p.fx, ...patch } };
      await prepare(next, p);
      if (mine !== token) return false;
      const t = this.time;
      Object.assign(p, { segs, tune, voice: next.voice, flat: next.flat, out: next.out, fx: { ...p.fx, ...patch } });
      this.position = Math.min(t, this.duration);
      if (this.loop && this.loop[1] > this.duration) this.loop = null;
      if (this.playing) startVoice(this.position);
      emit('render');
      return true;
    } finally {
      if (mine === token) setBusy('');
    }
  },
}));

// 곡을 열어 편집까지 적용한 소리를 준비한다. 여러 트랙 작업도 이 함수로 소리를 가져간다.
export async function openProject(track) {
  let main = track.demo && !track.audioId ? await renderDemo(track.demo.n, track.demo.part) : await decode(await need(track.audioId));
  if (track.care) main = toBuffer(await repaired(main, track.care), main.sampleRate);
  const saved = track.studio || {};
  const project = { track, main, sources: { main: channels(main) }, segs: saved.segs || edl.whole(tunedLength(main.length, main.sampleRate, saved.tune)), fx: { ...defaults(), ...saved.fx }, beat: saved.beat || null, tune: withPlaces(saved.tune), voice: null, flat: null, out: null };
  for (const src of new Set((saved.segs || []).map((s) => s.src))) {
    if (src && src !== 'main') project.sources[src] = channels(await resample(await decode(await need(src)), main.sampleRate));
  }
  await prepare(project);
  return project;
}

// 음표에 길이와 자리가 생기기 전에 저장한 편집도 읽는다.
const withPlaces = (tune) => tune && { ...tune, notes: tune.notes.map((n) => ({ a: n.s, b: n.e, l: 0, t: 0, c: 0, ...n })) };
export const channels = (buffer) => Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
export const toBuffer = (list, rate) => {
  const b = new AudioBuffer({ length: Math.max(1, list[0].length), numberOfChannels: list.length, sampleRate: rate });
  list.forEach((d, c) => b.copyToChannel(d, c));
  return b;
};
async function need(id) {
  const blob = id && await getBlob(id);
  if (!blob) throw new Error('이 기기에는 음원 파일이 없어요. 파일을 다시 추가해 주세요.');
  return blob;
}
function setBusy(text) { player.busy = text; emit('busy'); }

async function prepare(p, old) {
  const rate = p.main.sampleRate;
  // 음정 보정은 자르기보다 먼저 원본에 적용한다. 고친 음표가 없으면 원본을 그대로 쓴다.
  if (!old || old.tune !== p.tune) p.voice = isTuned(p.tune) ? await retuned(p.main, p.tune) : null;
  const sources = p.voice ? { ...p.sources, main: p.voice } : p.sources;
  if (old && old.segs === p.segs && old.voice === p.voice) p.flat = old.flat;
  else if (edl.isWhole(p.segs, tunedLength(p.main.length, rate, p.tune))) p.flat = p.voice ? toBuffer(p.voice, rate) : p.main;
  else p.flat = toBuffer(edl.render(p.segs, sources, Math.max(...Object.values(p.sources).map((s) => s.length))), rate);
  const { tempo, key } = p.fx;
  p.out = tempo === 1 && key === 0 ? p.flat : toBuffer(await stretch(channels(p.flat), rate, tempo, key), rate);
}

export const renderProject = async (p) => renderFx(p.out, p.fx);

export function audioContext() { unlock(); return ctx; }
function unlock() {
  if (!ctx) {
    if (navigator.audioSession) navigator.audioSession.type = 'playback'; // 아이폰 무음 스위치가 켜져 있어도 음악은 들리게 한다.
    ctx = new AudioContext({ latencyHint: 'playback' });
    volume = new GainNode(ctx, { gain: player.level ** 2 });
    volume.connect(ctx.destination);
  }
  if (ctx.state !== 'running') ctx.resume();
}

function startVoice(from) {
  stopVoice();
  const p = player.project;
  const tempo = p.fx.tempo;
  const loop = player.loop;
  const at = ctx.currentTime + 0.03;
  const left = loop ? 900 : p.out.duration - from / tempo + 5;
  const graph = buildGraph(ctx, p.fx, { at, offset: from / tempo, duration: Math.max(0.1, left) });
  const source = new AudioBufferSourceNode(ctx, { buffer: p.out });
  const fade = new GainNode(ctx, { gain: 1 });
  source.connect(graph.input);
  graph.output.connect(fade).connect(volume);
  if (loop) Object.assign(source, { loop: true, loopStart: loop[0] / tempo, loopEnd: loop[1] / tempo });
  source.start(at, from / tempo);
  const me = { source, graph, fade, at, from, loop };
  source.onended = () => { if (voice === me) { voice = null; player.playing = false; player.position = 0; emit('state'); emit('ended'); } };
  voice = me;
}
function stopVoice() {
  if (!voice) return;
  const old = voice;
  voice = null;
  old.source.onended = null;
  old.fade.gain.setTargetAtTime(0, ctx.currentTime, 0.008);
  old.source.stop(ctx.currentTime + 0.05);
  setTimeout(() => old.fade.disconnect(), 120);
}
