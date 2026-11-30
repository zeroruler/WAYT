'use strict';
// node test/info.test.js — 캐릭터 설명 화면의 기술 데미지가 실제 게임 데미지와 같은지 검증.
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ctx = vm.createContext({ console });
for (const f of ['tuning', 'characters', 'maps', 'sim', 'ui']) {
  const file = path.join(__dirname, '..', 'src', f + '.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
}
const G = vm.runInContext('({ damageTable, moveDamage, getMove, rosterIds, createState, step, neutralInput, TUNING })', ctx);

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const same = (a, b) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b));
const table = (id) => G.damageTable(id).map((d) => [d.label, d.damage]);

test('JIN: 기술별 데미지 = 공격력 40 × 배수', () => {
  same(table('JIN'), [['펀치 1·2타', 40], ['펀치 3타', 70], ['킥', 60], ['잡기', 120]]);
});

test('SOO: 공격력 45, 소수점은 게임처럼 반올림', () => {
  same(table('SOO').map((d) => d[1]), [45, 79, 68, 135]);
});

test('설명에 적힌 데미지만큼 실제 게임에서도 체력이 준다 (선택 가능한 모든 캐릭터의 펀치·킥)', () => {
  for (const id of G.rosterIds()) {
    for (const [label, input] of [['펀치 1·2타', { attack: true }], ['킥', { crouch: true, attack: true }]]) {
      const st = G.createState({ mode: 'practice', p1: id, p2: 'JIN', seed: 1 });
      const [a, d] = st.fighters;
      a.x = 600; d.x = 670;
      // 발차기는 S 와 J 를 거의 동시에(S→J)
      const before = d.hp;
      G.step(st, Object.assign(G.neutralInput(), input), G.neutralInput());
      for (let i = 0; i < 20 && d.hp === before; i++) G.step(st, Object.assign(G.neutralInput(), input.crouch ? { crouch: true } : {}), G.neutralInput());
      assert.strictEqual(before - d.hp, G.damageTable(id).find((r) => r.label === label).damage, id + ' ' + label);
    }
  }
});

test('킥 한 칸이 맞는 말이려면 발차기와 점프 킥의 데미지가 같아야 한다 (모든 캐릭터)', () => {
  for (const id of G.rosterIds()) {
    const f = { charId: id, ultTimer: 0 };
    assert.strictEqual(G.moveDamage(f, G.getMove(f, 'jumpKick')), G.moveDamage(f, G.getMove(f, 'kick')), id);
  }
});

let passed = 0;
for (const { name, fn } of tests) {
  try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + e.message); }
}
console.log(`\n${passed}/${tests.length} passed`);
process.exit(passed === tests.length ? 0 : 1);
