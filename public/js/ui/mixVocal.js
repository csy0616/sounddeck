// 보컬 정리와 볼륨선. 믹싱 전에 하는 준비를 순서대로 버튼 하나씩으로 옮겼다. 원본 파일은 바꾸지 않아서 언제든 풀 수 있다.
import { clamp, toast, uid } from '../common.js';
import { listenTo, soundOf, trackLevels, trackSound } from '../audio/mixer.js';
import { lookInto } from '../audio/clean.js';
import { crop, thin } from '../audio/arrange.js';
import { FRAME, bandLevels, loudness, percentile, ride } from '../audio/vocal.js';
import { S, commit, pickedClips, remake, song, trackOf } from './mixState.js';

const raws = new Map(); // 원본 id -> 정리하기 전 소리를 살핀 결과
const seen = new WeakMap(); // 지금 들리는 소리를 살핀 결과
// 고른 클립이 있으면 그 클립들, 없으면 고른 트랙 전체가 대상이다.
export const targets = () => { const list = pickedClips(); return list.length ? list : trackOf()?.clips || []; };
const sourcesOf = (clips) => [...new Set(clips.map((c) => c.src))].map((id) => song().sources[id]);
async function rawOf(src) { if (!raws.has(src.id)) raws.set(src.id, await listenTo(src)); return raws.get(src.id); }
async function lookOf(c) { const { buffer } = soundOf(c); if (!seen.has(buffer)) seen.set(buffer, await lookInto(buffer)); return seen.get(buffer); }
const none = () => { toast('정리할 클립이나 트랙을 먼저 골라 주세요.'); return false; };
const setCare = (src, patch) => { const next = { ...src.care, ...patch }; for (const k of Object.keys(next)) if (next[k] === null) delete next[k]; if (Object.keys(next).length) src.care = next; else delete src.care; };

export async function noise(db, range = null) {
  const clips = targets();
  if (!clips.length) return none();
  let print = null;
  if (range) {
    const c = clips.find((k) => range[0] >= k.at - 0.01 && range[1] <= k.at + k.len + 0.01);
    if (!c || c.speed !== 1 || c.key || song().sources[c.src].studio) return toast('목소리 없이 잡음만 들리는 곳을 고른 클립 안에서 골라 주세요. 빠르기나 음정을 고친 소리에서는 자동으로 찾기를 써 주세요.');
    if (range[1] - range[0] < 0.1) return toast('0.1초보다 길게 골라 주세요.');
    print = { src: c.src, a: c.s + range[0] - c.at, b: c.s + range[1] - c.at };
  }
  let done = 0, clean = 0;
  const ok = await remake('잡음을 줄이는 중', async () => {
    for (const src of sourcesOf(clips)) {
      if (!db) { setCare(src, { noise: null }); continue; }
      const old = src.care?.noise, spot = print?.src === src.id ? [print.a, print.b] : !range && old ? [old.a, old.b] : (await rawOf(src)).quiet;
      if (!spot || (await rawOf(src)).floor < -85) { clean++; continue; }
      setCare(src, { noise: { a: spot[0], b: spot[1], db } }); done++;
    }
  });
  if (ok && db) toast(done ? `잡음을 최대 ${db}dB 줄였어요.` : clean ? '줄일 만한 잡음이 거의 없는 깨끗한 소리예요.' : '');
  return ok;
}
export async function breaths(db) {
  const clips = targets();
  if (!clips.length) return none();
  let count = 0;
  const ok = await remake('숨소리를 찾는 중', async () => { for (const src of sourcesOf(clips)) { const list = src.care?.breaths || (await rawOf(src)).breaths; count += list.length; setCare(src, db && list.length ? { breath: db, breaths: list } : { breath: null, breaths: null }); } });
  if (ok && db) toast(count ? `숨소리 ${count}곳을 ${db}dB 줄였어요. 클립 아래의 하늘색 표시를 누르면 그곳만 풀 수 있어요.` : '또렷한 숨소리를 찾지 못했어요. 구간을 골라서 직접 표시할 수도 있어요.');
  return ok;
}
// 고른 구간을 숨소리나 파열음으로 직접 표시한다.
export async function mark(kind, range) {
  const c = targets().find((k) => range && range[0] < k.at + k.len && range[1] > k.at);
  if (!c || c.speed !== 1 || song().sources[c.src].studio) return toast('클립을 고르고, 위쪽 시간 눈금을 끌어 그 안의 구간을 골라 주세요.');
  const src = song().sources[c.src], spot = [Math.max(c.s, c.s + range[0] - c.at), Math.min(c.s + c.len, c.s + range[1] - c.at)];
  return remake('소리를 다듬는 중', () => setCare(src, { [kind]: [...(src.care?.[kind] || []), spot].sort((a, b) => a[0] - b[0]), ...(kind === 'breaths' ? { breath: src.care?.breath || 5 } : {}) }));
}
export function unmark(src, kind, spot) { return remake('소리를 다듬는 중', () => { const list = src.care[kind].filter((x) => x !== spot); setCare(src, { [kind]: list.length ? list : null }); }); }
export async function pops(on) {
  const clips = targets();
  if (!clips.length) return none();
  let a = 0, b = 0;
  const ok = await remake('파열음과 입소리를 찾는 중', async () => { for (const src of sourcesOf(clips)) { if (!on) { setCare(src, { pops: null, clicks: null }); continue; } const r = await rawOf(src); a += r.pops.length; b += r.clicks.length; setCare(src, { pops: r.pops.length ? r.pops : null, clicks: r.clicks.length ? r.clicks : null }); } });
  if (ok && on) toast(a + b ? `파열음 ${a}곳과 입소리 ${b}곳을 다듬었어요.` : '거슬리는 파열음이나 입소리를 찾지 못했어요.');
  return ok;
}

// 프레이즈로 나누고 사이의 빈 곳을 비운다. 끝은 짧게 페이드해서 뚝 끊기지 않게 한다.
export async function phrases() {
  const clips = targets();
  if (!clips.length) return none();
  let made = 0;
  const picked = new Set();
  const ok = await remake('빈 곳을 찾는 중', async () => {
    for (const c of clips) {
      const { phrases: list } = await lookOf(c), t = song().tracks.find((x) => x.clips.includes(c));
      const parts = list.filter(([a, b]) => b > c.s + 0.03 && a < c.s + c.len - 0.03).map(([a, b]) => { const from = c.at + a - c.s, to = c.at + b - c.s, k = crop(c, from, to); return { ...k, id: uid(), fi: k.fi || (from > c.at ? Math.min(0.03, k.len / 4) : 0), fo: k.fo || (to < c.at + c.len ? Math.min(0.08, k.len / 4) : 0) }; });
      if (!parts.length) continue;
      t.clips = [...t.clips.filter((x) => x !== c), ...parts].sort((a, b) => a.at - b.at);
      parts.forEach((p) => picked.add(p.id));
      made += parts.length;
    }
    if (picked.size) S.picked = picked;
  });
  if (ok) toast(made > clips.length ? `프레이즈 ${made}개로 나누고 사이를 비웠어요.` : '비울 만한 조용한 곳이 없어요.');
  return ok;
}
async function measure(c) { const { levels, voice } = await lookOf(c), part = levels.slice(Math.floor(c.s / FRAME), Math.ceil((c.s + c.len) / FRAME)); return { loud: loudness(part) + c.gain, top: percentile(part, 0.995) + 6, sung: loudness(part) > voice - 16 }; }
export async function even(power) {
  const clips = targets();
  if (clips.length < 2) return toast(clips.length ? '먼저 빈 곳 지우기로 프레이즈를 나눠 주세요. 나눈 조각끼리 크기를 맞춰요.' : '정리할 클립이나 트랙을 먼저 골라 주세요.');
  const ok = await remake('크기를 맞추는 중', async () => {
    const all = await Promise.all(clips.map(measure)), goal = percentile(all.filter((m) => m.sung).map((m) => m.loud), 0.5);
    clips.forEach((c, i) => { if (!all[i].sung) return; const by = clamp((goal - all[i].loud) * power, -9, 9); c.gain = Math.round(Math.min(c.gain + by, Math.max(c.gain, -1 - all[i].top)) * 10) / 10; }); // 넘칠 만큼 올리지는 않고, 숨소리만 든 조각은 그대로 둔다.
  });
  if (ok) toast('프레이즈 크기를 맞췄어요. 클립 이름 옆의 숫자가 바뀐 크기예요.');
  return ok;
}
export async function tidyAll() {
  if (!targets().length) return none();
  const t = trackOf(), steps = [() => noise(8), () => breaths(5), () => pops(true), phrases, () => even(0.7)];
  for (const step of steps) if (await step() === false) return false;
  if (t) { t.fx.deess.on = true; t.fx.lowcut.on = true; commit(); }
  toast('보컬을 순서대로 정리했어요. 들어 보고 과한 단계만 줄여 주세요.');
  return true;
}

// 문턱값은 소리마다 달라서, 이 트랙의 실제 크기를 재서 맞춘다.
export function fitLevels(t, cut = 6) {
  const all = trackLevels(t), on = [...all].filter((v) => v > -65);
  if (on.length < 20) return false;
  const body = percentile(on, 0.95), { fx } = t;
  fx.limit.th = Math.round(percentile(on, 0.995) + 6 - 4);
  fx.comp.th = clamp(Math.round(body - cut / (1 - 1 / Math.max(1.2, fx.comp.ratio))), -60, 0);
  fx.gate.th = clamp(Math.round(Math.min(percentile(on, 0.05) + 5, body - 30)), -80, -20);
  fx.dyn.th = clamp(Math.round(percentile([...bandLevels(trackSound(t), song().rate, fx.dyn.f / 1.4, fx.dyn.f * 1.4)].filter((v) => v > -80), 0.8)) + 4, -70, 0);
  return true;
}

// 볼륨 라이딩: 손으로 페이더를 움직인 것 같은 볼륨선을 그린다.
export function rideLine(t, { range, power, follow }) {
  const voice = trackLevels(t);
  if (loudness(voice) < -80) return toast('이 트랙에는 소리가 없어요.');
  let ref = null;
  const others = song().tracks.filter((x) => x !== t && !x.mute && x.clips.length);
  if (follow && others.length) {
    const sum = new Float64Array(voice.length);
    for (const o of others) trackLevels(o).forEach((v, i) => { sum[i] += 10 ** ((v + o.vol) / 10); });
    ref = Float32Array.from(sum, (v) => 10 * Math.log10(Math.max(v, 1e-14)));
  }
  t.auto.vol = thin(ride(voice, ref, { range, power }), 0.4);
  commit();
  toast('볼륨선을 그렸어요. 노란 점을 끌어서 고칠 수 있어요.');
  return true;
}
// 보컬을 키우는 대신, 보컬이 잘 들려야 하는 대역(2~4.5kHz)을 가리는 악기를 조금 비켜 준다.
export function makeRoom(t) {
  const { rate } = song(), voice = trackLevels(t), usual = loudness(voice), live = [...voice.keys()].filter((i) => voice[i] > usual - 16);
  if (!live.length) return toast('이 트랙에는 소리가 없어요.');
  const mean = (list) => 10 * Math.log10(live.reduce((s, i) => s + 10 ** (list[i] / 10), 0) / live.length);
  const mine = mean(bandLevels(trackSound(t), rate, 2000, 4500)) + t.vol, moved = [];
  for (const o of song().tracks) {
    if (o === t || !o.clips.length || o.mute) continue;
    const gap = mine - (mean(bandLevels(trackSound(o), rate, 2000, 4500)) + o.vol);
    if (gap > 9) continue;
    Object.assign(o.fx.eq.bands[3], { f: 3000, q: 0.8, g: -clamp(Math.round((9 - gap) / 3), 1, 4) });
    o.fx.eq.on = true; moved.push(o.name);
  }
  commit();
  return toast(moved.length ? `${moved.join(', ')} 트랙의 3kHz 근처를 조금 낮춰서 보컬 자리를 비웠어요.` : '보컬을 가리는 트랙이 없어요.');
}
