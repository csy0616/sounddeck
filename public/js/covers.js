// 커버가 없는 곡에 쓰는 그림 커버. 앨범 이름이 같으면 늘 같은 그림이 나온다.
import { coverUrl, albumKey } from './store.js';

const cache = new Map();
const palettes = [
  ['#f2b63c', '#d94f30', '#143a52', '#f8ecd2'], ['#0f6e6e', '#f3e2c0', '#e8623a', '#0a2b33'],
  ['#e9a6b3', '#7a2036', '#f7e9dd', '#2b1420'], ['#2c4fa3', '#f5d04c', '#e9eef7', '#101c3d'],
  ['#d8d2c2', '#24453a', '#c9452f', '#121a17'], ['#f07f4f', '#fbe3b9', '#5b2b52', '#251327'],
];
const hash = (s) => [...s].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0, 2166136261);

const scenes = [
  // 해와 바다
  (g, c, r) => { g.fillStyle = c[0]; g.fillRect(0, 0, 400, 400); g.fillStyle = c[1]; g.beginPath(); g.arc(200, 215, 110, 0, 7); g.fill(); g.fillStyle = c[2]; g.fillRect(0, 230, 400, 170); g.fillStyle = c[1]; for (let i = 0; i < 7; i++) { const w = 190 - i * 19 + r() * 30; g.fillRect(200 - w / 2, 244 + i * 21, w, 7); } },
  // 겹친 언덕
  (g, c, r) => { g.fillStyle = c[1]; g.fillRect(0, 0, 400, 400); g.fillStyle = c[2]; g.beginPath(); g.arc(285, 110, 46, 0, 7); g.fill(); [c[0], c[2], c[3]].forEach((col, i) => { g.fillStyle = col; g.beginPath(); g.moveTo(0, 400); const y = 190 + i * 65; g.lineTo(0, y + r() * 30); g.bezierCurveTo(110, y - 95 * r() - 20, 220, y + 85, 400, y - 40 * r()); g.lineTo(400, 400); g.fill(); }); },
  // 밤의 창문
  (g, c, r) => { g.fillStyle = c[3]; g.fillRect(0, 0, 400, 400); for (let x = 0; x < 5; x++) { const h = 150 + r() * 200; g.fillStyle = x % 2 ? c[0] : c[1]; g.fillRect(x * 80, 400 - h, 80, h); g.fillStyle = c[3]; for (let y = 400 - h + 18; y < 385; y += 34) for (let k = 0; k < 2; k++) if (r() > 0.3) g.fillRect(x * 80 + 14 + k * 30, y, 20, 20); } g.fillStyle = c[2]; g.beginPath(); g.arc(70, 66, 30, 0, 7); g.fill(); },
  // 큰 동그라미
  (g, c, r) => { g.fillStyle = c[2]; g.fillRect(0, 0, 400, 400); const x = 120 + r() * 160; for (let i = 0; i < 6; i++) { g.fillStyle = c[i % 2 ? 2 : 0]; g.beginPath(); g.arc(x, 250, 230 - i * 38, 0, 7); g.fill(); } g.fillStyle = c[1]; g.beginPath(); g.arc(x, 250, 26, 0, 7); g.fill(); },
  // 꽃
  (g, c, r) => { g.fillStyle = c[0]; g.fillRect(0, 0, 400, 400); g.strokeStyle = c[3]; g.lineWidth = 9; g.beginPath(); g.moveTo(200, 190); g.quadraticCurveTo(215 + r() * 40, 300, 190, 400); g.stroke(); g.fillStyle = c[1]; const n = 7 + Math.floor(r() * 4); for (let i = 0; i < n; i++) { g.save(); g.translate(200, 175); g.rotate((i / n) * Math.PI * 2); g.beginPath(); g.ellipse(0, -84, 33, 62, 0, 0, 7); g.fill(); g.restore(); } g.fillStyle = c[2]; g.beginPath(); g.arc(200, 175, 42, 0, 7); g.fill(); },
];

export function drawnCover(key, scene, palette) {
  if (cache.has(key)) return cache.get(key);
  const h = hash(key);
  let seed = h || 1;
  const random = () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822519) + 1013904223 >>> 0) / 4294967296);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 400;
  const g = canvas.getContext('2d');
  scenes[scene ?? h % scenes.length](g, palettes[palette ?? (h >>> 8) % palettes.length], random);
  const url = canvas.toDataURL('image/jpeg', 0.9);
  cache.set(key, url);
  return url;
}

export const trackCover = (t) => coverUrl(t.coverId) || drawnCover(albumKey(t).replace(/^single\0.*/, `곡${t.title}`), t.demo?.scene, t.demo?.palette);

// 사용자가 고른 이미지를 정사각형 JPEG로 줄인다.
export async function resizeCover(file, size = 1000) {
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try { await img.decode(); } catch { throw new Error('이 이미지는 열 수 없어요. JPG나 PNG로 바꿔서 넣어 주세요.'); }
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(size, side);
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.width);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, canvas.width, canvas.width);
  URL.revokeObjectURL(img.src);
  return new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
}
