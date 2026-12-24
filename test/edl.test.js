import test from 'node:test';
import assert from 'node:assert/strict';
import * as edl from '../public/js/audio/edl.js';

const source = { main: [Float32Array.from({ length: 10000 }, (_, i) => i + 1)] };
const play = (segs) => edl.render(segs, source, 1)[0];
const all = edl.whole(10000);

test('자르기는 고른 구간만 남긴다', () => {
  const out = play(edl.slice(all, 1000, 3000));
  assert.equal(out.length, 2000);
  assert.equal(out[0], 1001);
  assert.equal(out[1999], 3000);
});
test('삭제한 뒤 이어진 부분의 길이와 내용이 맞다', () => {
  const segs = edl.remove(all, 2000, 5000);
  assert.equal(edl.length(segs), 7000);
  assert.equal(play(segs)[2500], 5501);
});
test('나누기만 한 곳에는 소리 변화가 없다', () => {
  const segs = [...edl.slice(all, 0, 4000), ...edl.slice(all, 4000, 10000)];
  assert.deepEqual(play(segs), source.main[0]);
});
test('두 번 뒤집으면 원래 소리가 된다', () => {
  const twice = edl.reverse(edl.reverse(all, 2000, 6000), 2000, 6000);
  assert.equal(play(edl.reverse(all, 0, 10000))[0], 10000);
  assert.deepEqual(play(twice), source.main[0]);
});
test('페이드는 0에서 시작하고 겹쳐도 곱해진다', () => {
  const flat = { main: [new Float32Array(10000).fill(1)] };
  const once = edl.gain(all, 0, 10000, 0, 1);
  const twice = edl.render(edl.gain(once, 0, 10000, 0, 1), flat, 1)[0];
  assert.equal(edl.render(once, flat, 1)[0][0], 0);
  assert.ok(Math.abs(twice[5000] - 0.25) < 0.01);
});
test('붙여넣기와 무음', () => {
  const segs = edl.insert(all, 5000, edl.silence(1000));
  assert.equal(edl.length(segs), 11000);
  assert.equal(play(segs)[5500], 0);
});
