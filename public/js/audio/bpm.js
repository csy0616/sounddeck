// 곡의 BPM과 첫 박 위치를 짐작한다. 절반이나 두 배로 잡힐 수 있어 화면에서 고칠 수 있게 한다.
export function detectBpm(data, rate) {
  const hop = Math.round(rate / 200);
  const fps = rate / hop;
  const from = Math.max(0, Math.floor(data.length / 2 - rate * 45));
  const count = Math.min(Math.floor((data.length - from) / hop), Math.floor(90 * fps));
  if (count < fps * 4) return null;
  const env = new Float32Array(count);
  let low = 0, prevLow = 0, prevHigh = 0;
  for (let i = 0; i < count; i++) {
    let a = 0, b = 0;
    for (let k = 0; k < hop; k++) {
      const v = data[from + i * hop + k];
      low += 0.02 * (v - low);
      a += low * low;
      b += (v - low) ** 2;
    }
    a = Math.log1p(1000 * a / hop); b = Math.log1p(1000 * b / hop);
    env[i] = Math.max(0, a - prevLow) * 1.5 + Math.max(0, b - prevHigh);
    prevLow = a; prevHigh = b;
  }
  const mean = env.reduce((s, v) => s + v, 0) / count;
  for (let i = 0; i < count; i++) env[i] -= mean;
  const corr = (lag) => { let s = 0; for (let i = lag; i < count; i++) s += env[i] * env[i - lag]; return s / (count - lag); };
  const min = Math.floor((60 / 200) * fps), max = Math.ceil((60 / 55) * fps);
  const table = new Map();
  const at = (lag) => { if (!table.has(lag)) table.set(lag, corr(lag)); return table.get(lag); };
  const near = (lag) => Math.max(at(Math.floor(lag)), at(Math.ceil(lag)));
  let best = null;
  for (let lag = min; lag <= max; lag++) {
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 110) / 0.75) ** 2);
    const score = (at(lag) + 0.5 * near(lag * 2) + 0.33 * near(lag * 4)) * prior;
    if (!best || score > best.score) best = { score, lag };
  }
  if (!best || best.score <= 0) return null;
  // 여덟 박 뒤의 봉우리를 찾아 소수점까지 정확하게 맞춘다.
  let fine = { v: -Infinity, lag: best.lag * 8 };
  if (count > best.lag * 12) for (let l = best.lag * 8 - 8; l <= best.lag * 8 + 8; l++) { const v = corr(l); if (v > fine.v) fine = { v, lag: l }; }
  const period = fine.lag / 8;
  let phase = { v: -Infinity, p: 0 };
  for (let p = 0; p < period; p++) { let s = 0; for (let i = p; i < count; i += period) s += env[Math.round(i)] || 0; if (s > phase.v) phase = { v: s, p }; }
  const beat = period / fps;
  return { bpm: Math.round(((60 * fps) / period) * 10) / 10, offset: ((from / rate) + phase.p / fps) % beat };
}
