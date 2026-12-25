// 소리의 크기를 다루는 장치들. 재생할 때와 파일로 만들 때 같은 코드가 돌아서 들리는 그대로 저장된다.
const lin = (db) => 10 ** (db / 20);
const dB = (v) => 20 * Math.log10(v < 1e-7 ? 1e-7 : v);
const glide = (ms) => Math.exp(-1 / Math.max(1, (ms / 1000) * sampleRate));

// 한 채널짜리 2차 필터
class Filter {
  constructor() { this.x1 = this.x2 = this.y1 = this.y2 = 0; }
  set(type, f, q) {
    const w = (2 * Math.PI * Math.min(f, sampleRate * 0.45)) / sampleRate, a = Math.sin(w) / (2 * q), c = Math.cos(w), n = 1 + a;
    const b = type === 'high' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [a, 0, -a];
    [this.b0, this.b1, this.b2, this.a1, this.a2] = [b[0] / n, b[1] / n, b[2] / n, (-2 * c) / n, (1 - a) / n];
    return this;
  }
  run(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = Math.abs(y) < 1e-20 ? 0 : y;
    return this.y1;
  }
}

// 각 단계는 왼쪽과 오른쪽을 묶어서 같은 만큼 줄인다. 따로 줄이면 소리의 위치가 흔들린다.
const STAGES = {
  // 익스팬더: 정한 크기보다 작은 소리를 더 작게
  gate: () => {
    let env = 0, g = 0, p, fall, open, close;
    return {
      set(v) { p = v; fall = glide(60); open = glide(3); close = glide(140); },
      run(f) {
        const x = Math.max(Math.abs(f[0]), Math.abs(f[1]));
        env = x > env ? x : env * fall;
        const over = p.th - dB(env), want = over > 0 ? -Math.min(60, over * (p.ratio - 1)) : 0, k = want > g ? open : close;
        g = want + (g - want) * k;
        if (g < -0.001) { const m = lin(g); f[0] *= m; f[1] *= m; }
        return -g;
      },
    };
  },
  // 디에서: 높은 소리만 떼어, 목소리 크기에 비해 튀는 만큼 줄인다
  deess: () => {
    const cut = [new Filter(), new Filter()];
    let env = 0, voice = 0, g = 0, p, a, r, slow;
    return {
      set(v) { p = v; cut.forEach((c) => c.set('high', v.f, 0.707)); a = glide(1); r = glide(45); slow = glide(350); },
      run(f) {
        const h0 = cut[0].run(f[0]), h1 = cut[1].run(f[1]);
        const x = Math.max(Math.abs(h0), Math.abs(h1)), y = Math.max(Math.abs(f[0]), Math.abs(f[1]));
        env = x > env ? x : env * r;
        voice = y > voice ? y + (voice - y) * a : y + (voice - y) * slow;
        const over = env < 0.0005 ? 0 : dB(env) - dB(voice) + 2 + p.sens * 0.24, want = over > 0 ? -Math.min(p.db, over) : 0;
        g = want + (g - want) * (want < g ? a : r);
        const m = 1 - lin(g);
        if (p.listen) { f[0] = h0 * m; f[1] = h1 * m; } else if (m > 1e-5) { f[0] -= h0 * m; f[1] -= h1 * m; }
        return -g;
      },
    };
  },
  // 다이나믹 이큐: 고른 대역이 정한 크기를 넘을 때만 줄인다
  dyn: () => {
    const band = [new Filter(), new Filter()];
    let env = 0, g = 0, p, a, r;
    return {
      set(v) { p = v; band.forEach((b) => b.set('band', v.f, v.q)); a = glide(8); r = glide(120); },
      run(f) {
        const h0 = band[0].run(f[0]), h1 = band[1].run(f[1]), x = Math.max(Math.abs(h0), Math.abs(h1));
        env = x > env ? x : env * r;
        const over = dB(env) - p.th, want = over > 0 ? -Math.min(p.db, over * 0.75) : 0;
        g = want + (g - want) * (want < g ? a : r);
        const m = 1 - lin(g);
        if (m > 1e-5) { f[0] -= h0 * m; f[1] -= h1 * m; }
        return -g;
      },
    };
  },
  // 튀는 피크만 빠르게 잡는 리미터
  limit: () => {
    let g = 0, p, a, r;
    return {
      set(v) { p = v; a = glide(0.4); r = glide(70); },
      run(f) {
        const over = dB(Math.max(Math.abs(f[0]), Math.abs(f[1]))) - p.th, want = over > 0 ? -over : 0;
        g = want + (g - want) * (want < g ? a : r);
        if (g < -0.001) { const m = lin(g); f[0] *= m; f[1] *= m; }
        return -g;
      },
    };
  },
  // 컴프레서. mix를 낮추면 누르지 않은 소리와 섞는 병렬 컴프레션이 된다
  comp: () => {
    let power = 0, g = 0, p, a, r, body, make, wet;
    return {
      set(v) { p = v; a = glide(v.attack); r = glide(v.release); body = glide(8); make = lin(v.gain); wet = v.mix / 100; },
      run(f) {
        power = Math.max(f[0] * f[0], f[1] * f[1]) * (1 - body) + power * body;
        const over = 10 * Math.log10(power < 1e-14 ? 1e-14 : power) - p.th, KNEE = 6;
        const past = over <= -KNEE / 2 ? 0 : over >= KNEE / 2 ? over : (over + KNEE / 2) ** 2 / (2 * KNEE);
        const want = -past * (1 - 1 / p.ratio);
        g = want + (g - want) * (want < g ? a : r);
        const m = 1 - wet + wet * lin(g) * make;
        f[0] *= m; f[1] *= m;
        return -g;
      },
    };
  },
};

class Unit extends AudioWorkletProcessor {
  constructor({ processorOptions: o }) {
    super();
    this.alive = true;
    this.port.onmessage = ({ data }) => { if (data === 'end') this.alive = false; else this.set(data); };
    this.start(o);
    this.set(o.p);
  }
}
const pair = (list) => [list[0], list[1] || list[0]];

registerProcessor('sd-dynamics', class extends Unit {
  start(o) { this.names = o.stages; this.stages = o.stages.map((n) => STAGES[n]()); this.live = o.live; this.top = o.stages.map(() => 0); this.count = 0; }
  set(p) { this.stages.forEach((s, i) => s.set(p[this.names[i]])); }
  process([input], [out]) {
    if (!input.length) return this.alive;
    const [l, r] = pair(input), f = [0, 0], { stages, top } = this;
    for (let i = 0; i < l.length; i++) {
      f[0] = l[i]; f[1] = r[i];
      for (let s = 0; s < stages.length; s++) { const cut = stages[s].run(f); if (cut > top[s]) top[s] = cut; }
      out[0][i] = f[0]; out[1][i] = f[1];
    }
    if (this.live && ++this.count % 12 === 0) { this.port.postMessage(Object.fromEntries(this.names.map((n, i) => [n, top[i]]))); top.fill(0); }
    return this.alive;
  }
});

// 스테레오 폭: 음정과 박자가 아주 조금씩 다른 소리 두 개를 만들어 좌우로 벌린다. 두 번 부른 것 같은 효과다.
registerProcessor('sd-double', class extends Unit {
  start() { this.size = 16384; this.ring = new Float32Array(this.size); this.at = 0; this.time = 0; }
  set(p) { this.p = p; }
  read(delay) {
    const x = this.at - delay * sampleRate, i = Math.floor(x), t = x - i, m = this.size - 1, d = this.ring;
    const a = d[(i - 1) & m], b = d[i & m], c = d[(i + 1) & m], e = d[(i + 2) & m];
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - e + t * (3 * (b - c) + e - a)));
  }
  process([input], [out]) {
    if (!input.length) return this.alive;
    const [l, r] = pair(input), { amount, cents, time } = this.p, level = (amount / 100) * 0.9, base = time / 1000, bend = cents / 1731;
    const sway = (t, seed) => 0.62 * Math.sin(2 * Math.PI * 0.53 * t + seed) / (2 * Math.PI * 0.53) + 0.38 * Math.sin(2 * Math.PI * 1.27 * t + seed * 2.3) / (2 * Math.PI * 1.27);
    for (let i = 0; i < l.length; i++) {
      this.ring[this.at & (this.size - 1)] = (l[i] + r[i]) / 2;
      const t = this.time++ / sampleRate;
      out[0][i] = l[i] + level * this.read(base + 0.004 + bend * sway(t, 0.4));
      out[1][i] = r[i] + level * this.read(base * 1.45 + 0.004 + bend * sway(t, 3.1));
      this.at++;
    }
    return this.alive;
  }
});

// 덕킹: 두 번째 입력(원래 소리)이 나는 동안 첫 번째 입력(에코)을 누른다.
registerProcessor('sd-duck', class extends Unit {
  start() { this.env = 0; this.g = 0; }
  set(p) { this.p = p; this.a = glide(15); this.r = glide(260); this.fall = glide(90); }
  process([input, key], [out]) {
    if (!input.length) return this.alive;
    const [l, r] = pair(input), [k0, k1] = key.length ? pair(key) : [null, null];
    for (let i = 0; i < l.length; i++) {
      const x = k0 ? Math.max(Math.abs(k0[i]), Math.abs(k1[i])) : 0;
      this.env = x > this.env ? x : this.env * this.fall;
      const want = -this.p.db * Math.max(0, Math.min(1, (dB(this.env) + 45) / 20));
      this.g = want + (this.g - want) * (want < this.g ? this.a : this.r);
      const m = lin(this.g);
      out[0][i] = l[i] * m; out[1][i] = r[i] * m;
    }
    return this.alive;
  }
});

// 마지막에 넘치는 소리를 막는 리미터. 5ms 앞을 미리 보고 부드럽게 줄이며, 넘치지 않으면 샘플을 그대로 내보낸다.
registerProcessor('sd-ceiling', class extends Unit {
  start() {
    this.n = Math.round(sampleRate * 0.005);
    this.ring = [new Float32Array(this.n), new Float32Array(this.n)];
    this.need = new Float32Array(this.n).fill(1); this.held = new Float32Array(this.n).fill(1);
    this.at = 0; this.sum = this.n; this.back = 1; this.least = 1; this.old = 0;
  }
  set(p) { this.top = lin(p.top); this.r = glide(120); }
  process([input], [out]) {
    if (!input.length) return this.alive;
    const [l, r] = pair(input), { n, ring, need, held } = this;
    for (let i = 0; i < l.length; i++) {
      const at = this.at, x = Math.max(Math.abs(l[i]), Math.abs(r[i]));
      need[at] = x > this.top ? this.top / x : 1;
      if (need[at] <= this.least) { this.least = need[at]; this.old = 0; } else if (++this.old >= n) { // 가장 작은 값이 창을 벗어나면 다시 찾는다.
        this.least = 1; this.old = 0;
        for (let k = 0; k < n; k++) { const j = (at - k + n) % n; if (need[j] < this.least) { this.least = need[j]; this.old = k; } }
      }
      this.back = this.least < this.back ? this.least : Math.min(1, this.least + (this.back - this.least) * this.r + 1e-9);
      this.sum += this.back - held[at]; held[at] = this.back;
      const g = this.back === 1 && this.sum > n - 1e-6 ? 1 : Math.min(1, this.sum / n);
      out[0][i] = ring[0][at] * g; out[1][i] = ring[1][at] * g;
      ring[0][at] = l[i]; ring[1][at] = r[i];
      this.at = (at + 1) % n;
    }
    return this.alive;
  }
});

// 녹음: 마이크 소리를 압축 없이 그대로 넘긴다.
registerProcessor('sd-capture', class extends AudioWorkletProcessor {
  constructor() { super(); this.alive = true; this.port.onmessage = () => { this.alive = false; }; }
  process([input]) {
    if (input.length) this.port.postMessage({ frame: currentFrame, data: input.map((c) => c.slice()) });
    return this.alive;
  }
});
