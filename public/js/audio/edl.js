// 비파괴 편집 목록. 원본은 건드리지 않고 "어느 소스의 어디부터 어디까지, 어떤 크기로"만 기록한다.
// 조각: { src, s, e, g0, g1, rev }  s, e는 샘플 번호, g0에서 g1로 크기가 변한다. src가 null이면 무음이다.
export const whole = (length, src = 'main') => [{ src, s: 0, e: length, g0: 1, g1: 1, rev: false }];
const size = (seg) => seg.e - seg.s;
export const length = (segs) => segs.reduce((n, seg) => n + size(seg), 0);

function split(seg, at) {
  const mid = seg.g0 + ((seg.g1 - seg.g0) * at) / size(seg);
  return seg.rev
    ? [{ ...seg, s: seg.e - at, g1: mid }, { ...seg, e: seg.e - at, g0: mid }]
    : [{ ...seg, e: seg.s + at, g1: mid }, { ...seg, s: seg.s + at, g0: mid }];
}

function cutAt(segs, at) {
  const out = [];
  let pos = 0;
  for (const seg of segs) {
    if (at > pos && at < pos + size(seg)) out.push(...split(seg, at - pos));
    else out.push(seg);
    pos += size(seg);
  }
  return out;
}

export function slice(segs, a, b) {
  const out = [];
  let pos = 0;
  for (const seg of cutAt(cutAt(segs, a), b)) {
    if (pos >= a && pos + size(seg) <= b && size(seg) > 0) out.push(seg);
    pos += size(seg);
  }
  return out;
}

export const remove = (segs, a, b) => [...slice(segs, 0, a), ...slice(segs, b, length(segs))];
export const insert = (segs, at, clip) => [...slice(segs, 0, at), ...clip, ...slice(segs, at, length(segs))];
export const replace = (segs, a, b, clip) => [...slice(segs, 0, a), ...clip, ...slice(segs, b, length(segs))];
export const silence = (n) => [{ src: null, s: 0, e: n, g0: 1, g1: 1, rev: false }];
export const reverse = (segs, a, b) =>
  replace(segs, a, b, slice(segs, a, b).reverse().map((seg) => ({ ...seg, rev: !seg.rev, g0: seg.g1, g1: seg.g0 })));

// 구간의 크기를 from배에서 to배로 바꾼다. 이미 기울기가 있는 조각은 잘게 나눠 곱해야 모양이 맞는다.
export function gain(segs, a, b, from, to) {
  let clip = slice(segs, a, b);
  if (from !== to) {
    clip = clip.flatMap((seg) => {
      if (seg.g0 === seg.g1 || size(seg) < 64) return [seg];
      const parts = [];
      let rest = seg;
      for (let i = 16; i > 1; i--) {
        const [head, tail] = split(rest, Math.floor(size(rest) / i));
        parts.push(head);
        rest = tail;
      }
      return [...parts, rest];
    });
  }
  let pos = 0;
  const at = (n) => from + ((to - from) * n) / (b - a);
  return replace(segs, a, b, clip.map((seg) => {
    const next = { ...seg, g0: seg.g0 * at(pos), g1: seg.g1 * at(pos + size(seg)) };
    pos += size(seg);
    return next;
  }));
}

export const isWhole = (segs, len) => segs.length === 1 && segs[0].src === 'main' && !segs[0].rev && segs[0].s === 0 && segs[0].e === len && segs[0].g0 === 1 && segs[0].g1 === 1;

const joined = (a, b) => a && b && a.src === b.src && a.rev === b.rev && (a.rev ? a.s === b.e : a.e === b.s) && Math.abs(a.g1 - b.g0) < 1e-6;

// sources: { [src]: [Float32Array, ...] }  결과도 채널별 Float32Array.
export function render(segs, sources, channels) {
  const out = Array.from({ length: channels }, () => new Float32Array(length(segs)));
  const DECLICK = 96;
  let pos = 0;
  segs.forEach((seg, i) => {
    const n = size(seg);
    const source = seg.src && sources[seg.src];
    if (source) {
      const fadeIn = !joined(segs[i - 1], seg) && i > 0;
      const fadeOut = !joined(seg, segs[i + 1]) && i < segs.length - 1;
      const edge = Math.min(DECLICK, n >> 1);
      out.forEach((dst, c) => {
        const from = source[c % source.length];
        const step = (seg.g1 - seg.g0) / n;
        for (let k = 0; k < n; k++) {
          let v = (from[seg.rev ? seg.e - 1 - k : seg.s + k] || 0) * (seg.g0 + step * k);
          if (fadeIn && k < edge) v *= k / edge;
          if (fadeOut && n - k <= edge) v *= (n - k - 1) / edge;
          dst[pos + k] = v;
        }
      });
    }
    pos += n;
  });
  return out;
}
