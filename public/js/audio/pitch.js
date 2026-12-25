// 목소리의 음정을 찾고 고치는 계산. 화면과 상관없는 순수 함수라 워커와 테스트에서 그대로 쓴다.
// 음높이는 모두 MIDI 번호다. 69가 440Hz의 라(A4)이고 1이 반음, 0.01이 1센트다.
export const HOP = 0.01; // 음정을 재는 간격(초)
const LOW = 65, HIGH = 1100; // 노래 목소리의 범위(Hz)
const toMidi = (hz) => 69 + 12 * Math.log2(hz / 440);
const toHz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const median = (list) => { const a = [...list].sort((x, y) => x - y); return a.length ? a[a.length >> 1] : 0; };

// 1. 음정 찾기: YIN으로 후보를 여러 개 구하고, 옥타브를 잘못 건너뛰지 않게 가장 매끄러운 길을 고른다.
export function analyse(mono, rate) {
  const step = Math.max(1, Math.floor(rate / 11000));
  const low = decimate(mono, step);
  const r = rate / step;
  const size = Math.round(r * 0.036), maxLag = Math.ceil(r / LOW), minLag = Math.floor(r / HIGH);
  const frames = Math.max(1, Math.floor(mono.length / rate / HOP));
  const level = new Float32Array(frames);
  const found = [];
  const diff = new Float32Array(maxLag + 2);
  let loudest = 0;
  for (let i = 0; i < frames; i++) {
    const mid = Math.round(i * HOP * r);
    let sum = 0;
    for (let k = mid - (size >> 1); k < mid + (size >> 1); k++) sum += (low[k] || 0) ** 2;
    level[i] = Math.sqrt(sum / size);
    loudest = Math.max(loudest, level[i]);
  }
  const quiet = Math.max(0.0008, loudest * 0.012);
  for (let i = 0; i < frames; i++) {
    const list = [];
    found.push(list);
    if (level[i] < quiet) continue;
    const from = Math.round(i * HOP * r) - ((size + maxLag) >> 1);
    if (from < 0 || from + size + maxLag + 1 >= low.length) continue;
    let run = 0;
    diff[0] = 1;
    for (let lag = 1; lag <= maxLag + 1; lag++) {
      let d = 0;
      for (let k = from; k < from + size; k++) { const v = low[k] - low[k + lag]; d += v * v; }
      run += d;
      diff[lag] = run > 0 ? (d * lag) / run : 1;
    }
    for (let lag = Math.max(2, minLag); lag <= maxLag; lag++) {
      if (diff[lag] >= 0.5 || diff[lag] > diff[lag - 1] || diff[lag] >= diff[lag + 1]) continue;
      const a = diff[lag - 1], b = diff[lag], c = diff[lag + 1];
      const at = lag + (a - c) / (2 * (a - 2 * b + c));
      list.push({ midi: toMidi(r / at), cost: b + lag / maxLag * 0.03 });
    }
    // 두 배 길이에서도 똑같이 반복되어 보이므로, 더 짧은 주기가 비슷하게 맞으면 그쪽을 고른다.
    list.forEach((x) => { if (list.some((y) => y.midi > x.midi + 6 && y.cost < x.cost + 0.08)) x.late = 0.2; });
    list.forEach((x) => { x.cost += x.late || 0; });
    list.sort((x, y) => x.cost - y.cost).splice(5);
  }
  return { pitch: smoothPath(found), level };
}

function decimate(x, step) {
  if (step === 1) return x;
  // 줄이기 전에 높은 소리를 걸러야 가짜 음정이 생기지 않는다.
  const half = step * 6, taps = [];
  for (let k = -half; k <= half; k++) taps.push((k ? Math.sin((Math.PI * k * 0.8) / step) / (Math.PI * k) : 0.8 / step) * (0.5 + 0.5 * Math.cos((Math.PI * k) / (half + 1))));
  const out = new Float32Array(Math.floor(x.length / step));
  for (let i = 0; i < out.length; i++) {
    let v = 0;
    const from = i * step - half;
    for (let k = 0; k < taps.length; k++) v += (x[from + k] || 0) * taps[k];
    out[i] = v;
  }
  return out;
}

// 소리가 없거나 숨소리인 곳은 NaN
function smoothPath(found) {
  const NONE = { midi: NaN, cost: 0.3 };
  let last = [{ score: 0 }], states = [NONE];
  const back = [];
  for (const list of found) {
    const now = [NONE, ...list];
    const next = now.map((n) => {
      let best = Infinity, from = 0;
      states.forEach((s, j) => {
        const a = Number.isNaN(n.midi), b = Number.isNaN(s.midi);
        const move = a && b ? 0 : a || b ? 0.12 : Math.min(0.9, Math.abs(n.midi - s.midi) * 0.09);
        if (last[j].score + move < best) { best = last[j].score + move; from = j; }
      });
      return { score: best + n.cost, from };
    });
    back.push({ now, next });
    last = next; states = now;
  }
  const pitch = new Float32Array(found.length);
  let k = last.reduce((b, s, i) => (s.score < last[b].score ? i : b), 0);
  for (let i = back.length - 1; i >= 0; i--) { pitch[i] = back[i].now[k].midi; k = back[i].next[k].from; }
  return pitch;
}

function runs(pitch) {
  const out = [];
  for (let i = 0, from = -1; i <= pitch.length; i++) {
    const on = i < pitch.length && !Number.isNaN(pitch[i]);
    if (on && from < 0) from = i;
    if (!on && from >= 0) { out.push([from, i]); from = -1; }
  }
  return out;
}

// 2. 음표로 나누기. 떨림(비브라토)은 한 음으로 묶고, 음이 옮겨 간 곳과 다시 소리 낸 곳에서 자른다.
// 음표: s, e  원본에서 가져올 구간(초)      a, b  곡에 놓이는 구간(초). 원본과 길이가 다르면 늘이거나 줄인다.
//       p     부른 음    d  옮길 반음         v     떨림을 펴는 정도(0~1)
//       f     처지거나 뜨는 흐름을 펴는 정도(0~1)      q     떨림의 폭을 고르게 하는 정도(0~1)
//       w, r, o  넣은 바이브레이션의 깊이(반음), 빠르기(초당 횟수), 시작하기까지의 시간(초). w가 없으면 넣지 않은 것이다.
//       l, t  앞뒤로 함께 다니는 자음과 여운(초)  c     원래 자리에서 떼어 낸 음표(붙여넣었거나 길이를 바꿈)
export function findNotes({ pitch, level }) {
  const notes = [];
  for (const [from, to] of runs(pitch)) {
    if (to - from < 6) continue;
    const part = pitch.subarray(from, to);
    const base = Math.floor(part.reduce((a, b) => Math.min(a, b))) - 1;
    const count = Math.min(120, Math.ceil(part.reduce((a, b) => Math.max(a, b)) - base) * 2 + 3);
    const CHANGE = 7;
    let score = new Float32Array(count);
    const back = [];
    part.forEach((p) => {
      let best = 0;
      for (let k = 1; k < count; k++) if (score[k] < score[best]) best = k;
      const next = new Float32Array(count), row = new Uint8Array(count);
      for (let k = 0; k < count; k++) {
        const stay = score[k] <= score[best] + CHANGE;
        row[k] = stay ? k : best;
        next[k] = (stay ? score[k] : score[best] + CHANGE) + Math.min(2, Math.abs(p - (base + k / 2)));
      }
      back.push(row);
      score = next;
    });
    let k = score.indexOf(Math.min(...score));
    const cuts = [to];
    for (let i = back.length - 1; i > 0; i--) { const prev = back[i][k]; if (prev !== k) cuts.push(from + i); k = prev; }
    cuts.push(from);
    cuts.reverse();
    let parts = cuts.slice(1).map((end, i) => [cuts[i], end]);
    parts = parts.flatMap(([a, b]) => splitDips(level, a, b));
    const first = notes.length;
    for (const [a, b] of parts) {
      const p = centre(pitch, a, b);
      const prev = notes.length > first ? notes.at(-1) : null;
      if (prev && (b - a < 7 || prev.b - prev.a < 7)) { prev.b = b; prev.p = centre(pitch, prev.a, b); } else notes.push({ a, b, p });
    }
  }
  // 자음과 여운은 음표 사이에서 가장 조용한 곳을 경계로 가까운 음표에 나눠 준다.
  const quietest = (a, b) => { let k = a; for (let i = a; i <= b; i++) if ((level[i] || 0) < (level[k] || 0)) k = i; return k; };
  return notes.map(({ a, b, p }, i) => {
    const before = i ? notes[i - 1].b : 0, after = notes[i + 1]?.a ?? level.length - 1;
    const l = before === a ? 0 : a - quietest(Math.max(before, a - 15), a), t = after === b ? 0 : quietest(b, Math.min(after, b + 20)) - b;
    return { s: a * HOP, e: b * HOP, a: a * HOP, b: b * HOP, p, d: 0, v: 0, l: l * HOP, t: t * HOP, c: 0 };
  });
}
export const isTuned = (tune) => Boolean(tune && (tune.mute?.length || tune.notes.some((n) => n.d || n.v || n.f || n.q || n.c || n.w)));
export const tunedLength = (length, rate, tune) => Math.max(length, isTuned(tune) ? Math.round((tune.len || 0) * rate) : 0);
function splitDips(level, a, b) {
  for (let i = a + 10; i < b - 10; i++) {
    if (level[i] > level[i - 1] || level[i] > level[i + 1]) continue;
    let l = 0, r = 0;
    for (let k = Math.max(a, i - 15); k < i; k++) l = Math.max(l, level[k]);
    for (let k = i + 1; k < Math.min(b, i + 16); k++) r = Math.max(r, level[k]);
    if (level[i] < Math.min(l, r) * 0.35) return [[a, i], ...splitDips(level, i, b)];
  }
  return [[a, b]];
}
// 처음과 끝은 미끄러지는 때가 많아서 가운데의 중간값을 그 음표의 음으로 본다.
function centre(pitch, a, b) {
  const edge = Math.floor((b - a) * 0.15);
  return median(pitch.subarray(a + edge, b - edge).filter((v) => !Number.isNaN(v)));
}
export function measure(pitch, s, e) { return centre(pitch, Math.round(s / HOP), Math.round(e / HOP)); }

// 3. 조 찾기. 오래 부른 음의 분포를 장조와 단조의 본보기와 비교한다. (크럼핸슬의 방법)
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
export function findKey(notes) {
  const sum = new Array(12).fill(0);
  notes.forEach((n) => { sum[((Math.round(n.p) % 12) + 12) % 12] += n.e - n.s; });
  if (sum.filter(Boolean).length < 4) return 'all';
  const fit = (shape, root) => {
    const mean = (l) => l.reduce((a, b) => a + b) / 12;
    const a = mean(sum), b = mean(shape);
    let top = 0, x = 0, y = 0;
    sum.forEach((v, i) => { const u = shape[(i - root + 12) % 12] - b; top += (v - a) * u; x += (v - a) ** 2; y += u * u; });
    return top / Math.sqrt(x * y || 1);
  };
  let best = ['all', -Infinity];
  for (let root = 0; root < 12; root++) for (const [mode, shape] of [['major', MAJOR], ['minor', MINOR]]) { const v = fit(shape, root); if (v > best[1]) best = [`${root}-${mode}`, v]; }
  return best[0];
}
const STEPS = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
export function inKey(key, midi) {
  if (key === 'all') return true;
  const [root, mode] = key.split('-');
  return STEPS[mode].includes((((midi - root) % 12) + 12) % 12);
}
export function nearest(key, midi) {
  const mid = Math.round(midi);
  let best = mid, far = Infinity;
  for (let k = mid - 2; k <= mid + 2; k++) if (inKey(key, k) && Math.abs(k - midi) < far) { best = k; far = Math.abs(k - midi); }
  return best;
}

// 앞뒤의 슬라이드(음을 끌어 올리거나 내리는 곳)를 뺀, 음이 자리 잡은 구간. 감정이 담긴 곳이라 떨림을 고칠 때 건드리지 않는다.
function settled(pitch, n) {
  const from = Math.round(n.s / HOP), to = Math.min(pitch.length, Math.round(n.e / HOP)), reach = Math.floor((to - from) * 0.4);
  let a = from, b = to;
  while (a < from + reach && !(Math.abs(pitch[a] - n.p) < 0.35)) a++;
  while (b > to - reach && !(Math.abs(pitch[b - 1] - n.p) < 0.35)) b--;
  return [a, b];
}
// 음표 안에서 부른 음을 얼마나 옮길지(반음). 음표의 음에서 벗어난 만큼을 천천히 흐르는 성분과 떨림으로 나눠서 따로 고친다.
//   v  벗어난 것 전체를 줄이는 정도    f  음이 처지거나 뜨는 흐름을 펴는 정도    q  떨림의 폭을 고르게 하는 정도 (모두 0~1)
export function bend(pitch, n) {
  const from = Math.round(n.s / HOP), to = Math.min(pitch.length, Math.round(n.e / HOP)), out = new Float32Array(Math.max(0, to - from)).fill(n.d);
  if (!n.v && !n.f && !n.q) return out;
  const [a, b] = settled(pitch, n), size = b - a;
  if (size < 4) return out;
  const off = Float32Array.from({ length: size }, (_, i) => { const v = pitch[a + i] - n.p; return Number.isNaN(v) ? 0 : Math.max(-1.5, Math.min(1.5, v)); });
  const flow = new Float32Array(size);
  if (n.f || n.q) for (let i = 0; i < size; i++) { // 떨림 한 번(약 0.18초)보다 넓게 평균을 내면 흐름만 남는다.
    let sum = 0, w = 0;
    for (let k = -18; k <= 18; k++) if (off[i + k] !== undefined) { const g = 1 + Math.cos((Math.PI * k) / 19); sum += off[i + k] * g; w += g; }
    flow[i] = sum / w;
  }
  const width = off.map((v, i) => { let top = 0; for (let k = -9; k <= 9; k++) if (off[i + k] !== undefined) top = Math.max(top, Math.abs(off[i + k] - flow[i + k])); return top; });
  const usual = median(width);
  for (let i = 0; i < size; i++) {
    const shake = off[i] - flow[i], even = n.q && usual > 0.08 ? 1 + n.q * (Math.max(0.35, Math.min(2.5, usual / Math.max(0.02, width[i]))) - 1) : 1;
    const want = (flow[i] * (1 - (n.f || 0)) + shake * even) * (1 - n.v);
    const edge = Math.min(1, (a > from ? i + 1 : 9) / 4, (b < to ? size - i : 9) / 4); // 슬라이드와 만나는 곳은 서서히 바꾼다.
    out[a - from + i] += (want - off[i]) * edge;
  }
  return out;
}
// 떨림이 한 번 끝날 때마다 나눌 자리(원본의 초). 떨림마다 음을 따로 고칠 수 있게 한다.
export function cycles(pitch, n) {
  const [a, b] = settled(pitch, n), cuts = [];
  const flow = (i) => { let sum = 0, w = 0; for (let k = -10; k <= 10; k++) if (i + k >= a && i + k < b && !Number.isNaN(pitch[i + k])) { sum += pitch[i + k]; w++; } return sum / w; };
  let before = 0;
  for (let i = a; i < b; i++) { const off = pitch[i] - flow(i); if (off > 0.05 && before < 0 && (i - (cuts.at(-1) ?? a - 99)) >= 8) cuts.push(i); if (Math.abs(off) > 0.05) before = Math.sign(off); }
  return cuts.map((i) => i * HOP).filter((t) => t - n.s >= 0.07 && n.e - t >= 0.07);
}

// 고친 뒤에 들려야 할 음에서 부른 음을 뺀 값(반음). 음표가 이어지는 곳은 부드럽게 잇는다.
export function offsets(pitch, notes) {
  const out = new Float32Array(pitch.length);
  for (const n of notes) {
    if (!n.d && !n.v && !n.f && !n.q) continue;
    const from = Math.round(n.s / HOP);
    bend(pitch, n).forEach((v, i) => { if (!Number.isNaN(pitch[from + i])) out[from + i] = v; });
  }
  const soft = new Float32Array(out.length);
  for (const [a, b] of runs(pitch)) for (let i = a; i < b; i++) {
    let sum = 0, w = 0;
    for (let k = -2; k <= 2; k++) if (i + k >= a && i + k < b) { const g = 3 - Math.abs(k); sum += out[i + k] * g; w += g; }
    soft[i] = sum / w;
  }
  return soft;
}

// 바이브레이션. 곧게 시작해서 점점 깊어지고, 빠르기와 깊이가 조금씩 흔들려야 사람이 부른 것처럼 들린다.
// 곡에 놓인 시간으로 계산하므로 음표를 늘여도 떨리는 빠르기는 그대로다. 결과는 더할 반음
export function vibrato(n, time) {
  if (!n.w || time <= n.a || time >= n.b) return 0;
  const length = n.b - n.a, wait = Math.min(n.o, length * 0.6), x = time - n.a - wait;
  if (x <= 0) return 0;
  const seed = n.s * 37 + n.p;
  const rise = Math.min(1, x / Math.min(0.4, (length - wait) * 0.5));
  const depth = rise * rise * (3 - 2 * rise) * Math.min(1, (n.b - time) / 0.08) * (1 + 0.12 * Math.sin(2 * Math.PI * 1.3 * x + seed));
  const turns = n.r * (x - 0.03 * (1 - Math.exp(-x / 0.3))) + 0.05 * (Math.sin(2 * Math.PI * 0.9 * x + seed) - Math.sin(seed));
  return n.w * depth * Math.sin(2 * Math.PI * turns);
}

// 4. 음정 바꾸기(TD-PSOLA). 성대가 한 번 울릴 때마다 한 조각씩 떼어 간격만 바꿔 다시 놓는다.
// 조각 자체는 그대로라 목소리 색이 변하지 않고, 고친 음표가 없는 곳은 원본 샘플을 그대로 쓴다.
// tune: { notes, mute, len }  mute는 음표를 떼어 내서 비워 둘 구간, len은 뒤로 늘어난 곡의 길이(초)
export function retune(channels, rate, pitch, tune) {
  const { notes, mute = [] } = tune;
  const mono = mixdown(channels);
  const out = channels.map((c) => { const x = new Float32Array(tunedLength(c.length, rate, tune)); x.set(c); return x; });
  // 제자리에 있는 음표
  const still = notes.filter((n) => !n.c), waving = still.filter((n) => n.w);
  const shift = offsets(pitch, still);
  for (const [a, b] of runs(pitch)) {
    let changed = false;
    for (let i = a; i < b; i++) if (Math.abs(shift[i]) > 0.005) changed = true;
    const waves = waving.filter((n) => n.b > a * HOP && n.a < b * HOP);
    if ((!changed && !waves.length) || b - a < 4) continue;
    const run = resing(channels, mono, rate, pitch, shift, a, b, waves);
    if (run) lay(out, run.wet, run.from, rate * 0.006); // 양 끝은 한 주기 정도 원본과 겹쳐서 이음매를 없앤다.
  }
  for (const [x, y] of mute) hush(out, Math.round(x * rate), Math.round(y * rate), Math.round(rate * 0.004));
  // 떼어 낸 음표. 원본에서도 곡에서도 이어진 음표끼리는 한 번에 불러야 이음매가 없다.
  for (const chain of chains(notes)) place(channels, mono, out, rate, pitch, notes, chain);
  return out;
}
const touching = (x, y) => Math.abs(x.e - y.s) < 1e-4 && Math.abs(x.b - y.a) < 1e-4;
function chains(notes) {
  const out = [];
  notes.forEach((n, i) => { if (i && touching(notes[i - 1], n)) out.at(-1).push(n); else out.push([n]); });
  return out.filter((list) => list.some((n) => n.c));
}
function hush(out, from, to, fade) {
  for (const x of out) for (let i = Math.max(0, from); i < Math.min(x.length, to); i++) x[i] *= Math.max(0, 1 - Math.min(i - from, to - 1 - i) / fade);
}
// 만든 소리를 from 자리에 바꿔 넣는다. 양 끝은 부드럽게 겹친다.
function lay(out, wet, from, fade) {
  const n = wet[0].length;
  const soft = Math.max(1, Math.min(n >> 2, Math.round(fade)));
  wet.forEach((w, c) => {
    const x = out[c];
    for (let i = Math.max(0, -from); i < n && from + i < x.length; i++) {
      const g = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, i / soft, (n - 1 - i) / soft));
      x[from + i] = x[from + i] * (1 - g) + w[i] * g;
    }
  });
}

function place(channels, mono, out, rate, pitch, notes, chain) {
  const first = chain[0], last = chain.at(-1);
  const at = notes.indexOf(first), prev = notes[at - 1], next = notes[at + chain.length];
  const lead = Math.max(0, Math.min(first.l, prev ? first.a - prev.b : first.a)), tail = Math.max(0, Math.min(last.t, next ? next.a - next.l - last.b : Infinity));
  const map = (x, i, o) => { // 음표마다 다른 빠르기로 원본의 시간과 곡의 시간을 오간다.
    const n = chain.find((k) => x < k[i[1]]) || last;
    return n[o[0]] + ((x - n[i[0]]) * (n[o[1]] - n[o[0]])) / (n[i[1]] - n[i[0]]);
  };
  const a = Math.round(first.s / HOP), b = Math.min(pitch.length, Math.round(last.e / HOP) + 1);
  const run = resing(channels, mono, rate, filled(pitch, a, b), offsets(pitch, chain), a, b, chain, (x) => map(x / rate, 'se', 'ab') * rate, (x) => map(x / rate, 'ab', 'se') * rate);
  const from = Math.round((first.a - lead) * rate), to = Math.round((last.b + tail) * rate);
  const wet = channels.map((x) => {
    const w = new Float32Array(Math.max(1, to - from));
    const move = run ? run.head : Math.round((first.s - first.a) * rate);
    const stop = run ? Math.min(w.length, run.from - from + Math.round(rate * 0.003)) : w.length;
    for (let i = 0; i < stop; i++) w[i] = x[from + i + move] || 0;
    if (run) for (let i = Math.max(0, run.from - from + run.wet[0].length - Math.round(rate * 0.003)); i < w.length; i++) w[i] = x[from + i + run.foot] || 0;
    return w;
  });
  if (run) lay(wet, run.wet, run.from - from, rate * 0.003);
  lay(out, wet, from, rate * 0.004);
}
// 붙여 놓은 음표 사이의 짧은 숨은 앞뒤 음으로 메운다.
function filled(pitch, a, b) {
  const out = pitch.slice();
  for (let i = a, last = out.subarray(a, b).find((v) => !Number.isNaN(v)) ?? 60; i < b; i++) { if (Number.isNaN(out[i])) out[i] = last; else last = out[i]; }
  return out;
}
export function mixdown(channels) {
  if (channels.length === 1) return channels[0];
  return channels[0].map((v, i) => channels.reduce((s, c) => s + c[i], 0) / channels.length);
}

const between = (list, a, b, at) => {
  const x = Math.max(a, Math.min(b - 1, at)), i = Math.floor(x), j = Math.min(b - 1, i + 1);
  return list[i] + (list[j] - list[i]) * (x - i);
};

// 원본의 a~b 구간을 새 음정으로 다시 부른다. toOut과 toSrc는 원본과 곡의 시간(샘플)을 서로 바꾼다.
// head와 foot은 앞뒤에 원본을 이어 붙일 때 파형이 맞물리도록 옮길 거리다.
function resing(channels, mono, rate, pitch, shift, a, b, notes, toOut = (x) => x, toSrc = (x) => x) {
  const frame = rate * HOP;
  const start = Math.max(0, Math.round(a * frame)), end = Math.min(mono.length, Math.round((b - 1) * frame));
  const marks = pulses(mono, start, end, (t) => rate / toHz(between(pitch, a, b, t / frame)));
  if (marks.length < 4) return null;
  const first = toOut(marks[1]), last = toOut(marks.at(-2));
  const from = Math.ceil(first), to = Math.floor(last);
  if (to - from < 8) return null;
  const wet = channels.map(() => new Float32Array(to - from));
  let k = 1, at = first;
  for (let t = first; t <= last + 1;) {
    const src = toSrc(t);
    while (k < marks.length - 2 && Math.abs(marks[k + 1] - src) < Math.abs(marks[k] - src)) k++;
    const left = marks[k] - marks[k - 1], right = marks[k + 1] - marks[k];
    const r = 2 ** ((between(shift, a, b, src / frame) + notes.reduce((sum, n) => sum + vibrato(n, t / rate), 0)) / 12);
    grain(channels, wet, from, marks[k], t, left, right, 1 / r);
    at = t;
    t += (src < marks[k] ? left : right) / r;
  }
  return { wet, from, head: Math.round(marks[1] - first), foot: Math.round(marks[k] - at) };
}

// 성대 울림의 위치. 바로 앞 조각과 가장 닮은 곳을 찾아 이어 가고, 샘플보다 잘게 맞춘다.
function pulses(x, start, end, period) {
  let mid = start, top = 0;
  const centreAt = (start + end) >> 1, one = period(centreAt);
  for (let i = Math.round(centreAt - one / 2); i < centreAt + one / 2; i++) if (Math.abs(x[i]) > top) { top = Math.abs(x[i]); mid = i; }
  const walk = (dir) => {
    const list = [];
    let at = mid;
    for (;;) {
      const T = period(at);
      const guess = at + dir * T;
      if (guess < start - T / 2 || guess > end + T / 2 || guess - T < 0 || guess + T >= x.length) break;
      const half = Math.round(T / 2), here = Math.round(at), reach = Math.max(2, Math.round(T * 0.18));
      const scores = [];
      for (let k = -reach; k <= reach; k++) {
        const to = Math.round(guess) + k;
        let xy = 0, yy = 1e-9, xx = 1e-9;
        for (let j = -half; j <= half; j++) { const u = x[here + j] || 0, v = x[to + j] || 0; xy += u * v; yy += v * v; xx += u * u; }
        scores.push(xy / Math.sqrt(xx * yy) - 0.1 * (k / reach) ** 2);
      }
      let best = 0;
      scores.forEach((v, i) => { if (v > scores[best]) best = i; });
      let next = Math.round(guess) + best - reach + (at - here);
      if (best > 0 && best < scores.length - 1) { const [p, q, r] = scores.slice(best - 1, best + 2); const bend = p - 2 * q + r; if (bend < 0) next += (p - r) / (2 * bend); }
      list.push(next);
      at = next;
    }
    return list;
  };
  return [...walk(-1).reverse(), mid, ...walk(1)];
}

// 샘플 사이 값을 읽는 표(창을 씌운 sinc). 반올림해서 놓으면 음이 거칠어진다.
const TAPS = 16, FINE = 512;
const SINC = new Float32Array((FINE + 1) * TAPS);
for (let f = 0; f <= FINE; f++) for (let i = 0; i < TAPS; i++) {
  const u = i - TAPS / 2 + 1 - f / FINE;
  SINC[f * TAPS + i] = Math.abs(u) < 1e-9 ? 1 : Math.abs(u) >= TAPS / 2 ? 0 : (Math.sin(Math.PI * u) / (Math.PI * u)) * (0.5 + 0.5 * Math.cos((2 * Math.PI * u) / TAPS));
}
function grain(channels, wet, from, source, target, left, right, gain) {
  const a = Math.max(from, Math.ceil(target - left)), b = Math.min(from + wet[0].length - 1, Math.floor(target + right));
  const move = source - target;
  const whole = Math.floor(move), row = Math.round((move - whole) * FINE) * TAPS;
  for (let n = a; n <= b; n++) {
    const u = n - target;
    const w = gain * (0.5 + 0.5 * Math.cos((Math.PI * u) / (u < 0 ? left : right)));
    const at = n + whole - TAPS / 2 + 1;
    for (let c = 0; c < channels.length; c++) {
      let v = 0;
      const x = channels[c];
      for (let i = 0; i < TAPS; i++) v += (x[at + i] || 0) * SINC[row + i];
      wet[c][n - from] += v * w;
    }
  }
}
