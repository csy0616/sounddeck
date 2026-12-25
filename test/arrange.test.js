import test from 'node:test';
import assert from 'node:assert/strict';
import { clearRange, closeGap, crossfade, endOf, fadeAt, joinClips, lay, lineAt, lineRange, makeClip, splitClip, thin, trim } from '../public/js/audio/arrange.js';

const clip = (at, len, more) => makeClip('a', at, len, { s: at, ...more });
const shape = (list) => list.map((c) => [c.at, c.len, c.s].map((v) => Math.round(v * 1000) / 1000));

test('나눈 클립은 원본에서 이어지고 다시 합치면 하나가 된다', () => {
  const parts = splitClip(clip(2, 6, { fi: 1, fo: 2 }), 5);
  assert.deepEqual(shape(parts), [[2, 3, 2], [5, 3, 5]]);
  assert.deepEqual([parts[0].fi, parts[0].fo, parts[1].fi, parts[1].fo], [1, 0, 0, 2]);
  assert.deepEqual(shape(joinClips(parts)), [[2, 6, 2]]);
  assert.equal(splitClip(clip(2, 6), 9).length, 1);
});
test('클립을 놓으면 그 자리에 있던 소리만 덮어쓴다', () => {
  const fresh = makeClip('b', 4, 2);
  assert.deepEqual(shape(lay([clip(0, 10)], [fresh])), [[0, 4, 0], [4, 2, 0], [6, 4, 6]]);
  assert.deepEqual(shape(clearRange([clip(0, 3), clip(5, 3)], 2, 6)), [[0, 2, 0], [6, 2, 6]]);
  assert.deepEqual(shape(closeGap([clip(0, 3), clip(5, 3)], 2, 6)), [[0, 2, 0], [2, 2, 6]]);
});
test('끝을 끌어도 원본의 길이와 옆 클립을 넘지 않는다', () => {
  const c = makeClip('a', 5, 4, { s: 1 });
  assert.deepEqual(shape([trim(c, 'l', -3, 10)]), [[4, 5, 0]]);
  assert.deepEqual(shape([trim(c, 'r', 9, 10)]), [[5, 9, 1]]);
  assert.deepEqual(shape([trim(c, 'r', 9, 10, clip(10, 1))]), [[5, 5, 1]]);
  assert.ok(trim(c, 'r', -50, 10).len > 0);
});
test('크로스페이드는 양쪽을 겹치고 에너지를 고르게 잇는다', () => {
  const [a, b] = crossfade(makeClip('a', 0, 4), makeClip('b', 4, 4, { s: 1 }), 0.4, () => 10);
  assert.ok(Math.abs(endOf(a) - b.at - 0.4) < 1e-9 && Math.abs(endOf(b) - 8) < 1e-9 && Math.abs(b.s - 0.8) < 1e-9);
  for (const t of [3.85, 4, 4.1]) assert.ok(Math.abs(fadeAt(a, t) ** 2 + fadeAt(b, t - b.at) ** 2 - 1) < 1e-9);
  assert.equal(crossfade(makeClip('a', 0, 4), makeClip('b', 5, 4), 0.4, () => 10), null);
});
test('자동 조절선은 점 사이를 잇고, 필요 없는 점은 줄인다', () => {
  const line = [{ t: 0, v: 0 }, { t: 2, v: 4 }, { t: 4, v: 0 }];
  assert.deepEqual([lineAt(line, -1), lineAt(line, 1), lineAt(line, 3), lineAt(line, 9)], [0, 2, 2, 0]);
  assert.deepEqual(lineRange(line, 1, 3), [{ t: 1, v: 2 }, { t: 2, v: 4 }, { t: 3, v: 2 }]);
  assert.deepEqual(thin([{ t: 0, v: 0 }, { t: 1, v: 2 }, { t: 2, v: 4 }, { t: 3, v: 2.1 }, { t: 4, v: 0 }], 0.2), line);
});
