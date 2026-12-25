// 음정 계산(pitch.js)을 워커에서 돌린다. 곡 하나의 소리를 워커가 들고 있어서 고칠 때마다 다시 보내지 않는다.
import { makeWorker } from './worker.js';

const ask = makeWorker(['pitch.js'], () => {
  let song = null;
  return ({ channels, rate, tune }) => {
    if (channels) song = { channels, rate, ...analyse(mixdown(channels), rate) };
    if (tune) { const out = retune(song.channels, song.rate, song.pitch, tune); return { result: out, move: out.map((c) => c.buffer) }; }
    const found = findNotes(song);
    return { result: { pitch: song.pitch, level: song.level, notes: found, key: findKey(found) } };
  };
}, '음정을 계산하지 못했어요.');

let held = null; // 워커가 들고 있는 원본
async function call(buffer, tune) {
  const channels = held === buffer ? null : Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).slice());
  held = buffer;
  try { return await ask({ channels, rate: buffer.sampleRate, tune }, channels ? channels.map((c) => c.buffer) : []); } catch (err) { held = null; throw err; }
}
export const listen = (buffer) => call(buffer, null); // { pitch, level, notes, key }
export const retuned = (buffer, tune) => call(buffer, tune); // 채널별 Float32Array
