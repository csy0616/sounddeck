// 파일 읽기(디코딩)와 MP3, WAV 쓰기. 모두 브라우저 안에서 끝난다.
import { base } from '../common.js';
import { ID3Writer } from '../../vendor/browser-id3-writer.js';

let media = null;
const script = (src) => new Promise((resolve, reject) => {
  const el = document.createElement('script');
  el.src = `${base}vendor/${src}`;
  el.onload = resolve;
  el.onerror = () => reject(new Error('변환 도구를 불러오지 못했어요. 새로고침한 뒤 다시 해 주세요.'));
  document.head.append(el);
});
function loadMedia() {
  media ??= (async () => {
    await script('mediabunny.min.js');
    await script('mediabunny-mp3-encoder.min.js');
    MediabunnyMp3Encoder.registerMp3Encoder();
    return Mediabunny;
  })().catch((err) => { media = null; throw err; });
  return media;
}

const openInput = (M, blob) => new M.Input({ source: new M.BlobSource(blob), formats: M.ALL_FORMATS });

export async function readTags(blob) {
  const M = await loadMedia();
  const input = openInput(M, blob);
  try {
    const seconds = await input.computeDuration();
    const t = await input.getMetadataTags();
    const image = t.images?.find((i) => i.kind === 'coverFront') || t.images?.[0];
    const raw = t.raw || {};
    const catalog = raw.CATALOGNUMBER || raw.TXXX?.CATALOGNUMBER || raw['----:com.apple.iTunes:CATALOGNUMBER'];
    const text = (v) => (v === undefined || v === null ? '' : String(v));
    return {
      duration: seconds, title: text(t.title), artist: text(t.artist), album: text(t.album), albumArtist: text(t.albumArtist), genre: text(t.genre), lyrics: text(t.lyrics),
      trackNo: text(t.trackNumber), trackTotal: text(t.tracksTotal), disc: text(t.discNumber), discTotal: text(t.discsTotal),
      date: t.date && !Number.isNaN(+t.date) ? t.date.toISOString().slice(0, 10) : '',
      catalogNo: typeof catalog === 'string' ? catalog : '',
      cover: image ? new Blob([image.data], { type: image.mimeType || 'image/jpeg' }) : null,
    };
  } catch {
    return {}; // 태그가 없거나 깨진 파일도 소리는 들을 수 있어야 한다.
  } finally {
    input.dispose?.();
  }
}

export async function decode(blob) {
  const M = await loadMedia();
  let rate = 48000;
  let track = null;
  let input = null;
  try {
    input = openInput(M, blob);
    track = await input.getPrimaryAudioTrack();
    if (track) rate = await track.getSampleRate();
  } catch { /* 형식을 못 알아봐도 브라우저 디코더에 맡겨 본다. */ }
  // 원본과 같은 샘플레이트로 풀어야 불필요한 변환이 없다.
  const ctx = new OfflineAudioContext(2, 1, Math.min(192000, Math.max(8000, rate)));
  let buffer = null;
  try {
    buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
  } catch {
    if (track && await track.canDecode()) buffer = await decodeByTrack(M, track, rate);
  } finally {
    input?.dispose?.();
  }
  if (!buffer || !buffer.length) throw new Error('소리를 찾지 못했거나 이 브라우저가 열 수 없는 형식이에요.');
  return buffer.numberOfChannels > 2 ? toStereo(buffer) : buffer;
}

async function decodeByTrack(M, track, rate) {
  const chunks = [];
  let end = 0;
  for await (const { buffer, timestamp } of new M.AudioBufferSink(track).buffers()) {
    chunks.push({ buffer, at: Math.max(0, Math.round(timestamp * rate)) });
    end = Math.max(end, Math.round(timestamp * rate) + buffer.length);
  }
  if (!chunks.length) return null;
  const out = new AudioBuffer({ length: end, numberOfChannels: chunks[0].buffer.numberOfChannels, sampleRate: rate });
  for (const { buffer, at } of chunks) for (let c = 0; c < out.numberOfChannels; c++) out.copyToChannel(buffer.getChannelData(c), c, at);
  return out;
}

async function toStereo(buffer) {
  const ctx = new OfflineAudioContext(2, buffer.length, buffer.sampleRate);
  const source = new AudioBufferSourceNode(ctx, { buffer });
  source.connect(ctx.destination);
  source.start();
  return ctx.startRendering();
}

export async function resample(buffer, rate) {
  if (buffer.sampleRate === rate) return buffer;
  // 디코더의 샘플레이트 변환이 재생용 변환보다 고음이 깨끗해서, WAV로 싸서 다시 푼다.
  const ctx = new OfflineAudioContext(buffer.numberOfChannels, 1, rate);
  return ctx.decodeAudioData(encodeWav(buffer, 32));
}

export const mp3Rate = (rate) => ([32000, 44100, 48000].includes(rate) ? rate : rate % 11025 === 0 ? 44100 : 48000);

// 최고치(0dB)를 넘는 소리는 MP3와 정수 WAV에서 잘려 찌그러진다. 넘을 때만 전체를 그만큼 낮춘다.
export function withinPeak(buffer) {
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) for (const v of buffer.getChannelData(c)) if (v > peak) peak = v; else if (-v > peak) peak = -v;
  if (peak <= 1) return buffer;
  const out = new AudioBuffer({ length: buffer.length, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
  for (let c = 0; c < buffer.numberOfChannels; c++) { const from = buffer.getChannelData(c), to = out.getChannelData(c); for (let i = 0; i < from.length; i++) to[i] = from[i] / peak; }
  return out;
}

export async function encodeMp3(input, kbps, onProgress = () => {}) {
  const M = await loadMedia();
  const buffer = withinPeak(await resample(input, mp3Rate(input.sampleRate)));
  const rate = buffer.sampleRate;
  const channels = buffer.numberOfChannels;
  const target = new M.BufferTarget();
  const output = new M.Output({ format: new M.Mp3OutputFormat(), target });
  const source = new M.AudioSampleSource({ codec: 'mp3', bitrate: kbps * 1000 });
  output.addAudioTrack(source);
  await output.start();
  for (let at = 0; at < buffer.length; at += rate) {
    const n = Math.min(rate, buffer.length - at);
    const data = new Float32Array(n * channels);
    for (let c = 0; c < channels; c++) data.set(buffer.getChannelData(c).subarray(at, at + n), c * n);
    const sample = new M.AudioSample({ data, format: 'f32-planar', numberOfChannels: channels, sampleRate: rate, timestamp: at / rate });
    await source.add(sample);
    sample.close();
    onProgress((at + n) / buffer.length);
  }
  await output.finalize();
  return target.buffer;
}

export function encodeWav(input, bits) {
  const buffer = bits === 32 ? input : withinPeak(input);
  const channels = buffer.numberOfChannels;
  const bytes = bits / 8;
  const size = buffer.length * channels * bytes;
  const view = new DataView(new ArrayBuffer(44 + size));
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + size, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, bits === 32 ? 3 : 1, true); view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true); view.setUint32(28, buffer.sampleRate * channels * bytes, true);
  view.setUint16(32, channels * bytes, true); view.setUint16(34, bits, true);
  text(36, 'data'); view.setUint32(40, size, true);
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  if (bits === 32) {
    for (let i = 0, p = 44; i < buffer.length; i++) for (let c = 0; c < channels; c++, p += 4) view.setFloat32(p, data[c][i], true);
    return view.buffer;
  }
  const max = 2 ** (bits - 1) - 1;
  for (let i = 0, p = 44; i < buffer.length; i++) {
    for (let c = 0; c < channels; c++, p += bytes) {
      const dither = bits === 16 ? Math.random() - Math.random() : 0; // 16비트로 줄일 때 생기는 거친 소리를 막는다.
      const v = Math.round(Math.max(-max, Math.min(max, data[c][i] * max + dither)));
      if (bits === 16) view.setInt16(p, v, true);
      else { view.setUint8(p, v & 255); view.setInt16(p + 1, v >> 8, true); }
    }
  }
  return view.buffer;
}

export function stripId3(buffer) {
  const b = new Uint8Array(buffer);
  if (b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return buffer;
  const size = ((b[6] & 127) << 21) | ((b[7] & 127) << 14) | ((b[8] & 127) << 7) | (b[9] & 127);
  return buffer.slice(10 + size + (b[5] & 16 ? 10 : 0));
}

const plainLyrics = (text) => text.replace(/^(\[\d+:\d+(?:[.:]\d+)?\])+/gm, '');

export function tagMp3(mp3, t, cover) {
  const w = new ID3Writer(stripId3(mp3));
  const set = (frame, value) => { if (value !== '' && value !== null && value !== undefined) w.setFrame(frame, value); };
  const pair = (a, b) => (a ? (b ? `${a}/${b}` : String(a)) : '');
  set('TIT2', t.title);
  if (t.artist) w.setFrame('TPE1', [t.artist]);
  set('TPE2', t.albumArtist);
  set('TALB', t.album);
  if (t.genre) w.setFrame('TCON', [t.genre]);
  if (t.composer) w.setFrame('TCOM', [t.composer]);
  set('TRCK', pair(t.trackNo, t.trackTotal));
  set('TPOS', pair(t.disc, t.discTotal));
  const date = /^(\d{4})(?:-(\d{2})-(\d{2}))?/.exec(t.date || '');
  if (date) {
    w.setFrame('TYER', Number(date[1]));
    if (date[2]) w.setFrame('TDAT', date[3] + date[2]);
    w.setFrame('TXXX', { description: 'RELEASEDATE', value: t.date });
  }
  if (t.catalogNo) w.setFrame('TXXX', { description: 'CATALOGNUMBER', value: t.catalogNo });
  if (t.lyrics) w.setFrame('USLT', { language: 'kor', description: '', lyrics: plainLyrics(t.lyrics) });
  if (cover) w.setFrame('APIC', { type: 3, data: cover, description: '' });
  w.addTag();
  return new Blob([w.arrayBuffer], { type: 'audio/mpeg' });
}
