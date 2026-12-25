import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, bend, cycles, findKey, findNotes, measure, nearest, retune } from '../public/js/audio/pitch.js';

const RATE = 44100;
// 성대 울림과 비슷한 파형으로 [음높이, 길이, 떨림 폭]을 차례로 부른다.
function sing(list) {
  const out = [];
  let phase = 0;
  for (const [midi, seconds, vibrato = 0] of list) {
    for (let k = 0; k < seconds * RATE; k++) {
      const t = k / RATE;
      phase += (440 * 2 ** ((midi + vibrato * Math.sin(2 * Math.PI * 5.5 * t) - 69) / 12)) / RATE;
      let v = 0;
      for (let h = 1; h <= 12; h++) v += Math.sin(2 * Math.PI * h * phase) / h;
      out.push(v * 0.2 * Math.max(0, Math.min(1, t / 0.02, (seconds - 0.04 - t) / 0.03)));
    }
  }
  return Float32Array.from(out);
}
const song = sing([[57.3, 0.6], [59, 0.5, 0.4], [60.6, 0.7, 0.35], [62.2, 0.4], [63.75, 0.6], [52.4, 0.6]]);
const heard = analyse(song, RATE);
const notes = findNotes(heard);
const near = (a, b, gap = 0.06) => assert.ok(Math.abs(a - b) <= gap, `${a}와 ${b}가 ${gap}보다 멀다`);

test('부른 음을 음표로 나누고 떨림은 한 음으로 묶는다', () => {
  assert.equal(notes.length, 6);
  [57.3, 59, 60.6, 62.2, 63.75, 52.4].forEach((want, i) => near(notes[i].p, want));
});

test('고친 음표가 목표 음에 맞는다', () => {
  const fixed = notes.map((n) => ({ ...n, d: nearest('all', n.p) - n.p }));
  const after = analyse(retune([song], RATE, heard.pitch, { notes: fixed })[0], RATE);
  fixed.forEach((n) => near(measure(after.pitch, n.s, n.e), nearest('all', n.p)));
});

test('고치지 않은 곳은 원본 샘플 그대로다', () => {
  assert.deepEqual(retune([song], RATE, heard.pitch, { notes })[0], song);
  const out = retune([song], RATE, heard.pitch, { notes: notes.map((n, i) => (i ? n : { ...n, d: 2 })) })[0];
  const from = Math.round(0.65 * RATE);
  assert.deepEqual(out.subarray(from), song.subarray(from));
});

test('조에 맞는 가장 가까운 음을 고른다', () => {
  assert.equal(nearest('0-major', 61.1), 62);
  assert.equal(nearest('all', 61.1), 61);
  const scale = [60, 62, 64, 65, 67, 69, 71, 72, 67, 64, 60].map((p, i) => ({ p, s: i, e: i + (p % 12 === 0 ? 2 : 1) }));
  assert.equal(findKey(scale), '0-major');
});

test('음표를 늘리면 음은 그대로고 길이만 바뀐다', () => {
  const [n] = notes, next = notes[1];
  const list = [{ ...n, b: 1.2, c: 1 }, { ...next, a: 1.2, b: 1.5, c: 1 }, ...notes.slice(3)];
  const out = retune([song], RATE, heard.pitch, { notes: list, mute: [[0, 1.8]] })[0];
  const got = findNotes(analyse(out, RATE));
  near(got[0].p, n.p);
  near(got[0].b, 1.2, 0.05);
  near(got[1].p, next.p, 0.1);
  near(got[2].p, notes[3].p);
  assert.deepEqual(out.subarray(1.85 * RATE), song.subarray(1.85 * RATE));
});

test('떼어 낸 자리는 비고, 붙인 음표는 곡의 끝을 넘어도 들린다', () => {
  const copy = { ...notes[0], a: 3.5, b: 3.5 + notes[0].e - notes[0].s, d: 2, c: 1 };
  const out = retune([song], RATE, heard.pitch, { notes: [...notes.slice(1), copy], mute: [[0, 0.59]], len: 4.1 })[0];
  assert.equal(out.length, Math.round(4.1 * RATE));
  assert.ok(out.subarray(0, 0.58 * RATE).every((v) => Math.abs(v) < 0.02));
  const got = findNotes(analyse(out, RATE));
  near(got.at(-1).p, notes[0].p + 2);
  near(got.at(-1).a, 3.5, 0.03);
});

test('바이브레이션은 곧게 시작하고, 음표를 늘여도 빠르기가 그대로다', () => {
  const tone = sing([[60, 1.2]]);
  const first = analyse(tone, RATE), [n] = findNotes(first);
  const tune = { notes: [{ ...n, b: n.a + 2.2, c: 1, w: 0.5, r: 5.5, o: 0.4 }], mute: [[0, 1.2]], len: 2.4 };
  const { pitch } = analyse(retune([tone], RATE, first.pitch, tune)[0], RATE);
  assert.ok(pitch.subarray(10, 38).every((p) => Math.abs(p - 60) < 0.06));
  const wave = pitch.subarray(100, 200);
  assert.ok(Math.max(...wave) - 60 > 0.38 && 60 - Math.min(...wave) > 0.38);
  let turns = 0;
  for (let i = 1; i < wave.length; i++) if (wave[i - 1] < 60 && wave[i] >= 60) turns++;
  assert.ok(turns >= 5 && turns <= 6, `1초에 ${turns}번`);
  near(measure(pitch, n.a, 2.1), 60, 0.1);
});
test('떨림을 고치는 기능은 슬라이드를 남기고, 떨림마다 나눌 수 있다', () => {
  const pitch = Float32Array.from({ length: 200 }, (_, i) => (i < 20 ? 58 + i * 0.1 : 60 + (i < 110 ? 0.9 : 0.3) * Math.sin((2 * Math.PI * (i - 20)) / 18) + (i - 100) * 0.004));
  const n = { s: 0, e: 2, a: 0, b: 2, p: 60, d: 0, v: 0, f: 0, q: 0 };
  const size = (curve, a, b) => { const part = curve.slice(a, b); return Math.max(...part) - Math.min(...part); };
  const sung = (more) => pitch.map((v, i) => v + bend(pitch, { ...n, ...more })[i]);
  assert.deepEqual(Array.from(sung({ v: 1 }).slice(0, 14)), Array.from(pitch.slice(0, 14)));
  assert.ok(size(sung({ v: 1 }), 30, 190) < 0.01);
  const before = size(pitch, 40, 90) / size(pitch, 130, 180), after = size(sung({ q: 1 }), 40, 90) / size(sung({ q: 1 }), 130, 180);
  assert.ok(before > 2.5 && after < 1.6, `${before}에서 ${after}로`);
  const cuts = cycles(pitch, n);
  assert.ok(cuts.length >= 7 && cuts.length <= 10, String(cuts));
});
