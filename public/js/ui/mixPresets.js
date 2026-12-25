// 트랙 소리의 출발점. 문턱값은 넣지 않고, 고를 때 그 트랙의 크기를 재서 맞춘다.
import { stripDefaults } from '../audio/strip.js';

const eq = (...g) => g.map(([f, gain, q]) => ({ f, g: gain, q }));
const LIST = [
  ['원본 그대로', {}],
  ['보컬: 낮은 목소리', { lowcut: { on: true, f: 80, slope: 12 }, deess: { on: true, f: 5500, db: 5 }, eq: eq([150, -1.5, 0.7], [220, 0, 1.2], [350, -2, 1.2], [3000, 2, 0.9], [8000, 2, 0.7]), limit: { on: true }, comp: { on: true, ratio: 2, attack: 25, gain: 3 }, verb: 0.14, echo: 0.06 }],
  ['보컬: 높은 목소리', { lowcut: { on: true, f: 110, slope: 12 }, deess: { on: true, f: 7000, db: 6 }, eq: eq([210, -1.5, 0.7], [320, 0, 1.2], [500, -2, 1.2], [4000, 1.5, 0.9], [9500, 2, 0.7]), limit: { on: true }, comp: { on: true, ratio: 2, attack: 25, gain: 3 }, verb: 0.16, echo: 0.06 }],
  ['보컬: 가깝고 또렷하게', { lowcut: { on: true, f: 100, slope: 18 }, deess: { on: true, f: 6500, db: 7 }, eq: eq([160, -2, 0.7], [260, 0, 1.2], [380, -2.5, 1.2], [3500, 3, 0.8], [9000, 3, 0.7]), limit: { on: true }, comp: { on: true, ratio: 3, attack: 20, release: 110, gain: 4 }, dyn: { on: true, f: 3000, db: 4 }, verb: 0.05, echo: 0.04 }],
  ['보컬: 먹먹함 덜기', { lowcut: { on: true, f: 90, slope: 12 }, eq: eq([130, -5, 0.7], [220, 1.5, 1.4], [350, -3, 1], [3200, 1.5, 0.9], [8000, 1.5, 0.7]) }],
  ['코러스 (뒤에 깔리는 목소리)', { lowcut: { on: true, f: 160, slope: 18 }, deess: { on: true, db: 8 }, eq: eq([200, -3, 0.7], [300, 0, 1.2], [450, -2, 1], [3000, -2, 0.8], [9000, 2, 0.7]), comp: { on: true, ratio: 4, attack: 8, gain: 4 }, wide: { on: true, amount: 60 }, verb: 0.3 }],
  ['말소리, 내레이션', { lowcut: { on: true, f: 80, slope: 24 }, gate: { on: true, ratio: 3 }, deess: { on: true, f: 6000, db: 6 }, eq: eq([130, 1, 0.7], [220, 0, 1.2], [350, -2, 1.2], [3500, 2, 0.9], [9000, 1, 0.7]), limit: { on: true }, comp: { on: true, ratio: 3, attack: 10, release: 120, gain: 4 } }],
  ['드럼: 힘 있게', { eq: eq([70, 2.5, 0.7], [220, 0, 1.2], [400, -3, 1], [4000, 2, 0.9], [9000, 2, 0.7]), comp: { on: true, ratio: 4, attack: 30, release: 90, gain: 3, mix: 60 } }],
  ['베이스: 단단하게', { lowcut: { on: true, f: 35, slope: 24 }, eq: eq([80, 1.5, 0.7], [220, -1.5, 1.2], [350, -1.5, 1.2], [900, 1.5, 0.9], [8000, 0, 0.7]), comp: { on: true, ratio: 4, attack: 20, release: 140, gain: 4 } }],
  ['기타, 건반: 보컬 자리 비우기', { lowcut: { on: true, f: 100, slope: 12 }, eq: eq([150, -1.5, 0.7], [220, 0, 1.2], [350, -1.5, 1.2], [3000, -2.5, 0.8], [9000, 1, 0.7]), verb: 0.1 }],
];
export const PRESETS = LIST.map(([name, set]) => ({ name, set }));
export function withPreset(set) {
  const fx = stripDefaults();
  for (const [key, v] of Object.entries(structuredClone(set))) { if (key === 'eq' && Array.isArray(v)) fx.eq.bands = v; else fx[key] = typeof v === 'object' ? { ...fx[key], ...v } : v; }
  return fx;
}
