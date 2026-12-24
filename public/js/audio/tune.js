// 음정 계산(pitch.js)을 워커에서 돌린다. 곡 하나의 소리를 워커가 들고 있어서 고칠 때마다 다시 보내지 않는다.
import { base } from '../common.js';

let worker = null;
let job = 0;
let held = null; // 워커가 들고 있는 원본
const waiting = new Map();

function run() {
  let song = null;
  onmessage = ({ data: { id, channels, rate, tune } }) => {
    try {
      if (channels) song = { channels, rate, ...analyse(mixdown(channels), rate) };
      if (tune) {
        const out = retune(song.channels, song.rate, song.pitch, tune);
        postMessage({ id, result: out }, out.map((c) => c.buffer));
      } else {
        const found = findNotes(song);
        postMessage({ id, result: { pitch: song.pitch, level: song.level, notes: found, key: findKey(found) } });
      }
    } catch (err) { postMessage({ id, error: String(err?.message || err) }); }
  };
}
async function start() {
  const code = await (await fetch(`${base}js/audio/pitch.js`)).text();
  const w = new Worker(URL.createObjectURL(new Blob([`${code}\n(${run})();`], { type: 'text/javascript' })), { type: 'module' });
  w.onmessage = ({ data }) => {
    waiting.get(data.id)?.[data.error ? 'reject' : 'resolve'](data.error ? new Error(data.error) : data.result);
    waiting.delete(data.id);
  };
  w.onerror = () => { waiting.forEach((p) => p.reject(new Error('음정을 계산하지 못했어요.'))); waiting.clear(); worker = null; held = null; };
  return w;
}

async function call(buffer, tune) {
  worker ??= start();
  const w = await worker;
  const fresh = held !== buffer;
  held = buffer;
  const channels = fresh ? Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).slice()) : null;
  const id = ++job;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    w.postMessage({ id, channels, rate: buffer.sampleRate, tune }, channels ? channels.map((c) => c.buffer) : []);
  });
}
export const listen = (buffer) => call(buffer, null); // { pitch, level, notes, key }
export const retuned = (buffer, tune) => call(buffer, tune); // 채널별 Float32Array
