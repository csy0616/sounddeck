// 오래 걸리는 계산을 워커에 맡긴다. 계산 파일의 내용을 읽어 하나로 이어 붙인 워커를 만들고, 번호를 붙여 주고받는다.
import { base } from '../common.js';

export function makeWorker(files, run, message) {
  let worker = null;
  let job = 0;
  const waiting = new Map();
  async function start() {
    const code = await Promise.all(files.map(async (f) => (await fetch(`${base}js/audio/${f}`)).text()));
    const w = new Worker(URL.createObjectURL(new Blob([`${code.join('\n')}\nconst answer = (${run})();\nonmessage = ({ data: { id, data } }) => { try { const { result, move = [] } = answer(data); postMessage({ id, result }, move); } catch (err) { postMessage({ id, error: String(err?.message || err) }); } };`], { type: 'text/javascript' })), { type: 'module' });
    w.onmessage = ({ data }) => {
      waiting.get(data.id)?.[data.error ? 'reject' : 'resolve'](data.error ? new Error(data.error) : data.result);
      waiting.delete(data.id);
    };
    w.onerror = () => { waiting.forEach((p) => p.reject(new Error(message))); waiting.clear(); worker = null; };
    return w;
  }
  return async (data, move = []) => {
    worker ??= start();
    const w = await worker;
    const id = ++job;
    return new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); w.postMessage({ id, data }, move); });
  };
}
