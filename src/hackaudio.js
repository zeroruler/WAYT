'use strict';
// OMEN 해킹(궁) 소리. 시뮬레이션과 무관한 연출 (main.js 가 OMEN 이 'glitch' 상태인 동안 start → 끝나면 stop).
//   1) 배경음악이 테이프 멈추듯 축 늘어지며 꺼짐
//   2) 방금 흐르던 부분이 거꾸로, 뚝뚝 끊기며(같은 조각 반복), 거칠게 깨져서(비트 깎기) 흐름 + 링 변조로 일그러짐
//   3) 밑에는 낮게 짓눌린 톱니파 웅웅거림이 점점 가라앉음, 데이터 깨지는 지직 소리
// 배경음악 파일을 Web Audio 로 풀어 두어야(prepare) 1·2 가 된다. 못 풀었으면 3 만 (배경음악은 그동안 멈춤: bgm.setHold)
const HACK_AUDIO = {
  sampleRate: 22050, // 풀어 둔 곡의 표본율 (낮춰서 메모리 절약: 2분 곡 ≈ 21MB)
  volume: 0.5,
  back: 2.2,         // 거꾸로 틀 길이 (초, 지금 재생 위치에서 뒤로)
  tapeStop: 0.3,     // 전체 시간 중 테이프 멈춤 비율
};

function hackDistortion(k) {
  const n = 1024, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i * 2) / n - 1; curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x)); }
  return curve;
}

// buf 의 [at - len, at] 을 거꾸로, 조각 단위로 끊고(가끔 같은 조각 반복) 비트를 깎은 새 버퍼
function hackReverse(ctx, buf, at, len) {
  const sr = buf.sampleRate, chs = buf.numberOfChannels;
  let end = Math.floor(Math.min(at, buf.duration) * sr), start = end - Math.floor(len * sr);
  if (start < 0) { start = 0; end = Math.min(buf.length, Math.floor(len * sr)); }
  const n = end - start;
  if (n <= 0) return null;
  // 조각 순서: 뒤에서 앞으로 가며, 35% 확률로 방금 조각을 한 번 더 (끊기는 느낌)
  const segs = [];
  let pos = end, total = 0;
  while (pos > start && total < n) {
    const sl = Math.floor(sr * (0.05 + Math.random() * 0.09));
    const s = Math.max(start, pos - sl);
    segs.push([s, pos]); total += pos - s;
    if (Math.random() < 0.35 && total < n) { segs.push([s, pos]); total += pos - s; }
    pos = s;
  }
  const out = ctx.createBuffer(chs, total, sr);
  const levels = 20, hold = 3; // 비트 깎기: 20단계로 뭉개고 3표본씩 같은 값
  for (let c = 0; c < chs; c++) {
    const src = buf.getChannelData(c), dst = out.getChannelData(c);
    let o = 0, last = 0;
    for (const [s, e] of segs) {
      for (let i = e - 1; i >= s; i--, o++) { // 거꾸로
        if (o % hold === 0) last = Math.round(src[i] * levels) / levels;
        dst[o] = last;
      }
    }
  }
  return out;
}

// fetchBuffer(src): 파일을 ArrayBuffer 로 주는 Promise
function createHackAudio({ fetchBuffer }) {
  let ctx = null, master = null, live = [];
  const cache = { src: null, buf: null, loading: null };

  function context() {
    if (ctx) return ctx;
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return null;
    try { ctx = new AC({ sampleRate: HACK_AUDIO.sampleRate }); } catch (e) { ctx = new AC(); }
    master = ctx.createGain();
    master.gain.value = HACK_AUDIO.volume;
    master.connect(ctx.destination);
    return ctx;
  }
  const keep = (node) => { live.push(node); return node; };

  return {
    // 이 곡을 미리 풀어 둔다 (OMEN 대전의 지금 라운드 곡). 다른 곡을 풀면 이전 곡은 버린다
    prepare(src) {
      if (!src || cache.src === src) return;
      const c = context();
      if (!c) return;
      cache.src = src; cache.buf = null;
      const p = cache.loading = fetchBuffer(src)
        .then((ab) => new Promise((res, rej) => c.decodeAudioData(ab, res, rej)))
        .then((buf) => { if (cache.loading === p) cache.buf = buf; }, () => {});
    },

    get active() { return live.length > 0; },

    // dur 초 동안. at: 배경음악의 지금 재생 위치(초), src: 그 곡
    start(dur, at, src) {
      const c = context();
      if (!c) return;
      if (c.state === 'suspended') c.resume();
      this.stop();
      const now = c.currentTime + 0.01, end = now + dur;
      const out = keep(c.createGain());
      out.gain.setValueAtTime(0, now);
      out.gain.linearRampToValueAtTime(1, now + 0.03);
      out.gain.setValueAtTime(1, end - 0.15);
      out.gain.linearRampToValueAtTime(0, end);
      out.connect(master);

      const buf = cache.src === src ? cache.buf : null;
      if (buf) {
        // 1) 테이프 멈춤: 지금 위치에서 앞으로 흐르다 축 늘어짐
        const tStop = now + dur * HACK_AUDIO.tapeStop;
        const s1 = keep(c.createBufferSource());
        s1.buffer = buf;
        s1.playbackRate.setValueAtTime(1, now);
        s1.playbackRate.exponentialRampToValueAtTime(0.1, tStop);
        const g1 = c.createGain();
        g1.gain.setValueAtTime(1, now);
        g1.gain.setValueAtTime(1, tStop - 0.06);
        g1.gain.linearRampToValueAtTime(0, tStop);
        s1.connect(g1).connect(out);
        s1.start(now, Math.max(0, Math.min(at, buf.duration - 0.2)));
        s1.stop(tStop + 0.02);
        // 2) 거꾸로 + 끊김 + 깨짐, 점점 느려짐. 링 변조(38Hz)를 섞어 쇳소리처럼 일그러짐
        const rev = hackReverse(c, buf, at, HACK_AUDIO.back);
        if (rev) {
          const s2 = keep(c.createBufferSource());
          s2.buffer = rev;
          s2.playbackRate.setValueAtTime(0.9, tStop);
          s2.playbackRate.linearRampToValueAtTime(0.55, end);
          const ring = c.createGain(); ring.gain.value = 0;
          const lfo = keep(c.createOscillator()); lfo.frequency.value = 38;
          lfo.connect(ring.gain);
          const dry = c.createGain(); dry.gain.value = 0.5;
          s2.connect(ring).connect(out);
          s2.connect(dry).connect(out);
          s2.start(tStop); s2.stop(end);
          lfo.start(now); lfo.stop(end);
        }
      }
      // 3) 짓눌린 웅웅거림: 낮은 톱니파 셋이 일그러지며 가라앉음
      const shaper = c.createWaveShaper(); shaper.curve = hackDistortion(40);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass';
      lp.frequency.setValueAtTime(260, now);
      lp.frequency.exponentialRampToValueAtTime(1200, now + dur * 0.5);
      lp.frequency.exponentialRampToValueAtTime(180, end);
      const dg = c.createGain();
      dg.gain.setValueAtTime(0.0001, now);
      dg.gain.exponentialRampToValueAtTime(buf ? 0.22 : 0.45, now + 0.2);
      shaper.connect(lp).connect(dg).connect(out);
      for (const f of [41.2, 43.7, 87.3]) {
        const o = keep(c.createOscillator());
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(f, now);
        o.frequency.exponentialRampToValueAtTime(f * 0.6, end);
        o.connect(shaper);
        o.start(now); o.stop(end);
      }
      // 4) 데이터 깨지는 지직: 잡음을 불규칙하게 끊어서
      const nb = c.createBuffer(1, Math.floor(c.sampleRate * dur), c.sampleRate), nd = nb.getChannelData(0);
      let on = false, left = 0;
      for (let i = 0; i < nd.length; i++) {
        if (--left <= 0) { on = Math.random() < 0.4; left = Math.floor(c.sampleRate * (0.01 + Math.random() * 0.06)); }
        nd[i] = on ? (Math.random() * 2 - 1) * 0.5 : 0;
      }
      const ns = keep(c.createBufferSource()); ns.buffer = nb;
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2500;
      const ng = c.createGain(); ng.gain.value = 0.12;
      ns.connect(hp).connect(ng).connect(out);
      ns.start(now);
    },

    stop() {
      for (const n of live) {
        try { if (n.stop) n.stop(); } catch (e) { /* 이미 멈춤 */ }
        try { n.disconnect(); } catch (e) { /* 이미 끊김 */ }
      }
      live = [];
    },
  };
}
