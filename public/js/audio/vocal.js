// 보컬 정리에 쓰는 계산: 잡음 줄이기, 숨소리와 파열음과 입소리 찾기, 프레이즈 나누기, 볼륨 고르게 하기.
// 화면과 상관없는 순수 함수라 워커와 테스트에서 그대로 쓴다. (워커에서 pitch.js와 이어 붙이므로 이름이 겹치지 않게 한다)
export const FRAME = 0.01; // 소리를 살피는 간격(초)
export const toDb = (v) => 20 * Math.log10(Math.max(v, 1e-7));
export const fromDb = (v) => 10 ** (v / 20);
export const percentile = (list, k) => { const a = Float64Array.from(list).sort(); return a.length ? a[Math.min(a.length - 1, Math.max(0, Math.floor(a.length * k)))] : -140; };

// 2의 거듭제곱 크기의 FFT. 두 채널을 실수부와 허수부에 하나씩 넣으면 한 번에 계산된다.
function makeFft(n) {
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), order = new Uint32Array(n);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
  for (let i = 0, bits = Math.log2(n); i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); order[i] = r; }
  return (re, im, back) => {
    for (let i = 0; i < n; i++) { const j = order[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2, step = n / size;
      for (let i = 0; i < n; i += size) for (let j = 0, k = 0; j < half; j++, k += step) {
        const c = cos[k], s = back ? sin[k] : -sin[k], a = i + j, b = a + half;
        const x = re[b] * c - im[b] * s, y = re[b] * s + im[b] * c;
        re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
      }
    }
    if (back) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  };
}
const gridOf = (rate) => { const size = rate > 60000 ? 4096 : 2048; return { size, hop: size / 4, win: Float64Array.from({ length: size }, (_, i) => Math.sin((Math.PI * (i + 0.5)) / size)) }; };

// 1. 잡음 지문: 목소리 없이 잡음만 있는 구간의 주파수별 크기
export function noisePrint(channels, rate, a, b) {
  const { size, hop, win } = gridOf(rate), fft = makeFft(size);
  const from = Math.max(0, Math.round(a * rate)), to = Math.min(channels[0].length, Math.round(b * rate));
  const power = new Float64Array(size / 2 + 1), re = new Float64Array(size), im = new Float64Array(size);
  const left = channels[0], right = channels[1];
  let count = 0;
  for (let at = from; at === from || at + size <= to; at += hop) {
    for (let i = 0; i < size; i++) { const k = at + i, on = k < to ? win[i] : 0; re[i] = (left[k] || 0) * on; im[i] = right ? (right[k] || 0) * on : 0; }
    fft(re, im);
    for (let k = 0; k <= size / 2; k++) { const m = (size - k) % size; power[k] += (re[k] ** 2 + im[k] ** 2 + re[m] ** 2 + im[m] ** 2) / 2; }
    count++;
  }
  const covered = Math.min(1, (to - from) / size) || 1;
  return power.map((p) => p / count / covered);
}
// 지문과 비슷한 크기의 소리만 줄인다. most(dB)보다 더 줄이지는 않아서 목소리가 깎이지 않는다.
export function denoise(channels, rate, print, most) {
  const { size, hop, win } = gridOf(rate), fft = makeFft(size), half = size / 2, length = channels[0].length;
  const out = channels.map(() => new Float32Array(length));
  const re = new Float64Array(size), im = new Float64Array(size), gain = new Float64Array(half + 1).fill(1), soft = new Float64Array(half + 1), before = new Float64Array(half + 1);
  const floor = fromDb(-most), left = channels[0], right = channels[1];
  const noise = print.map((_, k) => { let sum = 0, w = 0; for (let j = -2; j <= 2; j++) if (print[k + j] !== undefined) { sum += print[k + j]; w++; } return Math.max(1e-14, (sum / w) * 1.6); });
  for (let at = -size + hop; at < length; at += hop) {
    for (let i = 0; i < size; i++) { const k = at + i; re[i] = (left[k] || 0) * win[i]; im[i] = right ? (right[k] || 0) * win[i] : 0; }
    fft(re, im);
    for (let k = 0; k <= half; k++) {
      const m = (size - k) % size, ratio = (re[k] ** 2 + im[k] ** 2 + re[m] ** 2 + im[m] ** 2) / 2 / noise[k];
      // 바로 앞 순간의 결과를 함께 보아야 물방울 같은 잡음이 생기지 않는다.
      const clean = 0.94 * before[k] + 0.06 * Math.max(0, ratio - 1);
      const g = clean / (1 + clean), sure = ratio > 12 ? 1 - 1 / ratio : 0;
      gain[k] = Math.max(floor, g, sure);
      before[k] = Math.max(g, sure) ** 2 * ratio;
    }
    for (let k = 0; k <= half; k++) soft[k] = Math.max(gain[k], (gain[Math.max(0, k - 1)] + 2 * gain[k] + gain[Math.min(half, k + 1)]) / 4); // 배음의 곁은 살리고, 목소리 자체는 줄이지 않는다.
    for (let k = 0; k <= half; k++) { const m = (size - k) % size; re[k] *= soft[k]; im[k] *= soft[k]; if (m !== k) { re[m] *= soft[k]; im[m] *= soft[k]; } }
    fft(re, im, true);
    for (let i = Math.max(0, -at); i < size && at + i < length; i++) { const w = win[i] / 2; out[0][at + i] += re[i] * w; if (right) out[1][at + i] += im[i] * w; }
  }
  return out;
}

// 2. 소리 살피기. 10ms마다 전체 크기, 아주 낮은 소리, 높은 소리의 크기(dB)를 잰다.
function secondOrder(type, f, rate, q = Math.SQRT1_2) {
  const w = (2 * Math.PI * Math.min(f, rate * 0.45)) / rate, a = Math.sin(w) / (2 * q), c = Math.cos(w), n = 1 + a;
  const b = type === 'low' ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : type === 'high' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [a, 0, -a];
  return [b[0] / n, b[1] / n, b[2] / n, (-2 * c) / n, (1 - a) / n];
}
export function filtered(x, coefs, back = false) {
  const [b0, b1, b2, a1, a2] = coefs, out = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let k = 0; k < x.length; k++) {
    const i = back ? x.length - 1 - k : k, v = x[i], y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = y; out[i] = y;
  }
  return out;
}
export function levels(x, rate) {
  const step = rate * FRAME, n = Math.max(1, Math.ceil(x.length / step)), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * step), b = Math.min(x.length, Math.floor((i + 1) * step));
    let sum = 0;
    for (let k = a; k < b; k++) sum += x[k] * x[k];
    out[i] = 10 * Math.log10(Math.max(1e-14, sum / Math.max(1, b - a)));
  }
  return out;
}
export const bandLevels = (x, rate, from, to) => levels(filtered(filtered(x, secondOrder('high', from, rate)), secondOrder('low', to, rate)), rate);

// pitch: pitch.js가 10ms마다 찾은 음. 목소리가 아닌 곳은 NaN이다.
export function study(mono, rate, pitch) {
  const all = levels(mono, rate);
  const sub = secondOrder('low', 75, rate), high = secondOrder('high', 5000, rate);
  const low = levels(filtered(filtered(mono, sub), sub), rate), top = levels(filtered(filtered(mono, high), high), rate);
  const sung = all.filter((_, i) => i < pitch.length && !Number.isNaN(pitch[i]));
  const voice = sung.length ? percentile(sung, 0.5) : percentile(all, 0.8);
  const floor = Math.max(-90, percentile(all, 0.08));
  return { all, low, top, pitch, voice, floor, on: (i) => i < pitch.length && !Number.isNaN(pitch[i]) };
}
function spans(n, test, join = 0) {
  const out = [];
  for (let i = 0, from = -1; i <= n; i++) {
    const yes = i < n && test(i);
    if (yes && from < 0) from = i;
    if (!yes && from >= 0) { if (out.length && from - out.at(-1)[1] <= join) out.at(-1)[1] = i; else out.push([from, i]); from = -1; }
  }
  return out;
}
const seconds = (list) => list.map(([a, b]) => [Math.round(a * FRAME * 1000) / 1000, Math.round(b * FRAME * 1000) / 1000]);

// 가장 조용한 0.4초. 숫자로 완전히 비어 있는 곳은 잡음의 모양을 알 수 없어 건너뛴다.
export function quietSpot({ all }) {
  const n = 40;
  let best = null;
  for (let i = 0; i + n <= all.length; i += 4) {
    let top = -140, sum = 0;
    for (let k = i; k < i + n; k++) { top = Math.max(top, all[k]); sum += all[k]; }
    if (sum / n > -100 && (!best || top < best.top)) best = { top, a: i };
  }
  return best && seconds([[best.a, best.a + n]])[0];
}
// 숨소리: 음이 없고, 노래보다 작고, 잡음보다 크고, 바로 뒤에 노래가 나온다.
export function findBreaths(st) {
  const { all, top, voice, floor, on } = st;
  const hiss = (i) => top[i] > all[i] - 3.5 && all[i] > voice - 20; // ㅅ, ㅊ 같은 치찰음
  const quiet = Math.max(floor + 7, voice - 50);
  return seconds(spans(all.length, (i) => !on(i) && all[i] > quiet && all[i] < voice - 9 && !hiss(i), 3).filter(([a, b]) => {
    if (b - a < 12 || b - a > 130) return false;
    for (let i = b; i < b + 35; i++) if (on(i)) return true;
    return false;
  }));
}
// 파열음(ㅍ, ㅂ 같은 바람 소리): 75Hz 아래가 갑자기 목소리만큼 커지는 곳
export function findPops(st) {
  const { all, low, voice, on } = st;
  const usual = percentile(low.filter((_, i) => on(i)), 0.5);
  const mark = Math.max(usual + 13, voice - 14);
  return seconds(spans(all.length, (i) => low[i] > mark, 2).filter(([a, b]) => b - a >= 2 && b - a <= 25));
}
// 입에서 나는 딱 소리: 앞뒤 소리에 비해 혼자 튀는 3ms보다 짧은 충격
export function findClicks(x, rate) {
  const n = x.length, wide = Math.round(rate * 0.012), core = Math.round(rate * 0.0015);
  const sum = new Float64Array(n + 1), bend = new Float32Array(n);
  for (let i = 0; i < n; i++) { bend[i] = i > 1 ? Math.abs(x[i] - 2 * x[i - 1] + x[i - 2]) : 0; sum[i + 1] = sum[i] + bend[i]; }
  const out = [];
  for (let i = wide; i < n - wide; i++) {
    if (bend[i] < 0.004) continue;
    const around = (sum[i + wide] - sum[i - wide] - (sum[i + core] - sum[i - core])) / (2 * (wide - core));
    if (bend[i] < around * 14 + 0.002) continue;
    const at = i / rate, last = out.at(-1);
    if (last && at - last[1] < 0.0015) last[1] = at + 0.0004; else out.push([at - 0.0004, at + 0.0004]);
  }
  return out.filter(([a, b]) => b - a < 0.004).map(([a, b]) => [Math.round(a * 1e5) / 1e5, Math.round(b * 1e5) / 1e5]);
}
// 프레이즈: 조용한 틈이 gap초보다 길면 나눈다. 숨소리는 다음 프레이즈에 딸려 간다.
export function findPhrases(st, gap = 0.3) {
  const { all, voice, floor } = st;
  const quiet = Math.min(voice - 12, Math.max(floor + 7, voice - 42));
  const list = spans(all.length, (i) => all[i] > quiet, Math.round(gap / FRAME)).filter(([a, b]) => { let top = -140; for (let i = a; i < b; i++) top = Math.max(top, all[i]); return b - a > 5 && top > quiet + 5; });
  return seconds(list.map(([a, b], i) => [Math.max(list[i - 1]?.[1] ?? 0, a - 5), Math.min(list[i + 1]?.[0] ?? all.length, b + 10)]));
}
export function survey(mono, rate, pitch) {
  const st = study(mono, rate, pitch);
  return { voice: st.voice, floor: st.floor, quiet: quietSpot(st), breaths: findBreaths(st), pops: findPops(st), clicks: findClicks(mono, rate), phrases: findPhrases(st), levels: st.all };
}

// 3. 고치기. care: { noise: { a, b, db }, breaths: [[a, b]], breath: dB, pops: [[a, b]], clicks: [[a, b]] }
export function repair(channels, rate, care) {
  let out = channels;
  if (care.noise) out = denoise(out, rate, noisePrint(channels, rate, care.noise.a, care.noise.b), care.noise.db);
  if (out === channels) out = channels.map((c) => c.slice());
  for (const x of out) {
    for (const [a, b] of care.clicks || []) patch(x, Math.round(a * rate), Math.round(b * rate));
    for (const [a, b] of care.pops || []) thump(x, rate, a, b);
    if (care.breath) for (const [a, b] of care.breaths || []) turnDown(x, rate, a, b, care.breath);
  }
  return out;
}
// 튀는 자리를 앞뒤의 기울기에 맞는 곡선으로 메운다.
function patch(x, a, b) {
  if (a < 3 || b > x.length - 4) return;
  const n = b - a, p = x[a], q = x[b], u = ((x[a] - x[a - 3]) / 3) * n, v = ((x[b + 3] - x[b]) / 3) * n;
  for (let i = 1; i < n; i++) { const t = i / n, s = t * t, c = s * t; x[a + i] = (2 * c - 3 * s + 1) * p + (c - 2 * s + t) * u + (3 * s - 2 * c) * q + (c - s) * v; }
}
// 파열음이 난 곳에서만 낮은 소리를 뺀다. 앞뒤로 두 번 걸러서 위상이 밀리지 않으므로 원래 소리와 매끄럽게 이어진다.
function thump(x, rate, a, b) {
  const pad = Math.round(rate * 0.12), edge = Math.round(rate * 0.012);
  const from = Math.round(a * rate) - edge, to = Math.round((b + 0.02) * rate) + edge;
  const at = Math.max(0, from - pad), part = x.slice(at, to + pad), cut = secondOrder('high', 130, rate);
  const thin = filtered(filtered(part, cut), cut, true);
  for (let i = Math.max(0, from); i < Math.min(x.length, to); i++) { const g = Math.min(1, (i - from) / edge, (to - i) / edge), w = 0.5 - 0.5 * Math.cos(Math.PI * g); x[i] += (thin[i - at] - part[i - at]) * w; }
}
function turnDown(x, rate, a, b, db) {
  const from = Math.round(a * rate), to = Math.round(b * rate), edge = Math.max(1, Math.min(Math.round(rate * 0.02), (to - from) >> 1)), low = fromDb(-db);
  for (let i = Math.max(0, from); i < Math.min(x.length, to); i++) x[i] *= 1 - (1 - low) * Math.min(1, (i - from) / edge, (to - i) / edge);
}

// 4. 크기 재기와 고르게 하기
export function loudness(list) { // 조용한 틈은 빼고 잰 평균 크기(dB)
  const mean = (l) => 10 * Math.log10(l.reduce((s, v) => s + 10 ** (v / 10), 0) / l.length);
  const heard = [...list].filter((v) => v > -70);
  if (!heard.length) return -140;
  const gate = mean(heard) - 12;
  return mean(heard.filter((v) => v >= gate));
}
// 페이더를 손으로 움직이듯 천천히 따라가는 볼륨선. ref가 있으면 다른 악기가 커질 때 함께 커진다.
export function ride(voice, ref, { range = 6, power = 0.7 } = {}) {
  const usual = loudness(voice), n = voice.length, live = (v) => v > usual - 16;
  const refUsual = ref ? loudness(ref) : 0;
  const smooth = (list, i, reach, ok) => { let sum = 0, w = 0; for (let k = Math.max(0, i - reach); k < Math.min(n, i + reach); k += 2) if (ok(list[k])) { sum += 10 ** (list[k] / 10); w++; } return w ? 10 * Math.log10(sum / w) : null; };
  const out = [];
  let hold = null;
  for (let i = 0; i < n; i += 20) {
    if (live(voice[i])) {
      const now = smooth(voice, i, 45, live);
      const lift = ref ? Math.max(-4, Math.min(4, ((smooth(ref, i, 100, (v) => v > -70) ?? refUsual) - refUsual) * 0.5)) : 0;
      hold = Math.max(-range, Math.min(range, (usual - now) * power + lift));
      out.push({ t: i * FRAME, v: hold });
    } else if (hold !== null && live(voice[Math.min(n - 1, i + 20)])) hold = null;
  }
  return out.map((p, i) => ({ t: p.t, v: Math.round(((out[i - 1]?.v ?? p.v) + 2 * p.v + (out[i + 1]?.v ?? p.v)) * 2.5) / 10 }));
}
