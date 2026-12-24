// 음질과 입체감 처리. 미리 듣기와 내보내기가 같은 그래프를 써서 들리는 그대로 저장된다.
export const EQ_BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const defaults = () => ({
  tempo: 1, key: 0,
  balance: 0, width: 1, mono: false, swap: false,
  space: 'off', spin: 10, dir: 1, spread: 50, amount: 0.7,
  reverb: 'none', wet: 0.25,
  bass: 0, clarity: 0, lowcut: false, loud: 0, gain: 0, eq: EQ_BANDS.map(() => 0),
});
export const isNeutral = (fx) => JSON.stringify({ ...defaults(), ...fx, spin: 0, dir: 0, spread: 0, amount: 0, wet: 0 }) === JSON.stringify({ ...defaults(), spin: 0, dir: 0, spread: 0, amount: 0, wet: 0 });

const db = (v) => 10 ** (v / 20);
const needsLimit = (fx) => fx.gain > 0 || fx.bass > 0 || fx.clarity > 0 || fx.loud > 0 || fx.space !== 'off' || fx.reverb !== 'none' || fx.width > 1 || fx.eq.some((g) => g > 0);
// 이 값이 바뀌면 연결을 새로 해야 하고, 같으면 노드 값만 바꾸면 된다.
export const shape = (fx) => [fx.space, fx.reverb, fx.lowcut, fx.loud > 0, needsLimit(fx)].join();
export const tail = (fx) => (fx.reverb !== 'none' ? ROOMS[fx.reverb].time : fx.space === 'space' ? 1.2 : 0);

const ROOMS = {
  room: { time: 0.7, damp: 5200 }, hall: { time: 2.4, damp: 4200 }, church: { time: 4.2, damp: 3000 }, plate: { time: 1.5, damp: 9000 },
};
const impulses = new Map();
function impulse(ctx, { time, damp }) {
  const key = `${ctx.sampleRate}/${time}/${damp}`;
  if (impulses.has(key)) return impulses.get(key);
  const n = Math.ceil(time * ctx.sampleRate);
  const buffer = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: ctx.sampleRate });
  let seed = 20260601;
  for (let c = 0; c < 2; c++) {
    const d = buffer.getChannelData(c);
    let low = 0, energy = 0;
    for (let i = 0; i < n; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const x = i / n;
      const k = 1 - Math.exp((-2 * Math.PI * damp * (1 - 0.7 * x)) / ctx.sampleRate); // 뒤로 갈수록 어두워지는 잔향
      low += k * ((seed / 2147483648 - 1) - low);
      d[i] = low * Math.exp(-6.9 * x) * Math.min(1, i / (0.004 * ctx.sampleRate));
      energy += d[i] * d[i];
    }
    const g = 1 / Math.sqrt(energy);
    for (let i = 0; i < n; i++) d[i] *= g;
  }
  impulses.set(key, buffer);
  return buffer;
}

export function buildGraph(ctx, fx, { at = 0, offset = 0, duration = 600 } = {}) {
  const gain = (v = 1, opts = {}) => new GainNode(ctx, { gain: v, ...opts });
  const biquad = (type, frequency, extra = {}) => new BiquadFilterNode(ctx, { type, frequency: Math.min(frequency, ctx.sampleRate / 2.1), ...extra });
  const input = gain(1, { channelCount: 2, channelCountMode: 'explicit' });
  const output = gain();
  let node = input;
  const chain = (next) => { node.connect(next); node = next; return next; };

  if (fx.lowcut) { chain(biquad('highpass', 80, { Q: 0.7 })); }
  const eq = EQ_BANDS.map((f) => chain(biquad('peaking', f, { Q: 1.1 })));
  const bass = chain(biquad('lowshelf', 95));
  const presence = chain(biquad('peaking', 3200, { Q: 0.8 }));
  const air = chain(biquad('highshelf', 8500));

  // 좌우를 2x2로 섞는다: 밸런스, 폭, 모노, 좌우 바꾸기가 모두 여기서 정해진다.
  const splitter = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
  const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
  chain(splitter);
  const mix = [[gain(), gain()], [gain(), gain()]];
  mix.forEach((row, from) => row.forEach((g, to) => { splitter.connect(g, from); g.connect(merger, 0, to); }));
  node = merger;

  const spin = fx.space === '8d' ? orbit() : null;
  const surround = fx.space === 'space' ? speakers() : null;

  let wet = null;
  if (fx.reverb !== 'none') {
    const conv = new ConvolverNode(ctx, { buffer: impulse(ctx, ROOMS[fx.reverb]), disableNormalization: true });
    const sum = gain();
    wet = gain();
    node.connect(sum);
    node.connect(conv).connect(wet).connect(sum);
    node = sum;
  }
  let press = null;
  let makeup = null;
  if (fx.loud > 0) {
    press = chain(new DynamicsCompressorNode(ctx, { knee: 12, attack: 0.008, release: 0.18 }));
    makeup = chain(gain());
  }
  const master = chain(gain());
  if (needsLimit(fx)) {
    chain(new DynamicsCompressorNode(ctx, { threshold: -1, knee: 0, ratio: 20, attack: 0.001, release: 0.08 }));
    chain(gain(db(-0.57))); // 브라우저 컴프레서가 몰래 더하는 0.57dB를 되돌린다.
  }
  node.connect(output);

  // 8D: 왼쪽과 오른쪽 소리를 조금 벌려 머리 둘레로 돌린다. 120Hz 아래 저음은 가운데에 둔다.
  function orbit() {
    const sum = gain();
    const low = biquad('lowpass', 120, { Q: 0.5 });
    const high = biquad('highpass', 120, { Q: 0.5 });
    node.connect(low).connect(gain(1, { channelCount: 1, channelCountMode: 'explicit' })).connect(sum);
    const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    node.connect(high).connect(split);
    // HRTF만으로는 크기 차이가 작아서, 도는 방향에 맞춰 반대쪽 귀를 조금 더 줄여 준다.
    const ring = gain();
    const ears = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    const join = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
    const near = [gain(), gain()];
    ring.connect(ears);
    near.forEach((g, i) => { ears.connect(g, i); g.connect(join, 0, i); });
    join.connect(sum);
    const pans = [-1, 1].map((side, i) => {
      const p = new PannerNode(ctx, { panningModel: 'HRTF', distanceModel: 'linear', rolloffFactor: 0, channelCount: 1, channelCountMode: 'explicit' });
      split.connect(p, i);
      p.connect(gain(0.7)).connect(ring);
      return { p, side };
    });
    node = sum;
    return (f, from, song) => {
      const n = Math.max(2, Math.ceil(duration * 20));
      const angle = (i) => f.dir * 2 * Math.PI * ((song + (i / (n - 1)) * duration) / f.spin);
      const curve = (param, fn) => { param.cancelScheduledValues(0); param.setValueCurveAtTime(Float32Array.from({ length: n }, (_, i) => fn(i)), from, duration); };
      curve(near[0].gain, (i) => 1 - 0.6 * Math.max(0, Math.sin(angle(i))));
      curve(near[1].gain, (i) => 1 - 0.6 * Math.max(0, -Math.sin(angle(i))));
      pans.forEach(({ p, side }) => {
        const tilt = (side * f.spread * Math.PI) / 360;
        curve(p.positionX, (i) => Math.sin(angle(i) + tilt));
        curve(p.positionZ, (i) => -Math.cos(angle(i) + tilt));
      });
    };
  }

  // 헤드폰 공간 음향: 스테레오를 앞, 옆, 뒤, 위의 가상 스피커로 나눠 놓는다.
  function speakers() {
    const sum = gain();
    const dry = gain();
    const wetBus = gain();
    node.connect(dry).connect(sum);
    wetBus.connect(sum);
    const low = biquad('lowpass', 120, { Q: 0.5 });
    const high = biquad('highpass', 120, { Q: 0.5 });
    node.connect(low).connect(wetBus);
    node.connect(high);
    const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    high.connect(split);
    const mid = gain(), sideL = gain(), sideR = gain(), minus = gain(-1);
    split.connect(gain(0.5), 0).connect(mid); split.connect(gain(0.5), 1).connect(mid);
    split.connect(sideL, 0); split.connect(minus, 1).connect(sideL); // L-R: 넓게 깔린 소리만 옆과 뒤로 보낸다.
    sideL.connect(sideR); sideR.gain.value = -1;
    const put = (from, channel, az, el, level, delay, filter) => {
      const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180;
      const p = new PannerNode(ctx, { panningModel: 'HRTF', rolloffFactor: 0, channelCount: 1, channelCountMode: 'explicit', positionX: Math.sin(a) * Math.cos(e), positionY: Math.sin(e), positionZ: -Math.cos(a) * Math.cos(e) });
      let head = gain(level, { channelCount: 1, channelCountMode: 'explicit' });
      from.connect(head, channel);
      if (delay) head = head.connect(new DelayNode(ctx, { delayTime: delay, maxDelayTime: 0.1 }));
      if (filter) head = head.connect(filter);
      head.connect(p).connect(wetBus);
    };
    put(split, 0, -32, 0, 0.8); put(split, 1, 32, 0, 0.8); put(mid, 0, 0, 0, 0.35);
    put(sideL, 0, -100, 0, 0.45, 0.011); put(sideR, 0, 100, 0, 0.45, 0.013);
    put(sideL, 0, -145, 0, 0.35, 0.021); put(sideR, 0, 145, 0, 0.35, 0.024);
    put(split, 0, -45, 50, 0.3, 0.016, biquad('highshelf', 5000, { gain: 4 })); put(split, 1, 45, 50, 0.3, 0.018, biquad('highshelf', 5000, { gain: 4 }));
    const conv = new ConvolverNode(ctx, { buffer: impulse(ctx, { time: 1.1, damp: 4500 }), disableNormalization: true });
    high.connect(conv).connect(gain(0.16)).connect(wetBus);
    node = sum;
    return (f) => { dry.gain.value = 1 - f.amount; wetBus.gain.value = f.amount * 0.6; };
  }

  let spun = '';
  function update(f, now = at, song = offset) {
    eq.forEach((b, i) => { b.gain.value = f.eq[i]; });
    bass.gain.value = f.bass;
    presence.gain.value = f.clarity * 0.6;
    air.gain.value = f.clarity;
    const w = f.mono ? 0 : f.width;
    const left = f.balance > 0 ? 1 - f.balance : 1;
    const right = f.balance < 0 ? 1 + f.balance : 1;
    const same = (1 + w) / 2, cross = (1 - w) / 2;
    const [a, b] = f.swap ? [cross, same] : [same, cross];
    mix[0][0].gain.value = a * left; mix[1][0].gain.value = b * left;
    mix[0][1].gain.value = b * right; mix[1][1].gain.value = a * right;
    if (wet) wet.gain.value = f.wet;
    if (press) {
      press.threshold.value = -10 - f.loud * 18;
      press.ratio.value = 1.5 + f.loud * 3;
      makeup.gain.value = db(f.loud * 1.5);
    }
    master.gain.value = db(f.gain);
    surround?.(f);
    const key = [f.spin, f.dir, f.spread].join();
    if (spin && key !== spun) { spin(f, now, song); spun = key; }
  }
  update(fx);
  return { input, output, update };
}

// 효과까지 입힌 최종 소리를 만든다. 넘치는 소리는 잘리지 않게 전체 크기를 살짝 줄인다.
export async function renderFx(buffer, fx) {
  if (isNeutral({ ...fx, tempo: 1, key: 0 })) return buffer;
  const rate = buffer.sampleRate;
  const seconds = buffer.duration + tail(fx);
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * rate), rate);
  const graph = buildGraph(ctx, fx, { duration: seconds });
  const source = new AudioBufferSourceNode(ctx, { buffer });
  source.connect(graph.input);
  graph.output.connect(ctx.destination);
  source.start();
  const out = await ctx.startRendering();
  let peak = 0;
  for (let c = 0; c < 2; c++) for (const v of out.getChannelData(c)) if (Math.abs(v) > peak) peak = Math.abs(v);
  if (peak > 0.98) for (let c = 0; c < 2; c++) { const d = out.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= 0.98 / peak; }
  return out;
}
