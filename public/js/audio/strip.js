// 트랙 하나의 소리 길(로우컷, 게이트, 디에싱, EQ, 컴프레서, 폭)과 함께 쓰는 울림, 에코, 마지막 출력.
import { base } from '../common.js';
import { fromDb } from './vocal.js';

export const stripDefaults = () => ({
  lowcut: { on: false, f: 90, slope: 12 },
  gate: { on: false, th: -50, ratio: 4 },
  deess: { on: false, f: 6000, sens: 50, db: 6, listen: false },
  eq: { on: true, bands: [{ f: 130, g: 0, q: 0.7 }, { f: 220, g: 0, q: 1.2 }, { f: 350, g: 0, q: 1.2 }, { f: 3200, g: 0, q: 0.9 }, { f: 8000, g: 0, q: 0.7 }] },
  dyn: { on: false, f: 3000, q: 1.5, th: -30, db: 5 },
  limit: { on: false, th: -12 },
  comp: { on: false, th: -24, ratio: 2, attack: 25, release: 150, gain: 0, mix: 100 },
  wide: { on: false, amount: 35, cents: 9, time: 16 },
  verb: 0, echo: 0,
});
export const busDefaults = () => ({
  verb: { type: 'plate', time: 1.6, pre: 25, damp: 7500, low: 0.6, cross: 500, dense: 60, cut: 180, level: 100 },
  echo: { note: '1/8', ms: 250, feedback: 20, cut: 250, air: 2, duck: 0, pingpong: false, level: 100 },
  master: { vol: 0, limit: true },
});
export const VERBS = { room: { time: 0.6, pre: 8, damp: 6000, low: 0.8, dense: 70 }, plate: { time: 1.6, pre: 25, damp: 9000, low: 0.6, dense: 85 }, hall: { time: 2.6, pre: 40, damp: 5500, low: 0.8, dense: 55 }, church: { time: 4.5, pre: 60, damp: 4000, low: 1, dense: 40 } };
export const EQ_TYPES = ['lowshelf', 'peaking', 'peaking', 'peaking', 'highshelf'];
export const NOTES = { '1/16': 0.25, '1/8': 0.5, '1/8.': 0.75, '1/4': 1, '1/4.': 1.5, '1/2': 2 };
export const echoTime = (echo, bpm) => Math.min(3, echo.note === 'ms' ? echo.ms / 1000 : (NOTES[echo.note] * 60) / bpm);
export const LOOKAHEAD = 0.005;

const ready = new WeakMap();
export function prepareContext(ctx) {
  if (!ready.has(ctx)) ready.set(ctx, (async () => {
    const file = `${base}js/audio/dynamics.worklet.js`;
    try { await ctx.audioWorklet.addModule(file); } catch { // 주소로 바로 불러오지 못하는 곳에서는 내용을 읽어 넣는다.
      const url = URL.createObjectURL(new Blob([await (await fetch(file)).text()], { type: 'text/javascript' }));
      try { await ctx.audioWorklet.addModule(url); } catch { throw new Error('이 브라우저에서는 여러 트랙 작업을 열 수 없어요. 크롬이나 엣지 최신 버전에서 열어 주세요.'); } finally { URL.revokeObjectURL(url); }
    }
  })());
  return ready.get(ctx);
}

const stereo = { channelCount: 2, channelCountMode: 'explicit' };
const unit = (ctx, name, processorOptions, inputs = 1) => new AudioWorkletNode(ctx, name, { numberOfInputs: inputs, numberOfOutputs: 1, outputChannelCount: [2], ...stereo, processorOptions });
const gainNode = (ctx, gain = 1) => new GainNode(ctx, { gain, ...stereo });
const set = (ctx, param, v) => (ctx.state === 'running' ? param.setTargetAtTime(v, ctx.currentTime, 0.012) : (param.value = v)); // 조절할 때 지직거리지 않게 한다.

// 로우컷의 가파르기(dB/옥타브)마다 필터를 이어 붙인다. Q는 이어 붙였을 때 버터워스 모양이 되는 값이다.
const SLOPES = { 6: [0], 12: [0.7071], 18: [0, 1], 24: [0.5412, 1.3066], 48: [0.5098, 0.6013, 0.9, 2.5629] };
function lowcutNodes(ctx, { f, slope }) {
  return SLOPES[slope].map((q) => {
    if (q) return new BiquadFilterNode(ctx, { type: 'highpass', frequency: f, Q: 20 * Math.log10(q), ...stereo }); // 이 필터의 Q는 dB로 받는다.
    const k = Math.tan((Math.PI * f) / ctx.sampleRate), n = 1 / (1 + k);
    return new IIRFilterNode(ctx, { feedforward: [n, -n], feedback: [1, (k - 1) * n], ...stereo });
  });
}
const FIRST = ['gate', 'deess'], SECOND = ['dyn', 'limit', 'comp'];
const inUse = (fx, names) => names.filter((n) => fx[n].on);
const shapeOf = (fx) => JSON.stringify([fx.lowcut.on && fx.lowcut, inUse(fx, FIRST), inUse(fx, SECOND), fx.wide.on, fx.eq.on]);

// 소리는 input으로 들어와 output으로 나간다. 켠 장치만 연결해서, 다 끄면 원본 샘플이 그대로 지나간다.
export function makeStrip(ctx, fx, { live = false, onCut = () => {} } = {}) {
  const input = gainNode(ctx), output = gainNode(ctx);
  let nodes = [], shape = '', eq = [], units = [], wide = null;
  function build(f) {
    nodes.forEach((n) => { n.port?.postMessage('end'); n.disconnect(); });
    input.disconnect();
    nodes = []; units = []; wide = null;
    const stage = (names) => { const on = inUse(f, names); if (!on.length) return; const n = unit(ctx, 'sd-dynamics', { stages: on, live, p: f }); if (live) n.port.onmessage = ({ data }) => onCut(data); units.push(n); nodes.push(n); };
    if (f.lowcut.on) nodes.push(...lowcutNodes(ctx, f.lowcut));
    stage(FIRST);
    eq = f.eq.on ? f.eq.bands.map((b, i) => new BiquadFilterNode(ctx, { type: EQ_TYPES[i], ...stereo })) : [];
    if (live || f.eq.bands.some((b) => b.g)) nodes.push(...eq);
    stage(SECOND);
    if (f.wide.on) { wide = unit(ctx, 'sd-double', { p: f.wide }); nodes.push(wide); }
    [...nodes, output].reduce((from, n) => { from.connect(n); return n; }, input);
  }
  function update(f) {
    const next = shapeOf(f), fresh = next !== shape;
    if (fresh) { build(f); shape = next; }
    eq.forEach((n, i) => { const b = f.eq.bands[i], put = fresh ? (p, v) => { p.value = v; } : (p, v) => set(ctx, p, v); put(n.frequency, Math.min(b.f, ctx.sampleRate / 2.1)); put(n.Q, b.q); put(n.gain, b.g); });
    if (!fresh) { units.forEach((n) => n.port.postMessage(f)); wide?.port.postMessage(f.wide); }
  }
  update(fx);
  return { input, output, update, end() { nodes.forEach((n) => { n.port?.postMessage('end'); n.disconnect(); }); input.disconnect(); output.disconnect(); } };
}

// 울림의 모양을 계산해 만든다. 낮은 소리와 높은 소리가 사라지는 시간을 따로 정하고, 촘촘함으로 반사음의 밀도를 바꾼다.
function impulse(ctx, v) {
  const rate = ctx.sampleRate, n = Math.ceil(Math.min(8, v.time * 1.1) * rate), out = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: rate });
  let seed = 20260601;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2147483648 - 1; };
  const split = 1 - Math.exp((-2 * Math.PI * v.cross) / rate), chance = 0.012 + (v.dense / 100) ** 2;
  for (let c = 0; c < 2; c++) {
    const d = out.getChannelData(c);
    let low = 0, dull = 0, energy = 0;
    for (let i = 0; i < n; i++) {
      const t = i / rate, x = i / n;
      const full = Math.min(1, chance + t * 6); // 뒤로 갈수록 반사음이 촘촘해진다.
      const hit = Math.abs(random()) < full ? random() / Math.sqrt(full) : 0;
      dull += (1 - Math.exp((-2 * Math.PI * Math.min(v.damp * (1 - 0.6 * x), rate / 2.2)) / rate)) * (hit - dull);
      low += split * (dull - low);
      d[i] = (low * Math.exp((-6.9 * t) / Math.max(0.05, v.time * v.low)) + (dull - low) * Math.exp((-6.9 * t) / v.time)) * Math.min(1, i / (0.002 * rate));
      energy += d[i] * d[i];
    }
    const g = 1 / Math.sqrt(energy || 1);
    for (let i = 0; i < n; i++) d[i] *= g;
  }
  return out;
}

export function makeBuses(ctx, bus, bpm) {
  const out = gainNode(ctx), verb = { input: gainNode(ctx) }, echo = { input: gainNode(ctx) };
  // 울림
  const pre = new DelayNode(ctx, { maxDelayTime: 0.3, ...stereo }), cut = new BiquadFilterNode(ctx, { type: 'highpass', ...stereo }), conv = new ConvolverNode(ctx, { disableNormalization: true }), verbLevel = gainNode(ctx);
  verb.input.connect(pre).connect(cut).connect(conv).connect(verbLevel).connect(out);
  // 에코: 필터를 지난 소리가 늦게 나오고, 일부가 다시 돌아간다.
  const thin = new BiquadFilterNode(ctx, { type: 'highpass', ...stereo }), air = new BiquadFilterNode(ctx, { type: 'highshelf', frequency: 5000, ...stereo });
  const mono = new GainNode(ctx, { channelCount: 1, channelCountMode: 'explicit' }), one = new DelayNode(ctx, { maxDelayTime: 3.1 }), two = new DelayNode(ctx, { maxDelayTime: 3.1 }), again = new GainNode(ctx), dark = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 7000 }), join = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
  const straight = new DelayNode(ctx, { maxDelayTime: 3.1, ...stereo }), back = gainNode(ctx), dull = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 7000, ...stereo });
  const plain = gainNode(ctx), bounce = gainNode(ctx), echoLevel = gainNode(ctx), duck = unit(ctx, 'sd-duck', { p: { db: 0 } }, 2);
  echo.input.connect(thin).connect(air);
  air.connect(plain).connect(straight).connect(duck, 0, 0);
  straight.connect(dull).connect(back).connect(straight);
  air.connect(bounce).connect(mono).connect(one).connect(two).connect(dark).connect(again).connect(one);
  one.connect(join, 0, 0); two.connect(join, 0, 1); join.connect(duck, 0, 0);
  echo.input.connect(duck, 0, 1);
  duck.connect(echoLevel).connect(out);
  let room = '';
  function update({ verb: v, echo: e }, tempo) {
    const key = JSON.stringify([v.time, v.damp, v.low, v.cross, v.dense]);
    if (key !== room) { conv.buffer = impulse(ctx, v); room = key; }
    set(ctx, pre.delayTime, v.pre / 1000); set(ctx, cut.frequency, v.cut); set(ctx, verbLevel.gain, v.level / 100);
    const time = echoTime(e, tempo);
    [one, two, straight].forEach((d) => { d.delayTime.value = time; });
    set(ctx, thin.frequency, e.cut); set(ctx, air.gain, e.air);
    set(ctx, back.gain, e.feedback / 100); set(ctx, again.gain, (e.feedback / 100) ** 2);
    set(ctx, plain.gain, e.pingpong ? 0 : 1); set(ctx, bounce.gain, e.pingpong ? 1 : 0);
    set(ctx, echoLevel.gain, e.level / 100);
    duck.port.postMessage({ db: e.duck });
  }
  duck.port.postMessage({ db: bus.echo.duck });
  update(bus, bpm);
  return { verb, echo, out, update };
}
// 소리가 끝난 뒤에 남는 여운의 길이(초)
export const busTail = (bus, bpm) => Math.max(bus.verb.time * 1.1 + 0.1, echoTime(bus.echo, bpm) * (1 + Math.min(12, Math.log(0.001) / Math.log(Math.max(0.01, bus.echo.feedback / 100)))));

export function makeMaster(ctx, master) {
  const input = gainNode(ctx), output = gainNode(ctx);
  let ceiling = null;
  function update(m) {
    set(ctx, input.gain, fromDb(m.vol));
    if (Boolean(ceiling) === m.limit) return;
    input.disconnect(); ceiling?.port.postMessage('end'); ceiling?.disconnect();
    ceiling = m.limit ? unit(ctx, 'sd-ceiling', { p: { top: -0.3 } }) : null;
    if (ceiling) input.connect(ceiling).connect(output); else input.connect(output);
  }
  if (!master.limit) input.connect(output);
  update(master);
  return { input, output, update };
}
