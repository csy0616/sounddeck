// 템포와 키를 따로 바꾼다. Signalsmith Stretch(WASM)를 워커에서 돌려 화면이 멈추지 않게 한다.
import { base } from '../common.js';

let worker = null;
let job = 0;
const waiting = new Map();

async function start() {
  const lib = await (await fetch(`${base}vendor/signalsmith-stretch.js`)).text();
  const from = lib.indexOf('var SignalsmithStretch');
  const to = lib.indexOf('function registerWorkletProcessor');
  const code = `var document=undefined;${lib.slice(from, to)}\n(${run})();`;
  const w = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
  w.onmessage = ({ data }) => {
    waiting.get(data.id)?.[data.error ? 'reject' : 'resolve'](data.error ? new Error(data.error) : data.out);
    waiting.delete(data.id);
  };
  w.onerror = () => { waiting.forEach((p) => p.reject(new Error('템포를 바꾸지 못했어요.'))); waiting.clear(); worker = null; };
  return w;
}

function run() {
  const ready = SignalsmithStretch().then((m) => { m._main(); return m; });
  onmessage = async ({ data: { id, input, rate, tempo, semitones } }) => {
    try {
      const m = await ready;
      const channels = input.length;
      const frames = input[0].length;
      m._presetDefault(channels, rate);
      m._setTransposeSemitones(semitones, 8000 / rate);
      m._reset();
      const BLOCK = 2048;
      const IN = Math.ceil(BLOCK * tempo) + 2;
      const cap = Math.max(BLOCK, IN);
      const ptr = m._setBuffers(channels, cap);
      const skip = Math.round(m._outputLatency() + m._inputLatency() / tempo);
      const total = Math.round(frames / tempo);
      const out = input.map(() => new Float32Array(total));
      let read = 0;
      for (let done = 0; done < total + skip; done += BLOCK) {
        const next = Math.round((done + BLOCK) * tempo);
        const n = next - read;
        const memory = (m.HEAP8 || m.HEAPU8).buffer;
        input.forEach((ch, c) => {
          const dst = new Float32Array(memory, ptr + c * cap * 4, n);
          const part = ch.subarray(Math.min(read, frames), Math.min(next, frames));
          dst.set(part);
          dst.fill(0, part.length);
        });
        read = next;
        m._process(n, BLOCK);
        const after = (m.HEAP8 || m.HEAPU8).buffer;
        out.forEach((ch, c) => {
          const src = new Float32Array(after, ptr + (channels + c) * cap * 4, BLOCK);
          const at = done - skip;
          const a = Math.max(0, -at), b = Math.min(BLOCK, total - at);
          if (b > a) ch.set(src.subarray(a, b), at + a);
        });
      }
      postMessage({ id, out }, out.map((c) => c.buffer));
    } catch (err) { postMessage({ id, error: String(err?.message || err) }); }
  };
}

export async function stretch(channels, rate, tempo, semitones) {
  worker ??= start();
  const w = await worker;
  const id = ++job;
  const input = channels.map((c) => c.slice());
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    w.postMessage({ id, input, rate, tempo, semitones }, input.map((c) => c.buffer));
  });
}
