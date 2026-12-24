// 압축하지 않는(store) ZIP 만들기와 읽기. 백업 파일과 WAV 묶음에 쓴다.
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
export function crc32(bytes) {
  let c = ~0;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

export async function makeZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, blob } of files) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const path = new TextEncoder().encode(name);
    const head = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [12, 0x21, 2], [14, crc32(bytes), 4], [18, bytes.length, 4], [22, bytes.length, 4], [26, path.length, 2]]
      .forEach(([at, v, size]) => (size === 4 ? head.setUint32(at, v, true) : head.setUint16(at, v, true)));
    const entry = new Uint8Array(46);
    const view = new DataView(entry.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(4, 20, true);
    entry.set(new Uint8Array(head.buffer, 4, 26), 6);
    view.setUint32(42, offset, true);
    parts.push(head.buffer, path, blob);
    central.push(entry, path);
    offset += 30 + path.length + bytes.length;
    if (offset > 0xffffffff) throw new Error('백업이 4GB를 넘어 한 파일로 만들 수 없어요.');
  }
  const size = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

export async function readZip(file) {
  const tail = new DataView(await file.slice(-22).arrayBuffer());
  if (file.size < 22 || tail.getUint32(0, true) !== 0x06054b50) throw new Error('백업 파일이 아니에요.');
  const count = tail.getUint16(10, true);
  const start = tail.getUint32(16, true);
  const dir = await file.slice(start, start + tail.getUint32(12, true)).arrayBuffer();
  const view = new DataView(dir);
  const out = new Map();
  for (let i = 0, p = 0; i < count; i++) {
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const at = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(dir, p + 46, nameLen));
    out.set(name, file.slice(at + 30 + nameLen, at + 30 + nameLen + size));
    p += 46 + nameLen + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  return out;
}
