// 보컬 정리 계산(vocal.js)을 워커에서 돌린다.
import { makeWorker } from './worker.js';

const ask = makeWorker(['pitch.js', 'vocal.js'], () => ({ channels, rate, care }) => {
  if (!care) { // 소리를 살펴서 숨소리와 파열음 같은 것의 자리를 찾는다.
    const mono = mixdown(channels);
    return { result: survey(mono, rate, analyse(mono, rate).pitch) };
  }
  const out = repair(channels, rate, care);
  return { result: out, move: out.map((c) => c.buffer) };
}, '소리를 정리하지 못했어요.');

function send(buffer, care) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).slice());
  return ask({ channels, rate: buffer.sampleRate, care }, channels.map((c) => c.buffer));
}
export const repaired = (buffer, care) => send(buffer, care); // 채널별 Float32Array
export const lookInto = (buffer) => send(buffer, null); // { voice, floor, quiet, breaths, pops, clicks, phrases, levels }
