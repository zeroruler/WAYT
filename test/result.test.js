'use strict';
// node test/result.test.js — 라운드·경기 결과 문구가 보는 사람(me) 기준으로 나오는지 검증.
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ctx = vm.createContext({ console });
const file = path.join(__dirname, '..', 'src', 'render.js');
vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
const resultBanner = vm.runInContext('resultBanner', ctx);

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const roundEnd = (winner, reason = 'ko') => ({ phase: 'roundEnd', roundResult: { winner, reason }, matchWinner: -1 });
const matchEnd = (winner) => ({ phase: 'matchEnd', roundResult: { winner, reason: 'ko' }, matchWinner: winner });
const words = (state, me) => { const b = resultBanner(state, me); return [b.text, b.sub]; };
const same = (a, b) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b));

test('라운드: 이긴 쪽은 ROUND WIN, 진 쪽은 ROUND LOSE (1P·2P 모두)', () => {
  same(words(roundEnd(0), 0), ['ROUND WIN', 'K.O.']);
  same(words(roundEnd(0), 1), ['ROUND LOSE', 'K.O.']);
  same(words(roundEnd(1), 1), ['ROUND WIN', 'K.O.']);
  same(words(roundEnd(1), 0), ['ROUND LOSE', 'K.O.']);
});

test('라운드: 시간 종료면 아랫줄이 TIME', () => {
  same(words(roundEnd(1, 'time'), 0), ['ROUND LOSE', 'TIME']);
});

test('라운드: 무승부는 양쪽 모두 DRAW', () => {
  same(words(roundEnd(-1, 'time'), 0), ['DRAW', 'TIME']);
  same(words(roundEnd(-1), 1), ['DRAW', 'K.O.']);
});

test('경기: 이긴 쪽은 YOU WIN, 진 쪽은 YOU LOSE', () => {
  assert.strictEqual(resultBanner(matchEnd(1), 1).text, 'YOU WIN');
  assert.strictEqual(resultBanner(matchEnd(1), 0).text, 'YOU LOSE');
  assert.strictEqual(resultBanner(matchEnd(0), 0).text, 'YOU WIN');
  assert.strictEqual(resultBanner(matchEnd(0), 1).text, 'YOU LOSE');
});

test('승리·패배·무승부는 색이 서로 다르다', () => {
  const colors = [resultBanner(roundEnd(0), 0), resultBanner(roundEnd(0), 1), resultBanner(roundEnd(-1), 0)].map((b) => b.color);
  assert.strictEqual(new Set(colors).size, 3);
});

test('패배 문구는 빨강 (라운드·경기 모두)', () => {
  assert.strictEqual(resultBanner(roundEnd(0), 1).color, '#ff4040');
  assert.strictEqual(resultBanner(matchEnd(0), 1).color, '#ff4040');
});

test('싸우는 중에는 결과 문구가 없다', () => {
  assert.strictEqual(resultBanner({ phase: 'fight', roundResult: null, matchWinner: -1 }, 0), null);
});

let passed = 0;
for (const { name, fn } of tests) {
  try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + e.message); }
}
console.log(`\n${passed}/${tests.length} passed`);
process.exit(passed === tests.length ? 0 : 1);
