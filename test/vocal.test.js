import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse } from '../public/js/audio/pitch.js';
import { denoise, findPhrases, levels, loudness, noisePrint, repair, ride, study, survey } from '../public/js/audio/vocal.js';

const RATE = 44100, LENGTH = 9 * RATE;
let seed = 11;
const noise = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2147483648 - 1; };
// 노래 두 마디(1~3초, 5~8초)에 잡음, 숨소리, 치찰음, 파열음, 입소리를 정해진 자리에 섞는다.
const clean = new Float32Array(LENGTH);
let phase = 0;
for (const [from, to, midi, size] of [[1, 3, 57, 0.2], [5, 8, 60, 0.08]]) for (let i = from * RATE; i < to * RATE; i++) {
  phase += (440 * 2 ** ((midi - 69) / 12)) / RATE;
  let v = 0;
  for (let h = 1; h <= 12; h++) v += Math.sin(2 * Math.PI * h * phase) / h;
  clean[i] = v * size * Math.min(1, (i / RATE - from) / 0.03, (to - i / RATE) / 0.05);
}
const hiss = Float32Array.from(clean, () => noise() * 0.004);
const song = clean.map((v, i) => v + hiss[i]);
let soft = 0;
const add = (from, to, fn) => { for (let i = Math.round(from * RATE); i < to * RATE; i++) song[i] += fn(i, Math.min(1, (i / RATE - from) / 0.05, (to - i / RATE) / 0.05)); };
add(4.45, 4.9, (i, g) => { soft += 0.25 * (noise() - soft); return soft * 0.06 * g; }); // 숨소리
let last = 0;
add(3.0, 3.15, (i, g) => { const n = noise(), v = n - last; last = n; return v * 0.07 * g; }); // ㅅ
add(5.0, 5.09, (i, g) => Math.sin((2 * Math.PI * 38 * i) / RATE) * 0.5 * g); // ㅍ
song[Math.round(3.9 * RATE)] += 0.12; song[Math.round(3.9 * RATE) + 1] -= 0.1; // 입소리

const { pitch } = analyse(song, RATE);
const found = survey(song, RATE, pitch);
const hits = (list, a, b) => list.length === 1 && list[0][0] < b && list[0][1] > a;
const power = (x, a, b) => 10 * Math.log10(x.subarray(a * RATE, b * RATE).reduce((s, v) => s + v * v, 0) / ((b - a) * RATE));

test('숨소리, 파열음, 입소리를 제자리에서 찾고 치찰음은 숨소리로 보지 않는다', () => {
  assert.ok(hits(found.breaths, 4.5, 4.85), JSON.stringify(found.breaths));
  assert.ok(hits(found.pops, 5, 5.09), JSON.stringify(found.pops));
  assert.ok(hits(found.clicks, 3.899, 3.901), JSON.stringify(found.clicks));
});
test('노래가 쉬는 곳에서 프레이즈를 나누고 숨소리는 다음 프레이즈에 붙인다', () => {
  assert.equal(found.phrases.length, 2, JSON.stringify(found.phrases));
  assert.ok(found.phrases[1][0] < 4.5 && found.phrases[1][1] < 8.3);
});
test('잡음만 줄이고 목소리는 남긴다', () => {
  const noisy = clean.map((v, i) => v + hiss[i]);
  const [out] = denoise([noisy], RATE, noisePrint([noisy], RATE, 0.1, 0.6), 10);
  const cut = power(noisy, 0.2, 0.8) - power(out, 0.2, 0.8);
  assert.ok(cut > 9 && cut < 11, `${cut}dB`);
  const error = Float32Array.from(out, (v, i) => v - clean[i]);
  const less = power(hiss, 1.2, 2.8) - power(error, 1.2, 2.8);
  assert.ok(less > 3, `노래하는 동안의 잡음도 줄어야 한다: ${less}dB`);
  assert.ok(Math.abs(power(out, 1.2, 2.8) - power(clean, 1.2, 2.8)) < 0.1);
});
test('고치기는 표시한 곳만 바꾸고 나머지 샘플은 그대로 둔다', () => {
  const [out] = repair([song], RATE, { breaths: found.breaths, breath: 6, pops: found.pops, clicks: found.clicks });
  assert.ok(Math.abs(power(song, 4.55, 4.8) - power(out, 4.55, 4.8) - 6) < 0.3);
  assert.ok(power(song, 5.01, 5.08) - power(out, 5.01, 5.08) > 8);
  assert.ok(Math.abs(out[Math.round(3.9 * RATE)]) < 0.02);
  for (const [a, b] of [[1, 2.9], [5.3, 8]]) assert.deepEqual(out.slice(a * RATE, b * RATE), song.slice(a * RATE, b * RATE));
});
test('볼륨선은 작은 프레이즈를 올리고 큰 프레이즈를 내린다', () => {
  const all = levels(song, RATE), line = ride(all, null, { range: 6, power: 1 });
  const at = (t) => line.find((p) => p.t >= t).v;
  assert.ok(at(6) - at(2) > 4, JSON.stringify([at(2), at(6)]));
  assert.ok(line.every((p) => Math.abs(p.v) <= 6));
  assert.ok(Math.abs(loudness(levels(clean.subarray(1.1 * RATE, 2.9 * RATE), RATE)) - power(clean, 1.1, 2.9)) < 0.3);
  assert.equal(findPhrases(study(song, RATE, pitch)).length, 2);
});
