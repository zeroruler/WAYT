'use strict';
// node test/sfx.test.js — 효과음 파일 목록, 재생기, 그리고 게임에서 어떤 순간에 어떤 소리를 내는지 검증.
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
function load() {
  const ctx = vm.createContext({ console });
  for (const f of ['tuning', 'characters', 'maps', 'sim', 'sfx', 'cues']) {
    const file = path.join(root, 'src', f + '.js');
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
  }
  return vm.runInContext('({ SFX_FILES, createSoundBank, createCues, createState, step, neutralInput, toggleUltLock, CHARACTERS, TUNING, MAPS, executionTimes })', ctx);
}
const G = load();

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// 소리를 내지 않고 무엇을 틀었는지만 적는다
function recorder() {
  const log = [], loops = {};
  return {
    log, loops, cancels: 0,
    play(name, delay = 0) { assert.ok(G.SFX_FILES[name], '없는 소리: ' + name); log.push({ name, delay }); },
    loop(name, on) { assert.ok(G.SFX_FILES[name], '없는 소리: ' + name); loops[name] = !!on; },
    cancel() { this.cancels++; },
    names() { return log.map((e) => e.name); },
    count(n) { return log.filter((e) => e.name === n).length; },
    clear() { log.length = 0; },
  };
}

// 두 캐릭터로 대전을 만들고, 입력을 넣어 가며 진행한다
function game(p1 = 'JIN', p2 = 'JIN', mode = 'practice') {
  const s = recorder(), cues = G.createCues(s);
  const state = G.createState({ mode, p1, p2, seed: 1 });
  cues.step(state, state.events.splice(0), 0);
  const run = (n, a = {}, b = {}) => {
    for (let i = 0; i < n; i++) {
      G.step(state, Object.assign(G.neutralInput(), a), Object.assign(G.neutralInput(), b));
      cues.step(state, state.events, 0);
    }
  };
  const near = (gap = 70) => { const [x, y] = state.fighters; x.x = 600; y.x = 600 + gap; };
  return { s, cues, state, run, near };
}

// ---------- 파일 ----------

// 목소리로 만든 소리는 게임에서 뺐다 (2026-11-30). 원본 팩(전체_효과음)에는 남아 있다
const VOICES = ('ready ult_ready round_1 round_2 round_3 fight time win ko draw jin_hwang soo_call ' +
  'jin_hurt jin_ko soo_hurt soo_ko yo_hurt yo_ko gyu_hurt gyu_ko kwon_hurt kwon_ko').split(' ');

test('목록의 모든 소리 파일이 assets/sfx 에 있고, 팩의 events.json 에서 목소리를 뺀 것과 이름·경로가 같다', () => {
  const names = Object.keys(G.SFX_FILES);
  assert.ok(names.length >= 75, String(names.length));
  for (const n of names) assert.ok(fs.existsSync(path.join(root, 'assets/sfx', G.SFX_FILES[n])), n);
  const pack = path.join(root, '전체_효과음', 'events.json');
  if (!fs.existsSync(pack)) return;
  const events = JSON.parse(fs.readFileSync(pack, 'utf8'));
  assert.deepStrictEqual(names.sort(), Object.keys(events).filter((n) => !VOICES.includes(n)).sort());
  for (const n of names) assert.strictEqual(G.SFX_FILES[n], events[n].file, n);
});

test('목소리 소리는 목록에도 배포 폴더에도 없다', () => {
  assert.deepStrictEqual(VOICES.filter((n) => G.SFX_FILES[n]), []);
  const files = fs.readdirSync(path.join(root, 'assets/sfx'), { recursive: true }).map((f) => path.basename(String(f), '.wav'));
  assert.deepStrictEqual(VOICES.filter((n) => files.includes(n)), []);
});

test('저작자 표시 파일이 함께 배포된다', () => {
  assert.match(fs.readFileSync(path.join(root, 'assets/sfx/CREDITS.txt'), 'utf8'), /CGEffex[\s\S]*CC BY 3\.0/);
});

// ---------- 공격과 판정 ----------

test('펀치: 휘두르는 소리는 시작할 때 한 번, 타격음은 맞는 순간 한 번', () => {
  const g = game();
  g.near();
  g.run(1, { attack: true });
  assert.deepStrictEqual(g.s.names(), ['jab_1']);
  g.run(20);
  assert.strictEqual(g.s.count('jab_1'), 1);
  assert.strictEqual(g.s.names().filter((n) => /^hit_|^heavy|^crush/.test(n)).length, 1);
  assert.deepStrictEqual(g.s.names().filter((n) => /_hurt$|^combo/.test(n)), []);
});

test('3타 콤보: jab 1·2·3, 일반 타격은 번갈아, 막타는 강타, 타격음 말고는 겹치지 않음', () => {
  const g = game();
  g.near();
  for (let i = 0; i < 3; i++) { g.run(1, { attack: true }); g.run(15); }
  g.run(20);
  const n = g.s.names();
  assert.deepStrictEqual(n.filter((x) => /^jab/.test(x)), ['jab_1', 'jab_2', 'jab_3']);
  assert.deepStrictEqual(n.filter((x) => /^hit_|^heavy/.test(x)), ['hit_1', 'hit_2', 'heavy']);
  assert.deepStrictEqual(n.filter((x) => /_hurt$|^combo/.test(x)), []);
});

test('가드하면 가드 소리만', () => {
  const g = game();
  g.near();
  g.run(3, {}, { guard: true });
  g.s.clear();
  g.run(1, { attack: true }, { guard: true });
  g.run(20, {}, { guard: true });
  assert.strictEqual(g.s.count('guard'), 1);
  assert.strictEqual(g.s.names().filter((n) => /^hit_|hurt/.test(n)).length, 0);
});

test('KWON 은 전용 타격음과 발소리', () => {
  const g = game('KWON', 'JIN');
  g.near();
  g.run(1, { attack: true });
  g.run(20);
  assert.strictEqual(g.s.count('kwon_hit'), 1);
  assert.strictEqual(g.s.names().filter((n) => /^hit_/.test(n)).length, 0);
  g.s.clear();
  g.run(80, { left: true });
  assert.ok(g.s.count('kwon_step') >= 2);
  assert.strictEqual(g.s.count('walk_l') + g.s.count('walk_r'), 0);
});

test('잡기: 시도 → 성공 → 바닥 충돌 (다운 소리를 겹쳐 내지 않음)', () => {
  const g = game();
  g.near();
  g.run(1, { attack: true, guard: true });
  g.run(130);
  assert.strictEqual(g.s.count('grab_reach'), 1);
  assert.strictEqual(g.s.count('grab_lock'), 1);
  assert.strictEqual(g.s.count('throw_land'), 1);
  assert.strictEqual(g.s.count('down'), 0);
  assert.strictEqual(g.s.count('rise'), 1);
  assert.deepStrictEqual(g.s.names().filter((n) => /_hurt$/.test(n)), []);
});

test('헛잡기는 grab_miss', () => {
  const g = game();
  g.run(1, { attack: true, guard: true });
  g.run(40);
  assert.strictEqual(g.s.count('grab_miss'), 1);
});

// ---------- 이동 ----------

test('걷기는 왼발·오른발 번갈아, 대시·점프·착지·앉기·가드', () => {
  const g = game();
  g.run(60, { left: true });
  const steps = g.s.names().filter((n) => /^walk_/.test(n));
  assert.ok(steps.length >= 3);
  assert.deepStrictEqual(steps.slice(0, 3), ['walk_l', 'walk_r', 'walk_l']);
  g.run(1); g.s.clear();
  g.run(1, { jump: true }); g.run(60);
  assert.deepStrictEqual(g.s.names(), ['jump', 'land']);
  g.s.clear();
  g.run(1, { dash: true }); g.run(30);
  assert.strictEqual(g.s.count('dash_f'), 1);
  g.run(60);
  assert.strictEqual(g.s.count('dash_reset'), 1);
  g.s.clear();
  g.run(10, { crouch: true });
  assert.strictEqual(g.s.count('crouch'), 1);
  g.run(60, { crouch: true, left: true });
  assert.ok(g.s.count('crouch_walk') >= 2);
  g.run(5); g.s.clear();
  g.run(10, { guard: true });
  assert.deepStrictEqual(g.s.names(), ['guard_up']);
});

// ---------- 궁 ----------

test('게이지가 차면 둘 다 짧은 신호음만', () => {
  const g = game();
  g.state.fighters[0].gauge = G.TUNING.ultGauge.max;
  g.state.fighters[1].gauge = G.TUNING.ultGauge.max;
  g.run(5);
  assert.strictEqual(g.s.count('meter_full'), 2);
});

test('JIN 궁: 컷인·변신, 변신 동안 지속음, 끝나면 해제', () => {
  const g = game();
  g.state.fighters[0].gauge = G.TUNING.ultGauge.max;
  g.run(1, { ult: true });
  for (const n of ['cutin', 'jin_transform']) assert.strictEqual(g.s.count(n), 1, n);
  assert.strictEqual(g.s.loops.jin_aura, true);
  g.run(G.CHARACTERS.JIN.ult.duration + 5);
  assert.strictEqual(g.s.loops.jin_aura, false);
  assert.strictEqual(g.s.count('jin_release'), 1);
});

test('SOO 궁: 내리치기 → 파도 두 번 → 명중', () => {
  const g = game('SOO', 'JIN');
  g.state.fighters[0].gauge = G.TUNING.ultGauge.max;
  g.run(1, { ult: true });
  g.run(300);
  assert.strictEqual(g.s.count('soo_slam'), 1);
  assert.strictEqual(g.s.count('soo_wave'), 2);
  assert.ok(g.s.count('soo_wave_hit') >= 1);
});

test('GYU 궁: 구르기·총소리·총알 명중, 가드하면 총알 가드 소리', () => {
  for (const guard of [false, true]) {
    const g = game('GYU', 'JIN');
    g.state.fighters[0].gauge = G.TUNING.ultGauge.max;
    g.run(1, { ult: true }, { guard });
    g.run(100, {}, { guard });
    assert.strictEqual(g.s.count('gyu_roll'), 1);
    assert.strictEqual(g.s.count('gyu_shot'), 1);
    assert.strictEqual(g.s.count(guard ? 'gyu_bullet_guard' : 'gyu_bullet_hit'), 1);
    assert.strictEqual(g.s.count('cutin'), 0);
  }
});

test('GYU 처형: 시작·신호탄·흰 전환 두 번·붉은 폭발·소멸, 라운드 승리음은 한 번', () => {
  const g = game('GYU', 'SOO', 'match');
  g.run(G.TUNING.roundIntro);
  g.state.fighters[0].gauge = G.TUNING.ultGauge.max;
  g.state.fighters[1].hp = 1;
  g.s.clear();
  g.run(1, { ult: true });
  const T = G.executionTimes(G.CHARACTERS.GYU.ult.execute);
  g.run(T.end + 5);
  for (const n of ['gyu_execution', 'gyu_flare', 'gyu_red', 'gyu_fade', 'round_win']) assert.strictEqual(g.s.count(n), 1, n);
  assert.strictEqual(g.s.count('gyu_white'), 2);
});

// ---------- 라운드 ----------

test('라운드 시작은 조용히 → 남은 10초부터 매초 한 번 → 시간 종료 후 라운드 승리음', () => {
  const g = game('JIN', 'JIN', 'match');
  g.run(G.TUNING.roundIntro);
  assert.deepStrictEqual(g.s.names(), []);
  g.state.fighters[1].hp = 500;
  g.state.timer = 11 * 60 + 1;
  g.run(11 * 60 + 2);
  assert.strictEqual(g.s.count('timer_tick_10'), 7);
  assert.strictEqual(g.s.count('timer_tick_3'), 3);
  assert.strictEqual(g.s.count('round_win'), 1);
  g.s.clear();
  g.run(G.TUNING.roundEndTime);
  assert.deepStrictEqual(g.s.names(), []);
});

test('KO: 타격음 뒤 조금 있다가 라운드 승리음, 마지막 판도 그것만', () => {
  const g = game('JIN', 'SOO', 'match');
  g.run(G.TUNING.roundIntro);
  g.state.wins[0] = 1;
  g.state.fighters[1].hp = 1;
  g.near();
  g.s.clear();
  g.run(1, { attack: true });
  g.run(G.TUNING.roundEndTime + 30);
  assert.strictEqual(g.state.phase, 'matchEnd');
  assert.strictEqual(g.s.count('round_win'), 1);
  assert.ok(g.s.log.find((e) => e.name === 'round_win').delay > 0);
  assert.deepStrictEqual(g.s.names().filter((n) => !/^(jab_|hit_|heavy|down|round_win)/.test(n)), []);
});

test('무승부면 결과음 없음', () => {
  const g = game('JIN', 'JIN', 'match');
  g.run(G.TUNING.roundIntro);
  g.s.clear();
  g.state.timer = 1;
  g.run(1);
  assert.strictEqual(g.state.phase, 'roundEnd');
  assert.deepStrictEqual(g.s.names(), []);
});

test('reset: 지속음을 끄고 예약된 소리를 취소, 다시 시작할 수 있게 비운다', () => {
  const g = game();
  g.state.fighters[0].gauge = G.TUNING.ultGauge.max;
  g.run(1, { ult: true });
  g.cues.reset();
  assert.strictEqual(g.s.loops.jin_aura, false);
  assert.ok(g.s.cancels >= 1);
});

test('VS 화면: 슬라이드 → 로고 충돌 → 스테이지 이름, 각각 한 번', () => {
  const s = recorder(), cues = G.createCues(s);
  for (let t = 0; t < 150; t += 1.4) cues.versus(t, t + 1.4);
  assert.deepStrictEqual(s.names(), ['vs_slide', 'vs_stamp', 'stage_name']);
});

// ---------- 재생기 ----------

function fakeContext() {
  const started = [];
  const ctx = {
    state: 'suspended', currentTime: 10, destination: {}, started,
    resume() { ctx.state = 'running'; return Promise.resolve(); },
    suspend() { ctx.state = 'suspended'; return Promise.resolve(); },
    createGain() { return { gain: { value: 1 }, connect() {} }; },
    createBufferSource() {
      const n = { loop: false, buffer: null, at: null, stopped: false, onended: null, connect() {}, start(at) { n.at = at; started.push(n); }, stop() { n.stopped = true; } };
      return n;
    },
    decodeAudioData(data) { return Promise.resolve({ data }); },
  };
  return ctx;
}
const tick = () => new Promise((r) => setImmediate(r));
async function bank(opts = {}) {
  const context = fakeContext();
  const b = G.createSoundBank(Object.assign({ createContext: () => context, load: (src) => Promise.resolve(src) }, opts));
  b.preload();
  await tick(); await tick();
  return { b, context };
}

test('재생기: 첫 키·클릭 전에는 조용하고, 그 뒤에는 겹쳐서 재생', async () => {
  const { b, context } = await bank();
  b.play('cursor');
  assert.strictEqual(context.started.length, 0, '막혀 있을 때 쌓아 두었다가 한꺼번에 내지 않음');
  b.unlock();
  b.play('cursor'); b.play('cursor'); b.play('round_win', 500);
  assert.strictEqual(context.started.length, 3);
  assert.strictEqual(context.started[0].buffer.data, 'assets/sfx/01_menu/cursor.wav');
  assert.strictEqual(context.started[2].at, 10.5);
});

test('재생기: cancel 은 아직 시작 안 한 예약만, 지속음은 한 번만 켜고 끄기', async () => {
  const { b, context } = await bank();
  b.unlock();
  b.play('cursor'); b.play('round_win', 500);
  b.cancel();
  assert.strictEqual(context.started[0].stopped, false);
  assert.strictEqual(context.started[1].stopped, true);
  b.loop('jin_aura', true); b.loop('jin_aura', true);
  assert.strictEqual(context.started.length, 3);
  assert.strictEqual(context.started[2].loop, true);
  b.loop('jin_aura', false);
  assert.strictEqual(context.started[2].stopped, true);
});

test('재생기: 숨은 탭에서는 새 소리를 내지 않음', async () => {
  const { b, context } = await bank();
  b.unlock();
  b.setHidden(true);
  b.play('cursor');
  assert.strictEqual(context.started.length, 0);
  b.setHidden(false);
  b.play('cursor');
  assert.strictEqual(context.started.length, 1);
});

test('재생기: 파일을 못 받으면(file://) 오디오 태그로 재생, 소리 끄기 중이면 조용히', async () => {
  const made = [];
  const element = (src) => { const a = { src, volume: 1, plays: 0, play() { a.plays++; return Promise.resolve(); } }; made.push(a); return a; };
  const { b } = await bank({ load: () => Promise.reject(new Error('file')), element });
  b.unlock();
  b.play('cursor');
  assert.strictEqual(made.length, 1);
  assert.strictEqual(made[0].plays, 1);
  b.setMuted(true);
  b.play('cursor');
  assert.strictEqual(made.length, 1);
});

test('재생기: AudioContext 가 없는 브라우저에서도 오류 없이', async () => {
  const b = G.createSoundBank({ createContext: () => null, load: () => Promise.resolve('') });
  b.preload(); b.unlock(); b.play('cursor'); b.loop('jin_aura', true); b.cancel(); b.setMuted(true); b.setHidden(true);
});


// ---------- 맵 ----------

test('맵: 숲과 서울신대 본관, 렌더러에 배경이 둘 다 있다', () => {
  assert.deepStrictEqual(Object.keys(G.MAPS), ['forest', 'campus']);
  const render = fs.readFileSync(path.join(root, 'src/render.js'), 'utf8');
  assert.match(render, /BG_BUILDERS = \{ forest: buildForest, campus: buildCampus \}/);
});

(async () => {
  let pass = 0, fail = 0;
  for (const { name, fn } of tests) {
    try { await fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + e.message); }
  }
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})();
