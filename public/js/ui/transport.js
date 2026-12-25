import { $, fmt, setIcon, toast } from '../common.js';
import { player } from '../audio/player.js';
import { trackCover } from '../covers.js';
import { lib, step, followLyrics, playTrack, visible } from './library.js';

export function initTransport() {
  const seek = $('#seek');
  let dragging = false;
  $('#playBtn').onclick = () => {
    if (document.body.dataset.view === 'mix') return $('#mixPlay').click();
    if (player.project) return player.toggle();
    const id = [...lib.selected][0] || visible()[0]?.id;
    return id ? playTrack(id) : toast('먼저 음악을 넣어 주세요.');
  };
  $('#prevBtn').onclick = () => step(-1);
  $('#nextBtn').onclick = () => step(1);
  $('#volume').oninput = (e) => { player.setVolume(+e.target.value); try { localStorage.setItem('volume', e.target.value); } catch { /* 저장이 막혀도 소리는 조절된다. */ } };
  try { const v = localStorage.getItem('volume'); if (v !== null) { $('#volume').value = v; player.setVolume(+v); } } catch { /* 위와 같다. */ }
  $('#shuffleBtn').onclick = (e) => { lib.shuffle = !lib.shuffle; e.currentTarget.setAttribute('aria-pressed', lib.shuffle); };
  $('#repeatBtn').onclick = (e) => {
    lib.repeat = { off: 'all', all: 'one', one: 'off' }[lib.repeat];
    const b = e.currentTarget;
    b.classList.toggle('on', lib.repeat !== 'off');
    $('b', b).textContent = lib.repeat === 'one' ? '1' : '';
    b.setAttribute('aria-label', `반복: ${{ off: '끔', all: '전체', one: '한 곡' }[lib.repeat]}`);
  };
  seek.oninput = () => { dragging = true; $('#lcdNow').textContent = fmt((seek.value / 1000) * player.duration); };
  seek.onchange = () => { dragging = false; player.seek((seek.value / 1000) * player.duration); };

  const paint = () => {
    setIcon($('#playBtn'), player.playing ? 'pause' : 'play');
    $('#playBtn').setAttribute('aria-label', player.playing ? '일시정지' : '재생');
    const t = player.project?.track;
    $('#lcdCover').hidden = !t;
    if (t) $('#lcdCover').src = trackCover(t);
    $('#lcdTitle').textContent = t ? t.title : 'SoundDeck';
    $('#lcdSub').textContent = player.busy || (t ? [t.artist, t.album].filter(Boolean).join(' · ') || ' ' : '곡을 두 번 누르면 재생돼요');
    tick();
  };
  const tick = () => {
    const now = player.time, all = player.duration;
    if (!dragging) { seek.value = all ? (now / all) * 1000 : 0; $('#lcdNow').textContent = fmt(now); }
    $('#lcdLeft').textContent = fmt(all);
    followLyrics(now);
  };
  let looping = false;
  const loop = () => { looping = player.playing; if (looping) { tick(); requestAnimationFrame(loop); } };
  ['state', 'load', 'busy', 'render'].forEach((n) => player.addEventListener(n, () => { paint(); if (!looping) loop(); }));
  player.addEventListener('ended', () => { if (document.body.dataset.view !== 'studio') step(1, true); });
  paint();
}
