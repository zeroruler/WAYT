'use strict';
// node test/howto.test.js — 조작법 화면의 예시가 설명대로 실제 게임에서 동작하는지 검증.
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ctx = vm.createContext({ console });
for (const f of ['tuning', 'characters', 'maps', 'sim', 'howto']) {
  const file = path.join(__dirname, '..', 'src', f + '.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
}
const G = vm.runInContext('({ HOWTO, createHowtoDemo, stepHowtoDemo })', ctx);

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// 예시 한 바퀴를 돌리며 본 것들
function run(id) {
  const index = G.HOWTO.findIndex((h) => h.id === id);
  assert.ok(index >= 0, '없는 항목: ' + id);
  const demo = G.createHowtoDemo(index);
  const start = demo.state.fighters.map((f) => ({ x: f.x, hp: f.hp }));
  const seen = { sts: [new Set(), new Set()], moves: new Set(), dashDirs: new Set(), xs: [], maxY: 0, lost: [0, 0], events: [], ult: false };
  while (demo.loops === 0) {
    const state = demo.state;
    const events = G.stepHowtoDemo(demo);
    if (demo.loops) break;
    seen.events.push(...events);
    state.fighters.forEach((f, i) => { seen.sts[i].add(f.st); seen.lost[i] = Math.max(seen.lost[i], start[i].hp - f.hp); });
    const a = state.fighters[0];
    if (a.move) seen.moves.add(a.move);
    if (a.st === 'dash') seen.dashDirs.add(a.dashDir);
    seen.xs.push(a.x - start[0].x);
    seen.maxY = Math.max(seen.maxY, a.y);
    if (a.ultTimer > 0) seen.ult = true;
  }
  return seen;
}

test('항목은 설계에 적은 10개', () => {
  assert.strictEqual(G.HOWTO.map((h) => h.id).join(), 'move,jump,crouch,punch,crouchPunch,kick,guard,grab,dash,ult');
});

test('상대: 때리는 예시(앉기·가드)만 SOO, 나머지는 허수아비', () => {
  for (const [i, h] of G.HOWTO.entries()) {
    const want = h.id === 'crouch' || h.id === 'guard' ? 'SOO' : 'DUMMY';
    assert.strictEqual(G.createHowtoDemo(i).state.fighters[1].charId, want, h.id);
  }
});

test('이동: 앞으로 갔다가 뒤로 물러난다', () => {
  const s = run('move');
  assert.ok(Math.max(...s.xs) > 100);
  assert.ok(s.xs[s.xs.length - 1] < Math.max(...s.xs) - 80);
});

test('점프: 뛰어올라 점프 킥이 맞는다', () => {
  const s = run('jump');
  assert.ok(s.maxY > 80);
  assert.strictEqual(s.lost[1], 60);
});

test('앉기: 상대 펀치가 머리 위로 지나가고, 앉아서 걷는다', () => {
  const s = run('crouch');
  assert.strictEqual(s.lost[0], 0);
  assert.ok(s.sts[1].has('attack'));
  assert.ok(Math.min(...s.xs) < -20);
});

test('펀치: 3타가 모두 맞는다', () => {
  const s = run('punch');
  assert.strictEqual(s.lost[1], 40 + 40 + 70);
});

test('앉아서 펀치', () => {
  const s = run('crouchPunch');
  assert.ok(s.moves.has('crouchPunch'));
  assert.strictEqual(s.lost[1], 40);
});

test('발차기: 서 있는 허수아비를 찬다 (하단 피격, CRUSH 없음)', () => {
  const s = run('kick');
  assert.ok(s.moves.has('kick'));
  assert.ok(!s.events.some((e) => e.type === 'hit' && e.crush));
  assert.strictEqual(s.lost[1], 60);
});

test('가드: 상대 펀치를 막아 피해가 없다', () => {
  const s = run('guard');
  assert.strictEqual(s.lost[0], 0);
  assert.ok(s.sts[0].has('blockstun'));
});

test('잡기: 가드 중인 상대를 잡아 던진다', () => {
  const s = run('grab');
  assert.ok(s.sts[1].has('guard'));
  assert.ok(s.sts[1].has('thrown'));
  assert.strictEqual(s.lost[1], 120);
});

test('대시: 앞 대시와 백대시를 모두 보여 준다', () => {
  const s = run('dash');
  assert.strictEqual([...s.dashDirs].sort().join(), '-1,1');
});

test('궁: 게이지가 찬 상태에서 발동하고, 강해진 펀치가 맞는다', () => {
  const s = run('ult');
  assert.ok(s.ult);
  assert.ok(s.lost[1] > 150);
});

test('모든 항목: 화면에 보일 키가 실제로 눌리고, 반복해도 같은 결과', () => {
  for (const h of G.HOWTO) {
    const used = new Set(h.script.map((seg) => seg[1]).join(''));
    for (const k of h.keys) assert.ok(used.has(k), h.id + ' ' + k);
    for (const k of used) assert.ok(h.keys.includes(k), h.id + ' 표시 안 된 키 ' + k);
    const demo = G.createHowtoDemo(G.HOWTO.indexOf(h));
    const snap = () => JSON.stringify(demo.state.fighters.map((f) => [f.x, f.y, f.hp, f.st]));
    const lap = () => { const out = []; const n = demo.loops; while (demo.loops === n) { G.stepHowtoDemo(demo); out.push(snap()); } return out.join(); };
    assert.strictEqual(lap(), lap(), h.id);
  }
});

test('누르는 법: 두 줄 이하, [키] 는 키캡으로 그리며 그 항목에서 쓰는 키만', () => {
  for (const h of G.HOWTO) {
    assert.strictEqual(h.desc, undefined, h.id);
    const lines = h.how.split('\n');
    assert.ok(lines.length <= 2, h.id);
    const caps = [...h.how.matchAll(/\[([A-Z])\]/g)].map((m) => m[1].toLowerCase());
    assert.ok(caps.length > 0 && caps.every((k) => h.keys.includes(k)), h.id + ' ' + h.how);
    assert.ok(!/[ADWSJKLI](?![A-Za-z\]])/.test(h.how.replace(/\[[A-Z]\]/g, '').replace('MAX', '')), h.id + ' 키캡이 아닌 알파벳: ' + h.how);
  }
  assert.strictEqual(G.HOWTO.find((h) => h.id === 'kick').how, '[S] + [J]');
  assert.strictEqual(G.HOWTO.find((h) => h.id === 'jump').keys.join(), 'w,j');
});

// 조작법 화면의 키 글자는 외곽선 없이(두께 0) 그린다. 예전에는 두께 0 이면 반복문이 끝나지 않아 게임이 멈췄다
test('외곽선 두께 0 인 글자도 그려지고 끝난다', () => {
  const drawn = [];
  const stub = new Proxy({}, { get: (t, p) => (p === 'fillText' ? (s) => drawn.push(s) : p in t ? t[p] : () => {}), set: (t, p, v) => ((t[p] = v), true) });
  const win = vm.createContext({ console, window: { addEventListener() {}, innerWidth: 1280, innerHeight: 720 }, document: { createElement: () => ({ getContext: () => stub, dataset: {}, style: {}, addEventListener() {}, getAttribute: () => null }) }, Image: function () { return { getAttribute: () => null }; } });
  for (const f of ['tuning', 'characters', 'maps', 'sim', 'render']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', f + '.js'), 'utf8'), win);
  win.canvas = { style: {}, getContext: () => stub };
  vm.runInContext('createRenderer(canvas).kit.pixelText("S", 0, 0, "#fff", 0)', win, { timeout: 1000 });
  assert.strictEqual(drawn.join(), 'S');
});

let passed = 0;
for (const { name, fn } of tests) {
  try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + e.message); }
}
console.log(`\n${passed}/${tests.length} passed`);
process.exit(passed === tests.length ? 0 : 1);
