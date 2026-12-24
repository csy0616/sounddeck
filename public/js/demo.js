// 처음 열었을 때 바로 만져볼 수 있도록 브라우저가 직접 연주하는 샘플 곡.
import { newTrack } from './store.js';

const songs = [
  { title: '창가의 오후', artist: '샘플 악단', album: '작은 방의 소리', genre: '로파이', date: '2026-03-14', no: 1, bpm: 82, root: 57, prog: [0, 5, 3, 4], minor: true, lead: 'triangle', scene: 0, palette: 0, lyrics: '[00:00.00]창가에 햇살이 앉으면\n[00:05.85]식은 커피도 노래가 되고\n[00:11.70]천천히 흐르는 오후에\n[00:17.55]나는 가만히 귀를 기울여' },
  { title: '느린 산책', artist: '샘플 악단', album: '작은 방의 소리', genre: '로파이', date: '2026-03-14', no: 2, bpm: 74, root: 60, prog: [0, 3, 5, 4], lead: 'sine', scene: 0, palette: 0 },
  { title: '네온 골목', artist: '밤샘 신스', album: '도시 불빛', genre: '신스팝', date: '2025-11-02', no: 1, bpm: 118, root: 52, prog: [0, 5, 2, 6], minor: true, lead: 'sawtooth', scene: 2, palette: 3 },
  { title: '언덕 너머', artist: '초록 우체통', album: '언덕 너머', genre: '포크', date: '2026-06-21', no: 1, bpm: 96, root: 55, prog: [0, 4, 5, 3], lead: 'triangle', scene: 1, palette: 1 },
  { title: '물결 무늬', artist: '느린 파도', album: '물결 무늬', genre: '앰비언트', date: '2024-08-09', no: 1, bpm: 68, root: 50, prog: [0, 2, 3, 4], lead: 'sine', scene: 3, palette: 5 },
  { title: '삼박자 정원', artist: '종이 왈츠', album: '삼박자 정원', genre: '왈츠', date: '2026-05-05', no: 1, bpm: 132, root: 62, prog: [0, 3, 4, 0], beats: 3, lead: 'triangle', scene: 4, palette: 2 },
];

const BARS = 8;
const barSec = (s) => ((s.beats || 4) * 60) / s.bpm;
export const demoTracks = () => songs.map((s, i) => newTrack({
  title: s.title, artist: s.artist, album: s.album, albumArtist: s.artist, genre: s.genre, date: s.date, trackNo: String(s.no),
  catalogNo: `SMP-00${i + 1}`, lyrics: s.lyrics || '', duration: barSec(s) * BARS + 1.5, addedAt: Date.now() - i, demo: { n: i, scene: s.scene, palette: s.palette },
}));

export async function renderDemo(n) {
  const s = songs[n];
  const rate = 44100;
  const beats = s.beats || 4;
  const beat = 60 / s.bpm;
  const ctx = new OfflineAudioContext(2, Math.ceil((barSec(s) * BARS + 1.5) * rate), rate);
  const out = ctx.createGain();
  out.gain.value = 0.5;
  out.connect(ctx.destination);
  const scale = s.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const pitch = (deg) => s.root + scale[((deg % 7) + 7) % 7] + 12 * Math.floor(deg / 7);
  const freq = (m) => 440 * 2 ** ((m - 69) / 12);
  const note = (type, midi, at, len, vol, pan = 0, cutoff = 3000) => {
    const o = ctx.createOscillator(), g = ctx.createGain(), p = ctx.createStereoPanner(), f = ctx.createBiquadFilter();
    o.type = type; o.frequency.value = freq(midi); f.frequency.value = cutoff; p.pan.value = pan;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(vol, at + 0.012);
    g.gain.exponentialRampToValueAtTime(vol * 0.4, at + len * 0.6);
    g.gain.linearRampToValueAtTime(0, at + len);
    o.connect(f).connect(g).connect(p).connect(out);
    o.start(at); o.stop(at + len + 0.02);
  };
  const noise = ctx.createBuffer(1, rate, rate);
  let seed = 7;
  noise.getChannelData(0).forEach((_, i, d) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; d[i] = seed / 2147483648 - 1; });
  const hit = (at, len, vol, hz, pan) => {
    const b = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), p = ctx.createStereoPanner();
    b.buffer = noise; f.type = 'highpass'; f.frequency.value = hz; p.pan.value = pan;
    g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.0008, at + len);
    b.connect(f).connect(g).connect(p).connect(out); b.start(at, 0, len);
  };
  const kick = (at) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(130, at); o.frequency.exponentialRampToValueAtTime(45, at + 0.11);
    g.gain.setValueAtTime(0.85, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.28);
    o.connect(g).connect(out); o.start(at); o.stop(at + 0.3);
  };
  const melody = [4, 2, 5, 4, 7, 6, 4, 2];
  for (let bar = 0; bar < BARS; bar++) {
    const t = bar * beats * beat;
    const chord = s.prog[bar % 4];
    [0, 2, 4, 6].forEach((d, i) => note(s.lead === 'sawtooth' ? 'sawtooth' : 'triangle', pitch(chord + d), t, beats * beat, 0.1, (i - 1.5) * 0.45, 1100));
    note('triangle', pitch(chord) - 24, t, beat * 1.6, 0.42, 0, 600);
    note('triangle', pitch(chord) - 24, t + beat * (beats - 1.5), beat, 0.32, 0, 600);
    for (let b = 0; b < beats * 2; b++) {
      const at = t + (b * beat) / 2;
      if (bar > 0) hit(at, 0.05, b % 2 ? 0.06 : 0.1, 7000, 0.35);
      if (bar > 1 && (b + bar) % 3 !== 1) note(s.lead, pitch(chord + melody[(b + bar) % 8]) + 12, at, beat * 0.8, s.lead === 'sawtooth' ? 0.09 : 0.17, Math.sin(b) * 0.5);
    }
    for (let b = 0; b < beats; b++) {
      const strong = beats === 3 ? b === 0 : b % 2 === 0;
      if (strong) kick(t + b * beat); else if (bar > 0) hit(t + b * beat, 0.16, 0.22, 1500, -0.15);
    }
  }
  return ctx.startRendering();
}
