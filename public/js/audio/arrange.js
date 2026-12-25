// 여러 트랙 작업의 클립 계산. 화면과 소리에 상관없는 순수 함수라 테스트에서 그대로 쓴다.
// 클립: { id, src, at, s, len, speed, key, gain, fi, fo, mute }
//   at   곡에 놓인 시각(초)       s    원본(빠르기를 바꾼 뒤)에서 읽기 시작하는 시각(초)     len  길이(초)
//   gain 크기(dB)                fi, fo  앞뒤 페이드(초)
export const SHORT = 0.02; // 가장 짧은 클립(초)
const EPS = 1e-6;
const uid = () => crypto.randomUUID();
export const endOf = (c) => c.at + c.len;
export const makeClip = (src, at, len, more = {}) => ({ id: uid(), src, at, s: 0, len, speed: 1, key: 0, gain: 0, fi: 0, fo: 0, mute: false, ...more });
const inOrder = (clips) => [...clips].sort((a, b) => a.at - b.at);

// 클립의 a~b(곡의 시각)만 남긴다. 잘려 나간 쪽의 페이드는 없앤다.
export function crop(c, a, b) {
  const from = Math.max(a, c.at), to = Math.min(b, endOf(c)), len = to - from;
  return { ...c, at: from, s: c.s + from - c.at, len, fi: from > c.at + EPS ? 0 : Math.min(c.fi, len), fo: to < endOf(c) - EPS ? 0 : Math.min(c.fo, len) };
}
export function splitClip(c, t) {
  if (t < c.at + SHORT || t > endOf(c) - SHORT) return [c];
  return [crop(c, c.at, t), { ...crop(c, t, endOf(c)), id: uid() }];
}
// a~b 구간에 있던 소리를 비운다.
export const clearRange = (clips, a, b) => clips.flatMap((c) => {
  if (endOf(c) <= a + EPS || c.at >= b - EPS) return [c];
  const parts = [];
  if (a - c.at >= SHORT) parts.push(crop(c, c.at, a));
  if (endOf(c) - b >= SHORT) parts.push(parts.length ? { ...crop(c, b, endOf(c)), id: uid() } : crop(c, b, endOf(c)));
  return parts;
});
export const cropRange = (clips, a, b) => clips.filter((c) => c.at < b - EPS && endOf(c) > a + EPS).map((c) => crop(c, a, b)).filter((c) => c.len >= SHORT);
// 새 클립을 놓는다. 그 자리에 있던 소리는 겹친 만큼만 덮어쓴다.
export const lay = (clips, fresh) => inOrder([...fresh.reduce((rest, c) => clearRange(rest, c.at, endOf(c)), clips), ...fresh]);
// a~b를 지우고 뒤를 당긴다.
export const closeGap = (clips, a, b) => clearRange(clips, a, b).map((c) => (c.at >= b - EPS ? { ...c, at: c.at - (b - a) } : c));

// 끝을 끌어 길이를 바꾼다. total은 원본 전체의 길이. 옆 클립에 닿으면 멈춘다.
export function trim(c, side, by, total, near) {
  if (side === 'l') {
    const least = Math.max(-c.s, -c.at, near ? endOf(near) - c.at : -Infinity);
    const d = Math.max(least, Math.min(by, c.len - SHORT));
    return fitFades({ ...c, at: c.at + d, s: c.s + d, len: c.len - d });
  }
  const most = Math.min(total - c.s - c.len, near ? near.at - endOf(c) : Infinity);
  return fitFades({ ...c, len: c.len + Math.min(most, Math.max(by, SHORT - c.len)) });
}
export function fitFades(c) {
  const fi = Math.max(0, Math.min(c.fi, c.len)), fo = Math.max(0, Math.min(c.fo, c.len - fi));
  return { ...c, fi, fo };
}
// 앞뒤로 붙은 두 클립이 원본에서도 이어져 있으면 이음매를 다듬을 필요가 없다.
export const seamless = (a, b) => Boolean(a && b) && a.src === b.src && a.speed === b.speed && a.key === b.key && !a.mute && !b.mute && a.gain === b.gain && !a.fo && !b.fi && Math.abs(endOf(a) - b.at) < 1e-4 && Math.abs(a.s + a.len - b.s) < 1e-4;
export function joinClips(list) {
  const out = [];
  for (const c of inOrder(list)) { const last = out.at(-1); if (seamless(last, c)) out[out.length - 1] = { ...last, len: last.len + c.len, fo: c.fo }; else out.push(c); }
  return out;
}
// 이웃한 두 클립을 겹쳐 부드럽게 잇는다. 원본에 남은 소리만큼 양쪽을 늘여 겹친다.
export function crossfade(a, b, seconds, total) {
  if (b.at - endOf(a) > 0.3) return null;
  const middle = (endOf(a) + b.at) / 2;
  const right = Math.min(middle + seconds / 2, a.at + total(a) - a.s, endOf(b) - SHORT), left = Math.max(middle - seconds / 2, b.at - b.s, a.at + SHORT);
  const x = right - left;
  if (x < 0.004) return null;
  return [{ ...a, len: right - a.at, fo: Math.min(x, right - a.at) }, { ...b, s: b.s + left - b.at, len: endOf(b) - left, at: left, fi: Math.min(x, endOf(b) - left) }];
}
// 시각 x(클립 안, 초)에서의 크기. 페이드는 크기가 고르게 이어지는 곡선(사인)을 쓴다.
export function fadeAt(c, x) {
  let g = 1;
  if (x < c.fi) g *= Math.sin((Math.PI / 2) * Math.max(0, x / c.fi));
  if (x > c.len - c.fo) g *= Math.sin((Math.PI / 2) * Math.max(0, (c.len - x) / c.fo));
  return g;
}
export const lastEnd = (tracks) => tracks.reduce((m, t) => t.clips.reduce((k, c) => Math.max(k, endOf(c)), m), 0);

// 자동 조절선: [{ t, v }]  시각 순서. 점 사이는 곧게 잇는다.
export function lineAt(points, t) {
  if (t <= points[0].t) return points[0].v;
  const i = points.findIndex((p) => p.t > t);
  if (i < 0) return points.at(-1).v;
  const a = points[i - 1], b = points[i];
  return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
}
export const lineRange = (points, a, b) => (points.length ? [{ t: a, v: lineAt(points, a) }, ...points.filter((p) => p.t > a && p.t < b), { t: b, v: lineAt(points, b) }] : []);
// 모양이 거의 같으면 점을 줄인다. 손으로 고치기 쉬워진다.
export function thin(points, gap) {
  if (points.length < 3) return points;
  const a = points[0], b = points.at(-1);
  let far = 0, at = 0;
  points.forEach((p, i) => { const d = Math.abs(p.v - (a.v + ((b.v - a.v) * (p.t - a.t)) / (b.t - a.t || 1))); if (d > far) { far = d; at = i; } });
  return far <= gap ? [a, b] : [...thin(points.slice(0, at + 1), gap).slice(0, -1), ...thin(points.slice(at), gap)];
}
