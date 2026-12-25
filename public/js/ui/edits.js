// 곡 정보 편집의 되돌리기. 고친 순서대로 되돌리거나, 처음 보관함에 넣었을 때의 정보로 되돌린다.
import { toast } from '../common.js';
import * as store from '../store.js';
import { player } from '../audio/player.js';
import { readTags } from '../audio/codec.js';
import { resizeCover } from '../covers.js';
import { demoTracks } from '../demo.js';

let steps = []; // [{ before, after }], 곡 번호별 정보
let at = 0;
let owner; // 로그인 계정이 바뀌면 기록을 비운다.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const snap = (list) => new Map(list.map((t) => [t.id, store.infoOf(t)]));

function mine() {
  const user = store.currentUser()?.id;
  if (owner !== user) { owner = user; steps = []; at = 0; }
  return steps;
}
async function save(list) {
  await store.saveTracks(list);
  if (list.some((t) => t.id === player.project?.track.id)) player.dispatchEvent(new Event('load'));
}

export const canUndo = () => mine().length > 0 && at > 0;

// change가 곡 정보를 고치고, 바뀐 곡만 저장하면서 기록한다. 바뀐 곡 수를 돌려준다.
export async function editTracks(list, change) {
  const before = snap(list);
  change();
  const changed = list.filter((t) => !same(before.get(t.id), store.infoOf(t)));
  if (!changed.length) return 0;
  steps = [...mine().slice(0, at), { before, after: snap(list) }].slice(-100);
  at = steps.length;
  await save(changed);
  return changed.length;
}

export async function travelEdits(dir) {
  const step = mine()[dir < 0 ? at - 1 : at];
  if (!step) return toast(dir < 0 ? '되돌릴 정보 편집이 없어요.' : '다시 실행할 정보 편집이 없어요.');
  at += dir;
  const list = [];
  for (const [id, info] of dir < 0 ? step.before : step.after) {
    const t = store.tracks.get(id);
    if (t && !same(store.infoOf(t), info)) { Object.assign(t, info); list.push(t); }
  }
  await save(list);
  return toast(dir < 0 ? '정보 편집을 되돌렸어요.' : '정보 편집을 다시 적용했어요.');
}

// 처음 정보. 이 기능이 생기기 전에 넣은 곡은 원본 파일의 태그와 파일 이름에서 다시 읽는다.
async function findOrigin(t) {
  if (t.origin) return t.origin;
  const demo = Number.isInteger(t.demo?.n) && demoTracks()[t.demo.n];
  if (demo) return store.infoOf(demo);
  const file = t.audioId && await store.getBlob(t.audioId);
  if (!file) return null;
  const { cover, duration, ...tags } = await readTags(file);
  const title = tags.title || file.name?.replace(/\.[^.]+$/, '');
  if (!title) return null;
  let coverId = null;
  if (cover) { try { coverId = await store.putBlob(await resizeCover(cover)); } catch { /* 깨진 커버는 건너뛴다. */ } }
  return store.infoOf(store.newTrack({ ...tags, title, coverId }));
}

export async function resetInfo(ids) {
  const list = ids.map((id) => store.tracks.get(id)).filter(Boolean);
  const origins = new Map();
  for (const t of list) {
    const origin = await findOrigin(t);
    if (!origin) continue;
    origins.set(t, origin);
    if (origin.coverId) await store.loadCover(origin.coverId);
  }
  const n = await editTracks([...origins.keys()], () => origins.forEach((origin, t) => { Object.assign(t, origin); t.origin = origin; }));
  const missing = list.length - origins.size;
  if (missing) toast(`${missing}곡은 처음 정보가 남아 있지 않아 그대로 뒀어요.`, true);
  if (n) toast(`${n > 1 ? `${n}곡을 ` : ''}처음 정보로 되돌렸어요. Ctrl+Z를 누르면 취소돼요.`);
  else if (origins.size) toast('이미 처음 정보 그대로예요.');
}
