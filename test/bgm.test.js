'use strict';
// node test/bgm.test.js — 배경음악 선택·재생 규칙과 화면 전환(픽셀 페이드) 검증.
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

function load() {
  const ctx = vm.createContext({ console });
  for (const f of ['bgm', 'sfx', 'transition', 'hackaudio']) {
    const file = path.join(__dirname, '..', 'src', f + '.js');
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
  }
  return vm.runInContext('({ BGM, roundTrack, sceneTrack, matchTracks, executionDuck, createBgm, SFX, createClickSound, createMuteSwitch, TRANSITION, createTransition, pixelCovered, hackReverse, createHackAudio })', ctx);
}
const G = load();
const same = (a, b) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b); // vm 안 배열은 프로토타입이 달라 JSON 으로 비교

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// ---------- 어떤 곡을 틀지 ----------

test('네 곡 파일이 실제로 있다', () => {
  same(Object.keys(G.BGM.tracks).sort(), ['final', 'forest', 'lobby', 'pixel']);
  for (const t of Object.values(G.BGM.tracks)) assert.ok(fs.existsSync(path.join(__dirname, '..', t.src)), t.src);
});

test('1·2라운드는 두 라운드 곡을 한 번씩, 순서는 대전마다 다를 수 있다', () => {
  const firsts = new Set();
  for (let seed = 0; seed < 200; seed++) {
    const a = G.roundTrack(1, seed), b = G.roundTrack(2, seed);
    same([a, b].sort(), ['forest', 'pixel']);
    firsts.add(a);
  }
  assert.strictEqual(firsts.size, 2);
});

test('3라운드는 항상 마지막 곡, 무승부로 늘어난 라운드도 마지막 곡', () => {
  for (const seed of [0, 1, 7, 123456, 4294967295]) for (const round of [3, 4, 6]) assert.strictEqual(G.roundTrack(round, seed), 'final');
});

test('같은 시드면 같은 순서 (온라인 대전에서 두 사람이 같은 곡)', () => {
  for (const seed of [3, 99, 2 ** 31]) assert.strictEqual(G.roundTrack(1, seed), G.roundTrack(1, seed));
  same(G.matchTracks(5), [G.roundTrack(1, 5), G.roundTrack(2, 5), 'final']);
});

test('화면별 곡: 메뉴는 로비 곡, VS 는 1라운드 곡, 대전은 지금 라운드 곡', () => {
  for (const s of ['title', 'pvp', 'host', 'join', 'select']) assert.strictEqual(G.sceneTrack(s, 2, 11), 'lobby');
  assert.strictEqual(G.sceneTrack('versus', 3, 11), G.roundTrack(1, 11)); // 지난 판의 라운드 번호는 무시
  assert.strictEqual(G.sceneTrack('game', 2, 11), G.roundTrack(2, 11));
  assert.strictEqual(G.sceneTrack('game', 3, 11), 'final');
});

test('처형: 평소 음량 그대로, 영상이 들리는 동안(0.2초 전 미리 재생부터)만 끔', () => {
  const E = { motion: 144, fadeOut: 24, video: 423 }; // 영상 구간 168 ~ 591, 소리는 156 부터
  for (const t of [0, 60, 137]) assert.strictEqual(G.executionDuck(t, E), 1, 't=' + t);
  for (const t of [156, 168, 400, 590]) assert.strictEqual(G.executionDuck(t, E), 0, 't=' + t);
  for (const t of [591, 700]) assert.strictEqual(G.executionDuck(t, E), 1, 't=' + t);
  // 영상 소리가 나기 시작할 때(156)는 이미 다 꺼져 있도록 평소 음량에서 줄이는 시간만큼 먼저 시작
  const framesToZero = Math.ceil(G.BGM.fadeOut / (1000 / 60));
  assert.strictEqual(G.executionDuck(156 - framesToZero, E), 0);
});

// ---------- 재생기 ----------

function fakeAudio() {
  return {
    src: '', volume: 1, currentTime: 0, paused: true, loop: false, plays: 0, allow: true,
    play() { if (!this.allow) return Promise.reject(new Error('blocked')); this.paused = false; this.plays++; return Promise.resolve(); },
    pause() { this.paused = true; },
  };
}
const player = (load) => { const audio = fakeAudio(); return { audio, bgm: G.createBgm({ audio, load: load || (() => new Promise(() => {})) }) }; };
const tick = (bgm, ms, want, duck) => { for (let t = 0; t < ms; t += 16) bgm.update(16, want, duck); };

test('곡을 틀면 반복재생하고 정해 둔 작은 음량까지 올라간다', () => {
  const { audio, bgm } = player();
  tick(bgm, 1000, 'lobby');
  assert.strictEqual(audio.src, G.BGM.tracks.lobby.src);
  assert.strictEqual(audio.loop, true);
  assert.strictEqual(audio.paused, false);
  assert.ok(Math.abs(audio.volume - G.BGM.volume * G.BGM.tracks.lobby.gain) < 1e-6);
  assert.ok(G.BGM.volume <= 0.35, '너무 크지 않게');
});

test('같은 곡을 계속 원하면 다시 시작하지 않는다', () => {
  const { audio, bgm } = player();
  tick(bgm, 500, 'lobby');
  audio.currentTime = 30;
  tick(bgm, 500, 'lobby');
  assert.strictEqual(audio.currentTime, 30);
  assert.strictEqual(audio.plays, 1);
});

test('전환 중(null)에는 줄이며 멈추고, 끝나면 처음부터 새로 재생', () => {
  const { audio, bgm } = player();
  tick(bgm, 500, 'lobby');
  audio.currentTime = 30;
  bgm.update(16, null);
  assert.ok(!audio.paused && audio.volume < G.BGM.volume, '바로 끊지 않고 줄인다');
  tick(bgm, G.TRANSITION.outMs, null);
  assert.strictEqual(audio.paused, true, '페이드 아웃이 끝나기 전에 멈춤');
  tick(bgm, 300, 'lobby');
  assert.strictEqual(audio.paused, false);
  assert.strictEqual(audio.currentTime, 0);
});

test('OMEN 해킹 동안 배경음악을 멈추고(키를 눌러도 안 켜짐), 풀면 멈춘 자리부터 이어서', () => {
  const { audio, bgm } = player();
  tick(bgm, 500, 'forest');
  audio.currentTime = 42;
  bgm.setHold(true);
  assert.strictEqual(audio.paused, true);
  bgm.unlock(); tick(bgm, 200, 'forest');
  assert.strictEqual(audio.paused, true);
  bgm.setHold(false);
  assert.strictEqual(audio.paused, false);
  assert.strictEqual(audio.currentTime, 42);
});

test('해킹 소리: 지금 위치 앞부분을 거꾸로 + 끊어서 + 깎아서 만든다', () => {
  const sr = 1000, data = new Float32Array(5000).map((_, i) => i / 5000); // 점점 커지는 소리 (뒤집히면 점점 작아짐)
  const buf = { sampleRate: sr, numberOfChannels: 1, duration: 5, length: 5000, getChannelData: () => data };
  const made = [];
  const ctx = { createBuffer: (ch, n) => { const b = { n, d: new Float32Array(n), getChannelData: () => b.d }; made.push(b); return b; } };
  const out = G.hackReverse(ctx, buf, 3, 1); // 3초 위치에서 1초 뒤로
  assert.ok(out.n >= 1000, '끊김(반복) 때문에 원래 길이 이상');
  assert.ok(out.d[0] > out.d[out.n - 1], '거꾸로: 앞이 크고 뒤가 작다');
  assert.ok(out.d[0] <= 0.61 && out.d[out.n - 1] >= 0.35, '3초 앞 1초 구간에서 왔다');
  assert.ok(out.d.every((v) => Math.abs(v * 20 - Math.round(v * 20)) < 1e-6), '20단계로 깎임');
  // Web Audio 가 없는 곳(Node·옛 브라우저)에서도 오류 없이
  const h = G.createHackAudio({ fetchBuffer: () => Promise.reject(new Error('x')) });
  h.prepare('a.mp3'); h.start(1, 0, 'a.mp3'); h.stop();
});

test('다른 곡으로 바꾸면 앞 곡을 줄인 뒤 새 곡', () => {
  const { audio, bgm } = player();
  tick(bgm, 500, 'forest');
  bgm.update(16, 'pixel');
  assert.strictEqual(audio.src, G.BGM.tracks.forest.src);
  tick(bgm, 600, 'pixel');
  assert.strictEqual(audio.src, G.BGM.tracks.pixel.src);
  assert.strictEqual(audio.paused, false);
});

test('duck 0: 처형 연출 동안 소리를 끄고 끝나면 되돌린다', () => {
  const { audio, bgm } = player();
  tick(bgm, 500, 'forest');
  const full = audio.volume;
  tick(bgm, 600, 'forest', 0);
  assert.strictEqual(audio.volume, 0);
  tick(bgm, 600, 'forest');
  assert.ok(Math.abs(audio.volume - full) < 1e-6);
});

test('브라우저가 자동재생을 막으면 첫 키·클릭 때 시작', async () => {
  const { audio, bgm } = player();
  audio.allow = false;
  tick(bgm, 100, 'lobby');
  assert.strictEqual(audio.paused, true);
  audio.allow = true;
  bgm.unlock();
  assert.strictEqual(audio.paused, false);
});

test('탭이 안 보이면 바로 멈추고, 다시 보이면 이어서 재생', () => {
  const { audio, bgm } = player();
  tick(bgm, 500, 'lobby');
  audio.currentTime = 30;
  bgm.setHidden(true); // 숨은 탭은 화면 프레임이 멈추므로 update 없이 바로
  assert.strictEqual(audio.paused, true);
  bgm.unlock();
  tick(bgm, 500, 'lobby');
  assert.strictEqual(audio.paused, true);
  bgm.setHidden(false);
  assert.strictEqual(audio.paused, false);
  assert.strictEqual(audio.currentTime, 30);
});

test('숨은 동안 곡이 바뀌어도 소리를 내지 않고, 보이면 새 곡', () => {
  const { audio, bgm } = player();
  bgm.setHidden(true);
  tick(bgm, 600, 'lobby');
  tick(bgm, 600, 'forest');
  assert.strictEqual(audio.plays, 0);
  bgm.setHidden(false);
  assert.strictEqual(audio.src, G.BGM.tracks.forest.src);
  assert.strictEqual(audio.paused, false);
});

test('preload: 다 받을 때까지 false, 받은 뒤엔 받아 둔 것으로 재생하고 다시 받지 않음', async () => {
  const asked = [], done = {};
  const { audio, bgm } = player((src) => new Promise((res) => { asked.push(src); done[src] = () => res('blob:' + src); }));
  const ready = bgm.preload(['forest', 'final']);
  assert.strictEqual(ready(), false);
  for (const src of asked) done[src]();
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(ready(), true);
  bgm.preload(['forest']);
  assert.strictEqual(asked.length, 2);
  tick(bgm, 100, 'forest');
  assert.strictEqual(audio.src, 'blob:' + G.BGM.tracks.forest.src);
});

test('preload 실패: 화면을 막지 않고, 주소로 바로 재생하며, 다음 전환 때 다시 시도', async () => {
  let calls = 0;
  const { audio, bgm } = player(() => { calls++; return Promise.reject(new Error('offline')); });
  const ready = bgm.preload(['lobby']);
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(ready(), true);
  tick(bgm, 100, 'lobby');
  assert.strictEqual(audio.src, G.BGM.tracks.lobby.src);
  bgm.preload(['lobby']);
  assert.strictEqual(calls, 2);
});

// ---------- 버튼 클릭음 ----------

test('클릭음: 파일이 있고, 누를 때마다 처음부터 크지 않게 재생', () => {
  assert.ok(fs.existsSync(path.join(__dirname, '..', G.SFX.click.src)), G.SFX.click.src);
  const audio = fakeAudio();
  const click = G.createClickSound(audio);
  assert.strictEqual(audio.src, G.SFX.click.src);
  assert.strictEqual(audio.plays, 0, '만들기만 해서는 소리가 나지 않음');
  click.play();
  audio.currentTime = 0.4;
  click.play();
  assert.strictEqual(audio.currentTime, 0);
  assert.strictEqual(audio.plays, 2);
  assert.ok(audio.volume > 0 && audio.volume <= 0.6);
});

test('클릭음: 브라우저가 막아도 오류 없이 넘어감', async () => {
  const audio = fakeAudio();
  audio.allow = false;
  G.createClickSound(audio).play();
  await new Promise((r) => setImmediate(r));
});

// ---------- 소리 켜기/끄기 ----------

const memory = (init = {}) => { const m = { ...init }; return { m, getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; };

test('소리 스위치: 처음엔 켜짐, 누를 때마다 바뀌고 바로 적용', () => {
  const seen = [];
  const sw = G.createMuteSwitch(() => memory(), (m) => seen.push(m));
  assert.strictEqual(sw.muted, false);
  sw.toggle();
  assert.strictEqual(sw.muted, true);
  sw.toggle();
  assert.strictEqual(sw.muted, false);
  same(seen, [false, true, false]); // 만들 때 한 번 적용 + 누를 때마다
});

test('소리 스위치: 꺼 둔 상태는 다음에 열어도 유지', () => {
  const store = memory();
  G.createMuteSwitch(() => store, () => {}).toggle();
  const seen = [];
  assert.strictEqual(G.createMuteSwitch(() => store, (m) => seen.push(m)).muted, true);
  same(seen, [true]);
});

test('소리 스위치: 저장소를 못 쓰는 브라우저에서도 동작', () => {
  const sw = G.createMuteSwitch(() => { throw new Error('denied'); }, () => {});
  sw.toggle();
  assert.strictEqual(sw.muted, true);
});

// ---------- 화면 전환 ----------

const run = (tr, ms) => { for (let t = 0; t < ms; t += 10) tr.update(10); };

test('전환: 어두워짐 → 검은 화면 0.5초 → 밝아짐 → 끝', () => {
  const tr = G.createTransition();
  assert.strictEqual(tr.active, false);
  let loads = 0;
  tr.start(() => { loads++; return () => true; });
  assert.strictEqual(tr.phase, 'out');
  assert.strictEqual(loads, 0);
  run(tr, G.TRANSITION.outMs);
  assert.strictEqual(tr.phase, 'hold');
  assert.strictEqual(tr.cover, 1);
  assert.strictEqual(loads, 1, '검은 화면이 되면 받기 시작');
  assert.strictEqual(G.TRANSITION.holdMs, 500);
  run(tr, 480);
  assert.strictEqual(tr.phase, 'hold');
  run(tr, 30);
  assert.strictEqual(tr.phase, 'in');
  run(tr, G.TRANSITION.inMs);
  assert.strictEqual(tr.active, false);
  assert.strictEqual(tr.cover, 0);
});

test('전환: 다 받을 때까지 검은 화면에서 기다리고, 너무 오래 걸리면 넘어간다', () => {
  const tr = G.createTransition();
  let ok = false;
  tr.start(() => () => ok);
  run(tr, G.TRANSITION.outMs + 2000);
  assert.strictEqual(tr.phase, 'hold');
  assert.strictEqual(tr.loading, true);
  ok = true;
  run(tr, 20);
  assert.strictEqual(tr.phase, 'in');

  const stuck = G.createTransition();
  stuck.start(() => () => false);
  run(stuck, G.TRANSITION.outMs + G.TRANSITION.maxHoldMs + 20);
  assert.strictEqual(stuck.phase, 'in');
});

test('전환: 긴 프레임 한 번에 검은 화면을 건너뛰지 않는다', () => {
  const tr = G.createTransition();
  tr.start(() => () => true);
  tr.update(5000);
  assert.strictEqual(tr.phase, 'out');
});

test('전환: 밝아지는 중에 다시 시작하면 지금 어둡기에서 이어서 어두워진다', () => {
  const tr = G.createTransition();
  tr.start(() => () => true);
  run(tr, G.TRANSITION.outMs + G.TRANSITION.holdMs + G.TRANSITION.inMs / 2);
  assert.strictEqual(tr.phase, 'in');
  const before = tr.cover;
  tr.start(() => () => true);
  assert.strictEqual(tr.phase, 'out');
  assert.ok(Math.abs(tr.cover - before) < 1e-6);
});

test('픽셀 덮개: 0이면 하나도 안 덮고 1이면 전부, 한번 덮인 칸은 계속 덮임', () => {
  const cols = 32, rows = 18;
  let prev = 0;
  for (let i = 0; i <= 10; i++) {
    let n = 0;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const now = G.pixelCovered(x, y, cols, rows, i / 10);
      if (now) n++;
      if (i > 0 && G.pixelCovered(x, y, cols, rows, (i - 1) / 10)) assert.ok(now);
    }
    if (i === 0) assert.strictEqual(n, 0);
    if (i === 10) assert.strictEqual(n, cols * rows);
    assert.ok(n >= prev);
    prev = n;
  }
});

(async () => {
  let pass = 0, fail = 0;
  for (const { name, fn } of tests) {
    try { await fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + e.message); }
  }
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})();
