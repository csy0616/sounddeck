// 작업실 아래쪽 조절판: 클립, 보컬 정리, 소리, 울림과 에코, 볼륨선, 녹음 설정
import { $, $$, ask, clamp, esc, fmt, parseTime, toast } from '../common.js';
import * as store from '../store.js';
import { fitFades } from '../audio/arrange.js';
import { EQ_TYPES, VERBS } from '../audio/strip.js';
import { meterOf, mixer, spectrumOf, syncDesk } from '../audio/mixer.js';
import * as vocal from './mixVocal.js';
import { PRESETS, withPreset } from './mixPresets.js';
import { patchPicked } from './mixOps.js';
import { S, commit, pickedClips, remake, repaint, song, trackOf } from './mixState.js';
import { view } from './mixDraw.js';

let shown = ''; // 지금 그려 둔 판. 같은 판이면 값만 바꿔서 끌던 막대가 끊기지 않게 한다.
let mine = []; // 직접 저장한 프리셋
let hooks;
const dB = (v) => `${v > 0 ? '+' : ''}${Math.round(v * 10) / 10}dB`, hz = (v) => (v >= 1000 ? `${Math.round(v / 100) / 10}kHz` : `${Math.round(v)}Hz`), pct = (v) => `${Math.round(v)}%`, share = (v) => `${Math.round(v * 100)}%`, ms = (v) => `${Math.round(v)}ms`;
// 주소(예: fx.comp.th, bus.verb.time)로 트랙이나 작업의 값을 읽고 쓴다. log: 주파수처럼 비율로 움직이는 막대
const FORMS = {};
const range = (path, label, min, max, step, form, log = false) => { FORMS[path] = { form, log }; return `<label class="knob"><span>${label}</span><input type="range" data-p="${path}" min="${log ? Math.log(min) : min}" max="${log ? Math.log(max) : max}" step="${log ? 0.01 : step}"><output></output></label>`; };
const check = (path, label) => `<label class="chk"><input type="checkbox" data-p="${path}"> ${label}</label>`;
const pick = (path, label, items) => `<label class="knob two"><span>${label}</span><select class="form-select form-select-sm" data-p="${path}">${items.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>`;
const card = (title, html, more = '') => `<fieldset class="mix-card"><legend>${title}${more}</legend>${html}</fieldset>`;
const cut = (name) => `<span class="cut" data-cut="${name}" title="지금 줄이는 양"><i></i></span>`;
const button = (act, label, kind = 'metal') => `<button type="button" class="btn btn-sm btn-${kind}" data-do="${act}">${label}</button>`;
const local = (key, rest) => { try { return localStorage.getItem(key) ?? rest; } catch { return rest; } };

const PAGES = {
  clip: () => card('자리와 길이', `<div class="fields"><label>시작 <input data-c="at" inputmode="decimal"></label><label>길이 <input data-c="len" inputmode="decimal"></label><label>페이드 인 <input data-c="fi" type="number" min="0" step="0.05"> 초</label><label>페이드 아웃 <input data-c="fo" type="number" min="0" step="0.05"> 초</label></div><p class="fine" id="clipNote"></p>`)
    + card('크기와 빠르기', `<label class="knob"><span>클립 크기</span><input type="range" data-c="gain" min="-24" max="18" step="0.5"><output></output></label><label class="knob"><span>길이 늘이기</span><input type="range" data-c="stretch" min="50" max="200" step="1"><output></output></label><label class="knob"><span>키</span><input type="range" data-c="key" min="-12" max="12" step="1"><output></output></label><p class="fine">길이를 늘여도 음은 그대로예요. 많이 늘이면 소리가 어색해질 수 있어요.</p>`)
    + card('자세히 고치기', `<div class="rows">${button('tune', '음정 고치기', 'primary')}${button('wave', '파형 편집기에서 열기')}</div><p class="fine">음정을 고치고 돌아오면 작업실에 바로 반영돼요. 같은 원본을 쓰는 클립이 모두 바뀌어요.</p>`),
  vocal: () => `<div class="steps"><div class="step lead"><p>번호 순서대로 하면 믹싱하기 좋은 보컬이 돼요. 원본 파일은 그대로 남고, 되돌리기도 돼요.</p>${button('tidy', '한 번에 정리', 'primary')}</div>
    ${[['1', '잡음 줄이기', `<label>줄이는 양 <input type="range" id="vNoise" min="3" max="18" value="8"><output></output></label>${button('noise', '자동으로 찾아 줄이기')}${button('noise-range', '고른 구간을 잡음으로')}${button('noise-off', '끄기')}`, '6~10dB면 충분해요. 더 줄이면 목소리까지 깎일 수 있어요.', 'noise'],
      ['2', '숨소리 줄이기', `<label>줄이는 양 <input type="range" id="vBreath" min="1" max="12" value="5"><output></output></label>${button('breath', '찾아서 줄이기')}${button('breath-range', '고른 구간을 숨소리로')}${button('breath-off', '끄기')}`, '숨소리는 없애지 말고 3~7dB만 낮춰야 자연스러워요.', 'breaths'],
      ['3', '파열음과 입소리', `${button('pop', '찾아서 다듬기')}${button('pop-range', '고른 구간을 파열음으로')}${button('pop-off', '끄기')}`, '‘ㅍ’에서 퍽 하는 바람 소리의 저음만 그 자리에서 빼고, 딱 하는 입소리를 메워요.', 'pops'],
      ['4', '빈 곳 지우기', button('phrases', '프레이즈로 나누고 사이 비우기'), '노래하지 않는 동안 들리는 잡음을 비워요. 끝은 부드럽게 페이드해요.'],
      ['5', '프레이즈 크기 맞추기', `<label>세기 <input type="range" id="vEven" min="10" max="100" value="70"><output></output></label>${button('even', '크기 맞추기')}`, '프레이즈 안의 강약은 그대로 두고 프레이즈끼리만 맞춰요. 컴프레서를 덜 걸어도 돼요.'],
      ['6', '치찰음 줄이기', `${check('fx.deess.on', '디에서 켜기')}<label>민감도 <input type="range" data-p="fx.deess.sens" min="0" max="100"><output></output></label><label>최대 <input type="range" data-p="fx.deess.db" min="1" max="15" step="0.5"><output></output></label>${cut('deess')}`, '‘ㅅ’, ‘ㅊ’ 소리가 귀를 찌를 때만 켜세요.'],
      ['7', '음정 고치기', button('tune', '음정 화면 열기'), '다른 효과를 걸기 전에 하는 게 가장 정확해요.']].map(([n, title, html, note, kind]) => `<div class="step"><b>${n}</b><div><h3>${title}<em ${kind ? `data-count="${kind}"` : ''}></em></h3><div class="rows">${html}</div><p class="fine">${note}</p></div></div>`).join('')}</div>`,
  tone: () => { FORMS['fx.deess.sens'] = { form: pct }; FORMS['fx.deess.db'] = { form: dB }; return `<div class="tone-top"><label>시작점 <select class="form-select form-select-sm" id="mixPreset"></select></label>${button('fit', '문턱값을 이 소리에 맞추기')}${button('keep-preset', '내 프리셋으로 저장')}<button type="button" class="linkish" data-do="drop-preset" id="dropPreset" hidden>이 프리셋 지우기</button></div>
    <div class="mix-card eq-card"><canvas id="mixEq" height="190" aria-label="이퀄라이저 곡선. 점을 끌어서 조절하세요"></canvas><div class="rows"><label class="chk"><input type="checkbox" data-p="fx.eq.on"> 이퀄라이저</label><span id="eqNow" class="fine">점을 끌어 조절하고, 휠로 폭을 바꾸고, 두 번 누르면 0으로 돌아가요.</span></div></div>`
    + card('로우컷', `${check('fx.lowcut.on', '켜기')}${range('fx.lowcut.f', '자르는 곳', 20, 500, 1, hz, true)}${pick('fx.lowcut.slope', '가파르기', [[6, '6dB 완만하게'], [12, '12dB 보통'], [18, '18dB 가파르게'], [24, '24dB'], [48, '48dB 아주 가파르게']])}<p class="fine">목소리가 얇아지면 자르는 곳을 낮추세요.</p>`)
    + card('컴프레서', `${check('fx.comp.on', '켜기')}${range('fx.comp.th', '문턱', -60, 0, 1, dB)}${range('fx.comp.ratio', '비율', 1, 20, 0.1, (v) => `${v}:1`)}${range('fx.comp.attack', '어택', 0.5, 100, 0.5, ms)}${range('fx.comp.release', '릴리스', 20, 800, 5, ms)}${range('fx.comp.gain', '키우기', 0, 18, 0.5, dB)}${range('fx.comp.mix', '누른 소리 섞기', 0, 100, 1, pct)}<p class="fine">섞기를 낮추면 원래 피크를 살리는 병렬 컴프레션이 돼요.</p>`, cut('comp'))
    + card('피크 리미터', `${check('fx.limit.on', '켜기')}${range('fx.limit.th', '문턱', -40, 0, 1, dB)}<p class="fine">혼자 튀는 피크만 3~6dB 잡아 두면 컴프레서가 덜 무리해요.</p>`, cut('limit'))
    + card('디에서', `${check('fx.deess.on', '켜기')}${range('fx.deess.f', '여기부터 위로', 2500, 12000, 50, hz, true)}${range('fx.deess.sens', '민감도', 0, 100, 1, pct)}${range('fx.deess.db', '최대로 줄이기', 1, 15, 0.5, dB)}${check('fx.deess.listen', '줄어드는 소리만 듣기')}`, cut('deess'))
    + card('다이나믹 이큐', `${check('fx.dyn.on', '켜기')}${range('fx.dyn.f', '대역', 100, 10000, 10, hz, true)}${range('fx.dyn.q', '좁기', 0.4, 8, 0.1, (v) => v)}${range('fx.dyn.th', '문턱', -70, 0, 1, dB)}${range('fx.dyn.db', '최대로 줄이기', 1, 15, 0.5, dB)}<p class="fine">그 대역이 갑자기 커질 때만 눌러요. 귀 아픈 순간이나 울리는 음에 쓰세요.</p>`, cut('dyn'))
    + card('익스팬더 (게이트)', `${check('fx.gate.on', '켜기')}${range('fx.gate.th', '문턱', -80, -20, 1, dB)}${range('fx.gate.ratio', '비율', 1.5, 10, 0.5, (v) => `1:${v}`)}<p class="fine">문턱보다 작은 소리를 더 작게 만들어 틈의 잡음을 줄여요.</p>`, cut('gate')); },
  space: () => card('이 트랙', `${range('fx.verb', '울림 보내기', 0, 1, 0.01, share)}${range('fx.echo', '에코 보내기', 0, 1, 0.01, share)}${check('fx.wide.on', '스테레오 폭 넓히기')}${range('fx.wide.amount', '폭', 0, 100, 1, pct)}${range('fx.wide.cents', '음 어긋남', 2, 25, 1, (v) => `${v}센트`)}${range('fx.wide.time', '시간 어긋남', 5, 35, 1, ms)}<p class="fine">폭은 음과 박자가 살짝 다른 소리를 좌우에 더해 두 번 부른 것처럼 만들어요. 과하면 흐릿해지고, 실제로 두 번 녹음해 좌우로 벌리는 게 가장 좋아요.</p>`)
    + card('울림 (모든 트랙이 함께 써요)', `${pick('bus.verb.type', '종류', [['plate', '플레이트 (밝은 보컬)'], ['room', '방'], ['hall', '홀'], ['church', '성당']])}${range('bus.verb.time', '길이', 0.2, 7, 0.1, (v) => `${v}초`)}${range('bus.verb.pre', '늦게 시작', 0, 150, 1, ms)}${range('bus.verb.damp', '밝기', 1500, 16000, 100, hz, true)}${range('bus.verb.low', '저음 길이', 0.1, 1.2, 0.05, share)}${range('bus.verb.cross', '저음과 고음의 경계', 150, 2000, 10, hz, true)}${range('bus.verb.dense', '촘촘함', 0, 100, 1, pct)}${range('bus.verb.cut', '로우컷', 20, 800, 5, hz, true)}${range('bus.verb.level', '전체 양', 0, 200, 1, pct)}`)
    + card('에코 (모든 트랙이 함께 써요)', `${pick('bus.echo.note', '간격', [['1/16', '16분음표'], ['1/8', '8분음표 (보컬 두껍게)'], ['1/8.', '점8분음표'], ['1/4', '4분음표'], ['1/4.', '점4분음표'], ['1/2', '2분음표'], ['ms', '직접 정하기']])}${range('bus.echo.ms', '직접 정한 간격', 20, 1500, 5, ms)}${range('bus.echo.feedback', '되풀이', 0, 85, 1, pct)}${range('bus.echo.cut', '로우컷', 20, 1200, 5, hz, true)}${range('bus.echo.air', '고음 더하기', -9, 9, 0.5, dB)}${range('bus.echo.duck', '노래할 때 누르기', 0, 24, 1, dB)}${range('bus.echo.level', '전체 양', 0, 200, 1, pct)}${check('bus.echo.pingpong', '좌우로 번갈아 (핑퐁)')}<p class="fine">노래할 때 누르기를 올리면 부르는 동안 에코가 숨고, 쉴 때만 들려요.</p>`),
  line: () => card('볼륨 자동으로 맞추기', `<label class="knob"><span>움직이는 폭</span><input type="range" id="rideRange" min="1" max="12" value="5"><output></output></label><label class="knob"><span>세기</span><input type="range" id="ridePower" min="10" max="100" value="60"><output></output></label><label class="chk"><input type="checkbox" id="rideFollow"> 다른 악기가 커지면 함께 키우기</label><div class="rows mt-2">${button('ride', '볼륨선 그리기', 'primary')}</div><p class="fine">컴프레서와 달리 순간의 강약은 그대로 두고, 손으로 페이더를 움직인 것처럼 천천히 맞춰요.</p>`)
    + card('보컬이 묻힐 때', `<div class="rows">${button('room', '가리는 악기 비켜 주기')}</div><p class="fine">보컬을 더 키우기 전에, 보컬이 나올 때 2~4.5kHz를 가리는 트랙을 찾아 그 대역만 조금 낮춰요.</p>`)
    + card('선 고치기', `<div class="rows">${[['vol', '볼륨'], ['pan', '좌우'], ['echo', '에코 양'], ['verb', '울림 양']].map(([v, l]) => button(`line-${v}`, `${l} 선 보기`)).join('')}</div><div class="rows mt-2">${button('line-clear', '보이는 선 지우기')}</div><p class="fine">선을 켜고 트랙 위를 누르면 점이 생겨요. 끌어서 옮기고, 두 번 누르면 지워져요. 에코 양을 쉬는 곳에서만 올리면 그 끝말에만 에코가 걸려요.</p>`),
  rec: () => card('녹음', `<label class="knob two"><span>마이크</span><select class="form-select form-select-sm" id="mixMic"><option value="">기본 마이크</option></select></label><label class="chk"><input type="checkbox" id="mixCount"> 한 마디 세고 시작하기</label><label class="knob"><span>밀림 보정</span><input type="range" id="mixShift" min="-200" max="300" step="1"><output></output></label><p class="fine">헤드폰을 끼고, 녹음할 트랙을 고른 뒤 빨간 버튼이나 R을 누르세요. 다른 트랙을 들으면서 부르면 그 자리에 녹음이 들어가요. 녹음이 반주보다 늦게 들리면 밀림 보정을 올리세요. 이미 녹음한 클립에는 영향이 없어요.</p>`),
};
const NEEDS_TRACK = ['vocal', 'tone', 'space', 'line'];

const scopeOf = (path) => (path.startsWith('bus.') ? song() : trackOf());
const read = (path) => path.split('.').reduce((o, k) => o?.[k], scopeOf(path));
const write = (path, v) => { const keys = path.split('.'), last = keys.pop(); keys.reduce((o, k) => o[k], scopeOf(path))[last] = v; };
const out = (el, text) => { const o = el.parentNode.querySelector('output'); if (o) o.textContent = text; };

export function paintPanel() {
  if (!song()) return;
  const t = trackOf(), body = $('#mixBody'), clips = pickedClips();
  $$('#mixTabs button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === S.tab));
  $('#mixTarget').textContent = S.tab === 'rec' ? '' : clips.length && ['clip', 'vocal'].includes(S.tab) ? `클립 ${clips.length}개` : t ? t.name : '';
  const empty = (S.tab === 'clip' && !clips.length && '클립을 누르면 여기서 자리, 크기, 빠르기를 고칠 수 있어요.') || (NEEDS_TRACK.includes(S.tab) && !t && '트랙을 먼저 골라 주세요.');
  const key = empty || S.tab;
  if (shown !== key) { shown = key; body.innerHTML = empty ? `<p class="fine p-3">${empty}</p>` : `<div class="mix-page ${S.tab}">${PAGES[S.tab]()}</div>`; body.scrollTop = 0; if (S.tab === 'rec') listMics(); if (!empty && S.tab === 'tone') initEq(); }
  if (!empty) fill(t, clips);
}
function fill(t, clips) {
  $$('#mixBody [data-p]').forEach((el) => {
    const v = read(el.dataset.p), f = FORMS[el.dataset.p] || {};
    if (el.type === 'checkbox') el.checked = v; else if (el.tagName === 'SELECT') el.value = v; else { if (document.activeElement !== el || !el.matches(':active')) el.value = f.log ? Math.log(v) : v; out(el, f.form ? f.form(v) : el.dataset.p.endsWith('db') ? dB(v) : pct(v)); }
  });
  if (S.tab === 'clip') {
    const c = clips[0], one = clips.length === 1, stretchBy = Math.round(100 / c.speed);
    const put = { at: fmt(c.at, 2), len: fmt(c.len, 2), fi: Math.round(c.fi * 100) / 100, fo: Math.round(c.fo * 100) / 100, gain: c.gain, stretch: stretchBy, key: c.key };
    $$('#mixBody [data-c]').forEach((el) => { const k = el.dataset.c; el.disabled = !one && ['at', 'len'].includes(k); if (document.activeElement !== el || el.type === 'range') el.value = put[k]; if (el.type === 'range') out(el, clipForm(k, put[k])); });
    $('#clipNote').textContent = one ? '클립 양쪽 끝을 끌면 길이가, 흰 점을 끌면 페이드가 바뀌어요.' : `고른 ${clips.length}개에 한꺼번에 적용돼요.`;
  }
  if (S.tab === 'vocal') {
    $$('#mixBody #vNoise,#mixBody #vBreath').forEach((el) => out(el, `${el.value}dB`));
    out($('#vEven'), pct($('#vEven').value));
    const list = [...new Set(vocal.targets().map((c) => c.src))].map((id) => song().sources[id]?.care || {});
    $$('[data-count]').forEach((el) => { const k = el.dataset.count, n = k === 'noise' ? list.filter((c) => c.noise).length : list.reduce((s, c) => s + (c[k]?.length || 0) + (k === 'pops' ? c.clicks?.length || 0 : 0), 0); el.textContent = !n ? '' : k === 'noise' ? `${list.find((c) => c.noise).noise.db}dB 줄이는 중` : `${n}곳`; });
  }
  if (S.tab === 'line') { out($('#rideRange'), `±${$('#rideRange').value}dB`); out($('#ridePower'), pct($('#ridePower').value)); }
  if (S.tab === 'tone') { paintPresets(t); drawEq(); }
  if (S.tab === 'rec') { $('#mixCount').checked = local('mixCount', '1') !== '0'; $('#mixShift').value = local('mixShift', '0'); out($('#mixShift'), ms($('#mixShift').value)); }
}
const clipForm = (k, v) => (k === 'gain' ? dB(v) : k === 'stretch' ? pct(v) : v ? `${v > 0 ? '+' : ''}${v}반음` : '원래 키');

function onClipInput(el, done) {
  const k = el.dataset.c, v = el.type === 'text' || !el.type || ['at', 'len'].includes(k) ? parseTime(el.value) : +el.value;
  if (v === null || !Number.isFinite(v)) return paintPanel();
  if (el.type === 'range') out(el, clipForm(k, v));
  if (k === 'gain') { patchPicked(() => ({ gain: v })); if (done) commit(); return null; }
  if (!done) return null;
  if (k === 'stretch' || k === 'key') {
    return remake('소리를 바꾸는 중', () => pickedClips().forEach((c) => { const speed = k === 'stretch' ? 100 / v : c.speed, r = c.speed / speed; Object.assign(c, { speed, key: k === 'key' ? v : c.key, s: c.s * r, len: c.len * r, fi: c.fi * r, fo: c.fo * r }); }));
  }
  if (k === 'at') { const c = pickedClips()[0]; hooks.move(v - c.at); } else if (k === 'len') hooks.resize(v); else { pickedClips().forEach((c) => Object.assign(c, fitFades({ ...c, [k]: Math.max(0, v) }))); commit(); }
  return null;
}

function paintPresets(t) {
  const sel = $('#mixPreset'), now = JSON.stringify([t.fx.eq, t.fx.lowcut]), name = t.preset || '';
  sel.innerHTML = `<option value="">고르기</option>${PRESETS.map((p) => `<option>${esc(p.name)}</option>`).join('')}${mine.length ? `<optgroup label="내 프리셋">${mine.map((p) => `<option>${esc(p.name)}</option>`).join('')}</optgroup>` : ''}`;
  sel.value = [...PRESETS, ...mine].some((p) => p.name === name) ? name : '';
  sel.dataset.now = now;
  $('#dropPreset').hidden = !mine.some((p) => p.name === name);
}
function usePreset(name) {
  const p = [...mine, ...PRESETS].find((x) => x.name === name), t = trackOf();
  if (!p) return;
  t.fx = withPreset(p.set); t.preset = name;
  if (Object.keys(p.set).length) vocal.fitLevels(t);
  commit();
}

const ACTS = {
  tune: () => hooks.studio('tune'), wave: () => hooks.studio('wave'),
  tidy: vocal.tidyAll,
  noise: () => vocal.noise(+$('#vNoise').value), 'noise-range': () => (S.range ? vocal.noise(+$('#vNoise').value, S.range) : toast('위쪽 시간 눈금을 끌어 잡음만 들리는 곳을 골라 주세요.')), 'noise-off': () => vocal.noise(0),
  breath: () => vocal.breaths(+$('#vBreath').value), 'breath-range': () => vocal.mark('breaths', S.range), 'breath-off': () => vocal.breaths(0),
  pop: () => vocal.pops(true), 'pop-range': () => vocal.mark('pops', S.range), 'pop-off': () => vocal.pops(false),
  phrases: vocal.phrases, even: () => vocal.even($('#vEven').value / 100),
  fit: () => { if (vocal.fitLevels(trackOf())) { commit(); toast('이 트랙의 크기를 재서 문턱값을 맞췄어요.'); } else toast('이 트랙에는 소리가 없어요.'); },
  'keep-preset': async () => { const name = await ask({ title: '내 프리셋으로 저장', value: '내 보컬', ok: '저장' }); if (!name) return; const { bands, on } = trackOf().fx.eq; mine = [...mine.filter((p) => p.name !== name), { name, set: structuredClone({ ...trackOf().fx, eq: { bands, on } }) }]; await store.setKv('mixPresets', mine); trackOf().preset = name; commit({ quiet: true }); toast('저장했어요. 다른 트랙이나 작업에서도 고를 수 있어요.'); },
  'drop-preset': async () => { mine = mine.filter((p) => p.name !== trackOf().preset); await store.setKv('mixPresets', mine); repaint(); },
  ride: () => { vocal.rideLine(trackOf(), { range: +$('#rideRange').value, power: $('#ridePower').value / 100, follow: $('#rideFollow').checked }); hooks.showLine('vol'); },
  room: () => vocal.makeRoom(trackOf()),
  'line-clear': () => { if (!view.line) return toast('지울 선을 먼저 켜 주세요.'); delete trackOf().auto[view.line]; return commit(); },
  ...Object.fromEntries(['vol', 'pan', 'echo', 'verb'].map((v) => [`line-${v}`, () => hooks.showLine(v)])),
};

async function listMics() {
  const list = (await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) || []).filter((d) => d.kind === 'audioinput' && d.deviceId && d.label);
  if (!$('#mixMic')) return;
  $('#mixMic').innerHTML = `<option value="">기본 마이크</option>${list.map((d) => `<option value="${esc(d.deviceId)}">${esc(d.label)}</option>`).join('')}`;
  $('#mixMic').value = local('mixMic', '');
}

// 이퀄라이저 곡선
const LOW = 20, HIGH = 20000, TALL = 18;
let probe = null;
const eqX = (f, w) => (Math.log(f / LOW) / Math.log(HIGH / LOW)) * w, eqF = (x, w) => LOW * (HIGH / LOW) ** (x / w), eqY = (g, h) => h / 2 - (g / TALL) * (h / 2 - 8);
function drawEq() {
  const canvas = $('#mixEq'), t = trackOf();
  if (!canvas || !t) return;
  const r = Math.min(2, devicePixelRatio || 1), w = canvas.clientWidth, h = canvas.clientHeight, g = canvas.getContext('2d');
  if (canvas.width !== Math.round(w * r)) { canvas.width = Math.round(w * r); canvas.height = Math.round(h * r); }
  g.setTransform(r, 0, 0, r, 0, 0);
  g.fillStyle = '#0f1113'; g.fillRect(0, 0, w, h);
  g.font = '12px Pretendard,sans-serif';
  for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { g.fillStyle = '#262b30'; g.fillRect(eqX(f, w), 0, 1, h); g.fillStyle = '#8b939c'; g.fillText(f >= 1000 ? `${f / 1000}k` : f, eqX(f, w) + 3, h - 5); }
  for (const v of [-12, 0, 12]) { g.fillStyle = v ? '#262b30' : '#4a525a'; g.fillRect(0, eqY(v, h), w, 1); g.fillStyle = '#8b939c'; g.fillText(`${v}`, 4, eqY(v, h) - 3); }
  const bins = new Float32Array(512), { rate } = song();
  if (spectrumOf(t.id, bins)) { g.fillStyle = '#3f7fd655'; g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += 2) { const v = bins[Math.min(511, Math.round((eqF(x, w) / (rate / 2)) * 512))]; g.lineTo(x, h - clamp((v + 105) / 85, 0, 1) * h); } g.lineTo(w, h); g.fill(); }
  probe ??= new OfflineAudioContext(1, 1, 48000);
  const n = Math.max(2, Math.floor(w / 2)), at = Float32Array.from({ length: n }, (_, i) => eqF((i / (n - 1)) * w, w)), mag = new Float32Array(n), phase = new Float32Array(n), total = new Float32Array(n), { eq, lowcut } = t.fx;
  eq.bands.forEach((b, i) => { new BiquadFilterNode(probe, { type: EQ_TYPES[i], frequency: b.f, gain: b.g, Q: b.q }).getFrequencyResponse(at, mag, phase); mag.forEach((v, k) => { total[k] += 20 * Math.log10(v); }); });
  if (lowcut.on) at.forEach((f, k) => { total[k] -= 10 * Math.log10(1 + (lowcut.f / f) ** (lowcut.slope / 3)); });
  g.strokeStyle = eq.on ? '#f1f6cf' : '#6b727a'; g.lineWidth = 2; g.beginPath(); total.forEach((v, k) => g.lineTo((k / (n - 1)) * w, eqY(clamp(v, -TALL * 1.2, TALL * 1.2), h))); g.stroke(); g.lineWidth = 1;
  eq.bands.forEach((b, i) => { g.fillStyle = drag === i ? '#fff' : '#5b95ef'; g.beginPath(); g.arc(eqX(b.f, w), eqY(b.g, h), 8, 0, 7); g.fill(); g.fillStyle = drag === i ? '#10151b' : '#fff'; g.font = '600 12px Pretendard,sans-serif'; g.fillText(i + 1, eqX(b.f, w) - 3.5, eqY(b.g, h) + 4); });
}
let drag = null;
function initEq() {
  const el = $('#mixEq'), bands = () => trackOf().fx.eq.bands;
  const say = (i) => { const b = bands()[i]; $('#eqNow').textContent = `${i + 1}번 ${hz(b.f)}, ${dB(b.g)}, 좁기 ${b.q}`; };
  const near = (e) => { const r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; let best = null, far = 26; bands().forEach((b, i) => { const d = Math.hypot(eqX(b.f, r.width) - x, eqY(b.g, r.height) - y); if (d < far) { far = d; best = i; } }); return best; };
  el.onpointerdown = (e) => { drag = near(e); if (drag === null) return; el.setPointerCapture(e.pointerId); e.preventDefault(); say(drag); drawEq(); };
  el.onpointermove = (e) => {
    if (drag === null) { el.style.cursor = near(e) === null ? 'default' : 'grab'; return; }
    const r = el.getBoundingClientRect(), b = bands()[drag];
    b.f = Math.round(clamp(eqF(e.clientX - r.left, r.width), 25, 18000)); b.g = Math.round(clamp(((r.height / 2 - (e.clientY - r.top)) / (r.height / 2 - 8)) * TALL, -TALL, TALL) * 2) / 2;
    trackOf().fx.eq.on = true;
    syncDesk(); say(drag); drawEq();
  };
  el.onpointerup = el.onpointercancel = () => { if (drag === null) return; drag = null; commit({ quiet: true }); };
  el.ondblclick = (e) => { const i = near(e); if (i !== null) { bands()[i].g = 0; syncDesk(); commit({ quiet: true }); } };
  el.onwheel = (e) => { const i = near(e); if (i === null) return; e.preventDefault(); const b = bands()[i]; b.q = Math.round(clamp(b.q * Math.exp(-e.deltaY * 0.002), 0.3, 10) * 100) / 100; syncDesk(); say(i); drawEq(); clearTimeout(el.later); el.later = setTimeout(() => commit({ quiet: true }), 400); };
}
export function livePanel() { // 재생하는 동안 줄어드는 양과 주파수 분포를 움직인다.
  const m = S.track && meterOf(S.track);
  $$('#mixBody [data-cut] i').forEach((el) => { el.style.transform = `scaleX(${Math.min(1, (m?.cut[el.parentNode.dataset.cut] || 0) / 15)})`; });
  if (S.tab === 'tone' && drag === null && mixer.playing) drawEq();
}

export async function initPanel(h) {
  hooks = h;
  const body = $('#mixBody');
  $('#mixTabs').onclick = (e) => { if (e.target.dataset.v) { S.tab = e.target.dataset.v; $('#mixPanel').classList.remove('folded'); $('#mixFold').textContent = '접기'; paintPanel(); hooks.resized(); } };
  $('#mixFold').onclick = () => { const on = $('#mixPanel').classList.toggle('folded'); $('#mixFold').textContent = on ? '펼치기' : '접기'; hooks.resized(); };
  const put = (el) => {
    const path = el.dataset.p, f = FORMS[path] || {};
    let v = el.type === 'checkbox' ? el.checked : el.tagName === 'SELECT' ? (/^\d+$/.test(el.value) ? +el.value : el.value) : +el.value;
    if (f.log) { v = Math.exp(v); v = v > 1000 ? Math.round(v / 10) * 10 : Math.round(v); }
    write(path, v);
    if (path === 'bus.verb.type') Object.assign(song().bus.verb, VERBS[v]);
    if (path === 'bus.echo.ms') song().bus.echo.note = 'ms';
    if (el.type === 'range') out(el, f.form ? f.form(v) : path.endsWith('db') ? dB(v) : pct(v));
  };
  let wait = 0;
  body.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.c && el.type === 'range') return onClipInput(el, false);
    if (el.dataset.p && el.type === 'range') { put(el); if (el.dataset.p.startsWith('bus.verb')) { clearTimeout(wait); wait = setTimeout(syncDesk, 120); } else syncDesk(); if (S.tab === 'tone') drawEq(); return null; }
    if (el.id && el.type === 'range') { if (el.id === 'mixShift') { try { localStorage.setItem('mixShift', el.value); } catch { /* 저장이 막힌 창 */ } } fill(trackOf(), pickedClips()); }
    return null;
  });
  body.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.c) return onClipInput(el, true);
    if (el.dataset.p) { put(el); syncDesk(); return commit({ quiet: true }); }
    if (el.id === 'mixPreset') return usePreset(el.value);
    try { if (el.id === 'mixMic') localStorage.setItem('mixMic', el.value); if (el.id === 'mixCount') localStorage.setItem('mixCount', el.checked ? '1' : '0'); } catch { /* 저장이 막힌 창 */ }
    return null;
  });
  body.addEventListener('click', (e) => { const name = e.target.closest('[data-do]')?.dataset.do; if (name && !mixer.busy && !mixer.recording) ACTS[name](); });
}
export const loadPresets = async () => { mine = (await store.getKv('mixPresets')) || []; shown = ''; };
