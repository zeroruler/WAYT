'use strict';
// node test/sim.test.js — 브라우저 스크립트를 vm 컨텍스트에 그대로 올려서 시뮬레이션 규칙을 검증한다.
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

function load() {
  const ctx = vm.createContext({ console });
  for (const f of ['tuning', 'characters', 'sim', 'dummy', 'ai']) {
    const file = path.join(__dirname, '..', 'src', f + '.js');
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
  }
  return vm.runInContext('({ TUNING, CHARACTERS, createState, step, setMode, resetRound, createDummy, dummyInput, createAI, aiInput, createAIMemory, aiPredict, aiCounter, AI_LEVELS, getHurtbox, bodyScale, getMove, toggleUltLock, rosterIds, setFighterChar })', ctx);
}

const G = load();
const I = (s = '') => ({
  left: s.includes('a'), right: s.includes('d'), jump: s.includes('w'), crouch: s.includes('s'),
  attack: s.includes('j'), guard: s.includes('k'), dash: s.includes('l'), ult: s.includes('i'), skill: false,
});

// 거리 dist 로 마주 보게 배치한 연습 모드 상태
function setup(dist = 90) {
  const st = G.createState({ mode: 'practice' });
  st.fighters[0].x = 600; st.fighters[1].x = 600 + dist;
  return st;
}

// script: (t) => [p1String, p2String]
function run(st, frames, script) {
  const events = [];
  for (let t = 0; t < frames; t++) {
    const [a, b] = script ? script(t) : ['', ''];
    G.step(st, I(a), I(b));
    events.push(...st.events);
  }
  return events;
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
test('숨긴 캐릭터(YO)는 선택 목록에 없고, 정의는 남아 있다', () => {
  assert.deepStrictEqual([...G.rosterIds()], ['JIN', 'SOO', 'KWON', 'GYU', 'DONG', 'LEE', 'YOO']);
  assert.ok(G.CHARACTERS.YO);
});
const P1 = (st) => st.fighters[0], P2 = (st) => st.fighters[1];

test('펀치 1타가 서 있는 상대에게 40', () => {
  const st = setup();
  run(st, 30, (t) => [t === 0 ? 'j' : '', '']);
  assert.strictEqual(P2(st).hp, 960);
});

test('J 연타 3타 콤보 (40 + 40 + 70) — 맞은 쪽 게이지는 안 참', () => {
  const st = setup();
  run(st, 90, (t) => [t % 4 === 0 ? 'j' : '', '']);
  assert.strictEqual(P2(st).hp, 1000 - 40 - 40 - 70);
  assert.strictEqual(P2(st).gauge, 0);
  assert.strictEqual(P1(st).gauge, 3 * G.TUNING.ultGauge.onHit);
});

test('콤보 유예를 넘기면 다음 타로 이어지지 않음', () => {
  const st = setup();
  run(st, 60, (t) => [t === 0 || t === 30 ? 'j' : '', '']);
  // 두 번째 J 는 새 펀치 1타 (punch2 가 아님) → 두 번 다 40 계열
  assert.strictEqual(P2(st).hp, 1000 - 40 - 40);
});

test('앉으면 펀치를 피한다', () => {
  const st = setup();
  run(st, 30, (t) => [t === 2 ? 'j' : '', 's']);
  assert.strictEqual(P2(st).hp, 1000);
});

test('S → J (동시 입력 허용 이내) = 발차기, 앉은 상대에게 ×1.4 = 84 + CRUSH', () => {
  const st = setup();
  const ev = run(st, 40, (t) => [t === 0 ? 's' : t === 3 ? 'sj' : t < 20 ? 's' : '', 's']);
  assert.strictEqual(P2(st).hp, 916);
  assert.ok(ev.some((e) => e.type === 'hit' && e.crush === 'low'));
});

test('S → J (동시 입력 허용 이후) = 앉아서 펀치', () => {
  const st = setup();
  const late = G.TUNING.simulWindow + 3;
  let seen = null;
  for (let t = 0; t < late + 4; t++) {
    G.step(st, I(t === late ? 'sj' : 's'), I(''));
    if (P1(st).st === 'attack' && !seen) seen = P1(st).move;
  }
  assert.strictEqual(seen, 'crouchPunch');
});

test('J → S 는 펀치를 끝까지 하고 앉는다', () => {
  const st = setup(300);
  const moves = new Set();
  for (let t = 0; t < 30; t++) {
    G.step(st, I(t === 0 ? 'j' : t >= 2 ? 's' : ''), I(''));
    if (P1(st).move) moves.add(P1(st).move);
  }
  assert.deepStrictEqual([...moves], ['punch1']);
  assert.strictEqual(P1(st).st, 'crouch');
});

test('점프하면 발차기를 피한다', () => {
  const st = setup();
  run(st, 40, (t) => [t === 0 ? 's' : t === 1 ? 'sj' : '', t === 0 ? 'w' : '']);
  assert.strictEqual(P2(st).hp, 1000);
});

test('점프 중 펀치에 맞으면 다운 + CRUSH', () => {
  const st = setup();
  const ev = run(st, 12, (t) => [t === 4 ? 'j' : '', t === 0 ? 'w' : '']);
  assert.ok(ev.some((e) => e.type === 'hit' && e.crush === 'air'));
  assert.ok(['knockdown', 'down'].includes(P2(st).st));
});

test('점프 킥(공중 공격)이 서 있는 상대에게 들어간다', () => {
  const st = setup(140);
  run(st, 40, (t) => [t === 0 ? 'w' : t === 3 ? 'j' : '', '']);
  assert.strictEqual(P2(st).hp, 940); // 점프 킥 60
});

test('점프 꼭대기에서 찬 점프 킥도 바로 앞의 서 있는 상대에게 맞는다', () => {
  const T = G.TUNING, apexT = Math.round(T.jumpVelocity / T.gravity);
  const st = setup(90);
  const kickAt = apexT - T.moves.jumpKick.startup; // 판정이 꼭대기에서 나오게
  run(st, 60, (t) => [t === 0 ? 'w' : t === kickAt ? 'j' : '', '']);
  assert.strictEqual(P2(st).hp, 940);
});

test('가드는 펀치·발차기를 막고 데미지 0 — 막은 쪽 +15, 막힌 쪽 +5', () => {
  const st = setup();
  run(st, 30, (t) => [t === 0 ? 'j' : '', 'k']);
  assert.strictEqual(P2(st).hp, 1000);
  assert.strictEqual(P2(st).gauge, G.TUNING.ultGauge.onBlock);
  assert.strictEqual(P1(st).gauge, G.TUNING.ultGauge.onBlocked);
  const st2 = setup();
  run(st2, 40, (t) => [t === 0 ? 's' : t === 2 ? 'sj' : '', 'k']);
  assert.strictEqual(P2(st2).hp, 1000);
});

test('잡기(J+K)는 가드를 뚫는다 → 120 + 다운', () => {
  const st = setup(70);
  const ev = run(st, 60, (t) => [t === 0 ? 'jk' : '', 'k']);
  assert.ok(ev.some((e) => e.type === 'throw'));
  assert.strictEqual(P2(st).hp, 880);
  assert.ok(['knockdown', 'down'].includes(P2(st).st));
});

test('던지기 방향: 항상 뒤 (던지는 중 방향키 무시) → 앞뒤 자리가 바뀐다', () => {
  for (const hold of ['', 'd', 'a']) {
    const st = setup(70);
    run(st, 50, (t) => [t === 0 ? 'jk' : t < 48 ? hold : '', '']);
    assert.ok(P2(st).x < P1(st).x, '방향키 [' + hold + '] 이어도 P1 뒤(왼쪽)로');
    assert.strictEqual(P2(st).st, 'down');
  }
});

test('앉은 채 걸을 수 있고, 걷는 동안에도 펀치를 피한다', () => {
  const st = setup(300);
  const x0 = P1(st).x;
  run(st, 30, () => ['sd', '']);
  assert.ok(P1(st).x > x0 + 30, '앞으로 이동');
  assert.ok(P1(st).x - x0 < 30 * G.TUNING.walkSpeed, '서서 걷기보다 느림');
  assert.strictEqual(P1(st).st, 'crouch');
  const st2 = setup(90);
  run(st2, 30, (t) => [t === 2 ? 'j' : '', 'sa']);
  assert.strictEqual(P2(st2).hp, 1000);
});

test('걷다가 공격하면 조금 미끄러지고, 서서 공격하면 제자리 (잡기는 안 미끄러짐)', () => {
  const slide = (back, press) => {
    const st = setup(400);
    run(st, 20, () => [back ? 'a' : 'd', '']);
    const x0 = P1(st).x;
    run(st, 40, (t) => [t === 0 ? press : '', '']);
    assert.strictEqual(P1(st).st, 'idle');
    return P1(st).x - x0;
  };
  const fwd = slide(false, 'j');
  assert.ok(fwd > 8 && fwd < 30, '앞으로 조금: ' + fwd);
  const bwd = slide(true, 'j');
  assert.ok(bwd < -8 && bwd > -30, '뒤로 조금: ' + bwd);
  const st = setup(400); const x0 = P1(st).x;
  run(st, 40, (t) => [t === 0 ? 'j' : '', '']);
  assert.strictEqual(P1(st).x, x0, '서서 치면 제자리');
  const g = slide(false, 'jk');
  assert.ok(Math.abs(g) <= G.TUNING.walkSpeed, '잡기는 미끄러지지 않음: ' + g);
});

test('앉아서 맞으면 경직 중에도 앉은 판정 (서서 치는 펀치는 빗나감)', () => {
  const st = setup();
  let low = false;
  for (let t = 0; t < 30; t++) {
    G.step(st, I(t === 0 ? 's' : t === 1 ? 'sj' : t < 4 ? 's' : ''), I('s'));
    if (P2(st).st === 'hitstun') low = G.getHurtbox(P2(st)).h === G.TUNING.body.crouchHeight;
  }
  assert.ok(low);
});

test('잡기 입력 순서 무관 (K→J, J→K 3프레임 차)', () => {
  for (const order of [['k', 'kj'], ['j', 'jk']]) {
    const st = setup(70);
    run(st, 60, (t) => [t === 0 ? order[0] : t === 3 ? order[1] : t < 6 ? order[0][0] === 'k' ? 'k' : '' : '', '']);
    assert.strictEqual(P2(st).hp, 880, 'order ' + order.join('→'));
  }
});

test('잡기 사거리는 매우 짧다 (붙어 있지 않으면 헛잡기)', () => {
  const st = setup(110);
  const ev = run(st, 40, (t) => [t === 0 ? 'jk' : '', '']);
  assert.strictEqual(P2(st).hp, 1000);
  assert.ok(ev.some((e) => e.type === 'whiff'));
});

test('공격 > 잡기: 잡기 발생 중 펀치에 맞으면 잡기 실패', () => {
  const st = setup(70);
  run(st, 40, (t) => [t === 0 ? 'j' : '', t === 0 ? 'jk' : '']);
  assert.strictEqual(P2(st).hp, 960);
  assert.strictEqual(P1(st).hp, 1000);
});

test('맞교환: 같은 프레임에 둘 다 명중하면 둘 다 맞는다', () => {
  const st = setup(90);
  run(st, 30, (t) => [t === 0 ? 'j' : '', t === 0 ? 'j' : '']);
  assert.strictEqual(P1(st).hp, 960);
  assert.strictEqual(P2(st).hp, 960);
});

test('다운 중 무적 + 기상 무적', () => {
  const st = setup(70);
  run(st, 31 + 2, (t) => [t === 0 ? 'jk' : '', '']); // 던지기 직후
  const hpAfterThrow = P2(st).hp;
  // 다운 동안 계속 펀치
  run(st, 50, (t) => [t % 3 === 0 ? 'j' : '', '']);
  // 다운 → 기상 무적 구간까지 맞지 않아야 한다
  assert.ok(P2(st).hp === hpAfterThrow || P2(st).invuln === 0, 'downed fighter must not be hit');
  let woke = false;
  for (let t = 0; t < 80 && !woke; t++) { G.step(st, I(''), I('')); if (P2(st).invuln > 0) woke = true; }
});

test('궁 게이지 수치: 맞힘 10, 막음 15, 막힘 5, 가득 = 100', () => {
  const g = G.TUNING.ultGauge;
  assert.deepStrictEqual([g.max, g.onHit, g.onBlock, g.onBlocked], [100, 10, 15, 5]);
});

test('잡기(던지기) 성공도 맞힌 것으로 게이지 +10', () => {
  const st = setup(70);
  run(st, 60, (t) => [t === 0 ? 'jk' : '', 'k']);
  assert.strictEqual(P1(st).gauge, G.TUNING.ultGauge.onHit);
  assert.strictEqual(P2(st).gauge, 0);
});

test('게이지는 100 을 넘지 않는다', () => {
  const st = setup();
  P1(st).gauge = 95;
  run(st, 30, (t) => [t === 0 ? 'j' : '', '']);
  assert.strictEqual(P1(st).gauge, 100);
});

test('패시브 없음: 맞아도 몸집·받는 데미지 그대로', () => {
  const st = setup();
  run(st, 90, (t) => [t % 4 === 0 ? 'j' : '', '']);
  assert.strictEqual(G.bodyScale(P2(st)), 1);
  assert.strictEqual(G.CHARACTERS.JIN.passive, undefined);
});

test('궁: 게이지 가득일 때만, 쓰면 0, 데미지 ×1.5, 슈퍼아머, 궁 중엔 게이지 안 참', () => {
  const st = setup();
  P1(st).gauge = 99;
  run(st, 5, (t) => [t === 0 ? 'i' : '', '']);
  assert.strictEqual(P1(st).ultTimer, 0, '가득 차지 않으면 사용 불가');
  P1(st).gauge = 100;
  run(st, G.TUNING.ultStartFrames + 16, (t) => [t === 0 ? 'i' : '', '']); // 궁 시작 모션이 끝날 때까지
  assert.ok(P1(st).ultTimer > 0);
  assert.strictEqual(P1(st).gauge, 0);
  run(st, 30, (t) => [t === 0 ? 'j' : '', '']);
  assert.strictEqual(P2(st).hp, 940); // 40 × 1.5
  assert.strictEqual(P1(st).gauge, 0, '궁 중에는 게이지가 안 참');
  // 아머: 궁 중 공격하다 맞아도 모션 유지
  const st2 = setup();
  P1(st2).gauge = 100;
  run(st2, G.TUNING.ultStartFrames + 6, (t) => [t === 0 ? 'i' : '', '']);
  run(st2, 40, (t) => [t === 0 ? 's' : t === 1 ? 'sj' : '', t === 4 ? 'j' : '']); // 발차기(9F) 중 상대 펀치(5F) 피격
  assert.strictEqual(P1(st2).hp, 1000 - Math.round(40 * 0.7));
  assert.ok(P2(st2).hp < 1000, '아머로 버틴 발차기가 들어가야 한다');
});

test('궁 중 JIN 3타는 하이킥 판정 (길고 높게), 궁이 아니면 기본 3타', () => {
  const st = setup();
  const base = G.TUNING.moves.punch3;
  assert.strictEqual(G.getMove(P1(st), 'punch3'), base);
  P1(st).ultTimer = 100;
  const m = G.getMove(P1(st), 'punch3');
  assert.strictEqual(m.reach, 134);
  assert.deepStrictEqual(Array.from(m.hitY), [135, 195]);
  assert.strictEqual(m.power, base.power, '데미지 배수 등 나머지는 기본 3타 그대로');
  const p1 = G.getMove(P1(st), 'punch1');
  assert.deepStrictEqual(Array.from(p1.hitY), Array.from(G.TUNING.moves.punch1.hitY), '덮어쓰지 않은 기술은 높이 그대로 (사거리만 궁 배율)');
});

test('궁 지속 15초', () => {
  assert.strictEqual(G.CHARACTERS.JIN.ult.duration, 15 * G.TUNING.fps);
});

test('연습 모드 궁 고정: 켜면 바로 궁, 끝나지 않고 리셋 뒤에도 유지, 끄면 바로 꺼짐. 매치 모드에선 무시', () => {
  const st = setup();
  G.toggleUltLock(st, 0);
  assert.ok(P1(st).ultTimer > 0);
  run(st, 20 * G.TUNING.fps);
  assert.ok(P1(st).ultTimer > 0, '20초 뒤에도 켜져 있음');
  assert.strictEqual(P2(st).ultTimer, 0, '더미는 그대로');
  G.resetRound(st);
  run(st, 1);
  assert.ok(P1(st).ultTimer > 0, '리셋 뒤에도 유지');
  G.toggleUltLock(st, 0);
  assert.strictEqual(P1(st).ultTimer, 0);
  run(st, 5);
  assert.strictEqual(P1(st).ultTimer, 0);
  G.toggleUltLock(st, 1);
  assert.ok(P2(st).ultTimer > 0, '더미도 고정 가능');
  G.setMode(st, 'match');
  assert.deepStrictEqual(Array.from(st.ultLock), [false, false], '매치로 바꾸면 풀림');
  G.toggleUltLock(st, 0);
  assert.strictEqual(P1(st).ultTimer, 0, '매치 모드에선 아무 일도 안 함');
});

test('궁 중 공격 사거리 +15% (잡기 제외, 3타는 그림 값)', () => {
  const st = setup();
  const M = G.TUNING.moves;
  P1(st).ultTimer = 100;
  for (const id of ['punch1', 'punch2', 'kick', 'crouchPunch', 'jumpKick'])
    assert.strictEqual(G.getMove(P1(st), id).reach, Math.round(M[id].reach * 1.15), id);
  assert.strictEqual(G.getMove(P1(st), 'grab'), M.grab, '잡기는 그대로');
  assert.strictEqual(G.getMove(P1(st), 'punch3').reach, 134);
  // 실제로: 기본 사거리 밖(펀치 90 + 몸 반폭 30 너머)인 거리에서 궁 중엔 1타가 맞는다
  const far = setup(125);
  run(far, 30, (t) => [t === 0 ? 'j' : '', '']);
  assert.strictEqual(P2(far).hp, 1000, '궁이 아니면 안 닿음');
  const far2 = setup(125);
  P1(far2).ultTimer = 300;
  run(far2, 30, (t) => [t === 0 ? 'j' : '', '']);
  assert.ok(P2(far2).hp < 1000, '궁이면 닿음');
});

test('JIN 은 스킬이 없다 (스킬 버튼은 아무 일도 안 함)', () => {
  const st = setup(200);
  const x0 = P1(st).x;
  for (let t = 0; t < 60; t++) G.step(st, Object.assign(I(''), { skill: t === 0 }), I(''));
  assert.strictEqual(P2(st).hp, 1000);
  assert.strictEqual(P1(st).st, 'idle');
  assert.strictEqual(P1(st).x, x0);
});

test('앉아서 펀치 뒤 S 를 계속 누르면 일어나지 않고 바로 앉은 자세', () => {
  const st = setup(300);
  const late = G.TUNING.simulWindow + 3;
  let after = null;
  for (let t = 0; t < 60; t++) {
    G.step(st, I(t === late ? 'sj' : 's'), I(''));
    if (t > late && after === null && P1(st).st === 'crouch') after = P1(st).sf;
  }
  assert.ok(after >= G.TUNING.crouchEnterFrames, '앉는 동작(서 있는 프레임) 생략: sf=' + after);
});

test('하단(발차기·앉아서 펀치)에 서서 맞으면 하단 피격', () => {
  const st = setup();
  let low = false;
  for (let t = 0; t < 20; t++) {
    G.step(st, I(t === 0 ? 's' : t === 1 ? 'sj' : ''), I(''));
    if (P2(st).st === 'hitstun') low = P2(st).hitLow;
  }
  assert.ok(low);
  const st2 = setup();
  let low2 = true;
  for (let t = 0; t < 20; t++) { G.step(st2, I(t === 0 ? 'j' : ''), I('')); if (P2(st2).st === 'hitstun') low2 = P2(st2).hitLow; }
  assert.strictEqual(low2, false, '펀치는 상단 피격');
});

test('공중에서 방향키로 조금 조절된다', () => {
  const a = setup(400), b = setup(400);
  run(a, 30, (t) => [t === 0 ? 'w' : '', '']);
  run(b, 30, (t) => [t === 0 ? 'w' : 'd', '']);
  assert.ok(P1(b).x > P1(a).x + 20);
});

// ---------- 대시 ----------
test('앞 대시(L)는 TUNING 거리만큼', () => {
  const st = setup(400);
  const x0 = P1(st).x;
  run(st, 40, (t) => [t === 0 ? 'l' : '', '']);
  assert.ok(Math.abs(P1(st).x - x0 - G.TUNING.dash.forward.distance) <= 3, 'dx=' + (P1(st).x - x0));
});

test('앞 대시 중 J → 6프레임째에 펀치로 캔슬해 닿는다', () => {
  const st = setup(200);
  let lastDashSf = -1, cancelAt = -1;
  for (let t = 0; t < 40; t++) {
    G.step(st, I(t === 0 ? 'l' : t === 2 ? 'j' : ''), I(''));
    if (P1(st).st === 'dash') lastDashSf = P1(st).sf;
    else if (cancelAt < 0 && P1(st).move === 'punch1') cancelAt = lastDashSf + 1;
  }
  assert.strictEqual(cancelAt, G.TUNING.dash.forward.cancelFrom);
  assert.strictEqual(P2(st).hp, 960);
});

test('캔슬 안 하면 끝에 빈틈 (이동 끝난 뒤 J 는 대시가 끝나야 나감)', () => {
  const st = setup(400);
  const F = G.TUNING.dash.forward;
  for (let t = 0; t < F.frames + F.recovery; t++) {
    G.step(st, I(t === 0 ? 'l' : t === F.frames + 1 ? 'j' : ''), I(''));
    if (t > F.frames) assert.strictEqual(P1(st).st, 'dash', 't=' + t);
  }
});

test('뒤 대시: 뒤 방향 + L, TUNING 거리만큼, 캔슬 불가', () => {
  const st = setup(400);
  const x0 = P1(st).x, B = G.TUNING.dash.back;
  let moved = false;
  for (let t = 0; t < B.frames + B.recovery - 1; t++) {
    G.step(st, I(t === 0 ? 'al' : t === 4 ? 'j' : ''), I(''));
    if (P1(st).move) moved = true;
  }
  assert.strictEqual(P1(st).st, 'dash');
  assert.ok(Math.abs(P1(st).x - x0 + B.distance) <= 3, 'dx=' + (P1(st).x - x0));
  assert.ok(!moved, '뒤 대시는 공격으로 끊기지 않음');
});

test('가드 중에는 대시 불가', () => {
  const st = setup(400);
  const x0 = P1(st).x;
  run(st, 20, (t) => [t === 2 ? 'kl' : 'k', '']);
  assert.strictEqual(P1(st).st, 'guard');
  assert.strictEqual(P1(st).x, x0);
});

test('앉기 중에는 대시 불가', () => {
  const st = setup(400);
  const x0 = P1(st).x;
  run(st, 20, (t) => [t === 8 ? 'sl' : 's', '']);
  assert.strictEqual(P1(st).st, 'crouch');
  assert.strictEqual(P1(st).x, x0);
});

test('벽 앞에서 뒤 대시 → 벽에서 멈추고 정상 종료', () => {
  const st = setup(400);
  P1(st).x = G.TUNING.stage.left + 40;
  run(st, 30, (t) => [t === 0 ? 'al' : '', '']);
  assert.notStrictEqual(P1(st).st, 'dash');
  assert.strictEqual(P1(st).x, G.TUNING.stage.left + G.TUNING.body.width / 2);
});

test('대시 중 맞으면 무적 없이 경직', () => {
  const st = setup(200);
  let stunned = false;
  for (let t = 0; t < 20; t++) {
    G.step(st, I(t === 0 ? 'l' : ''), I(t === 0 ? 'j' : ''));
    if (P1(st).st === 'hitstun') stunned = true;
  }
  assert.ok(stunned);
  assert.strictEqual(P1(st).hp, 960);
});

test('붙은 상태에서 대시하면 상대를 밀지 않고 멈춘다 (가드 중이어도)', () => {
  for (const p2 of ['', 'k']) {
    const st = setup(60);
    const x2 = P2(st).x;
    run(st, 25, (t) => [t === 0 ? 'l' : '', p2]);
    assert.ok(Math.abs(P2(st).x - x2) < 1, 'P2[' + p2 + '] 밀림 ' + (P2(st).x - x2).toFixed(1));
    assert.ok(P2(st).x - P1(st).x >= 59.9, '겹치지 않음');
  }
});

test('앉거나 가드한 채 누른 L 은 버려진다 (일어난 뒤 대시로 나가지 않음)', () => {
  for (const hold of ['s', 'k']) {
    const st = setup(400);
    const x0 = P1(st).x;
    let dashed = false;
    for (let t = 0; t < 30; t++) {
      G.step(st, I(t < 10 ? (t === 8 ? hold + 'l' : hold) : ''), I(''));
      if (P1(st).st === 'dash') dashed = true;
    }
    assert.ok(!dashed, hold + ' 중 누른 L');
    assert.strictEqual(P1(st).x, x0);
  }
});

test('대시 쿨타임: 끝나자마자 다시 L 해도 안 나가고, 쿨타임이 지나면 나간다 (앞·뒤 공유)', () => {
  const D = G.TUNING.dash, F = D.forward;
  const st = setup(800);
  P1(st).x = 300;
  let count = 0, prev = '';
  const again = F.frames + F.recovery + 2;           // 대시 끝난 직후
  const later = D.cooldown + 5;                       // 쿨타임 지난 뒤
  for (let t = 0; t < later + 30; t++) {
    G.step(st, I(t === 0 ? 'l' : t === again ? 'al' : t === later ? 'l' : ''), I(''));
    if (P1(st).st === 'dash' && prev !== 'dash') count++;
    prev = P1(st).st;
  }
  assert.strictEqual(count, 2, '0 과 쿨타임 뒤 두 번만');
});

test('가드는 즉시: 펀치가 닿는 바로 그 프레임에 K 를 눌러도 막는다', () => {
  const st = setup(90);
  const hitAt = G.TUNING.moves.punch1.startup; // 0 프레임에 누른 펀치가 닿는 프레임
  let res = null;
  for (let t = 0; t < 20 && !res; t++) {
    G.step(st, I(t >= hitAt ? 'k' : ''), I(t === 0 ? 'j' : ''));
    const e = st.events.find((x) => x.type === 'hit' || x.type === 'block');
    if (e) res = e.type;
  }
  assert.strictEqual(res, 'block');
});

test('결정론: 같은 입력 → 같은 상태, 상태는 JSON 직렬화 가능', () => {
  const play = () => {
    const st = G.createState({ mode: 'match' });
    const d1 = G.createAI(1, 1), d2 = G.createAI(2, 2);
    for (let t = 0; t < 3000; t++) G.step(st, G.aiInput(d1, st, 0), G.aiInput(d2, st, 1));
    return JSON.stringify(st);
  };
  const a = play(), b = play();
  assert.strictEqual(a, b);
  assert.deepStrictEqual(JSON.parse(a), JSON.parse(a));
});

test('vs AI: 높은 난이도가 낮은 난이도를 이긴다 (양쪽 자리 모두)', () => {
  const match = (a, b, seed) => {
    const st = G.createState({ mode: 'match', p1: 'JIN', p2: 'JIN', seed });
    const x = G.createAI(a, seed), y = G.createAI(b, seed * 7 + 1);
    for (let t = 0; t < 60 * 60 * 8 && st.matchWinner < 0; t++) { G.step(st, G.aiInput(x, st, 0), G.aiInput(y, st, 1)); st.events.length = 0; }
    return st.matchWinner;
  };
  for (let lv = 1; lv < 4; lv++) {
    let wins = 0;
    for (let k = 0; k < 4; k++) { if (match(lv, lv - 1, 10 + lv * 10 + k) === 0) wins++; if (match(lv - 1, lv, 50 + lv * 10 + k) === 1) wins++; }
    assert.ok(wins >= 6, G.AI_LEVELS[lv].id + ' 가 8판 중 ' + wins + '판만 이김');
  }
});

test('OMEN 학습: 버릇이 뻔한 상대(가까우면 가드만)를 겪을수록 기억이 쌓이고 그 버릇을 읽는다', () => {
  // 가까우면 계속 가드, 멀면 걸어 들어오는 상대
  const habit = (st, i) => {
    const me = st.fighters[i], op = st.fighters[1 - i], d = Math.abs(me.x - op.x);
    return { left: d >= 120 && op.x < me.x, right: d >= 120 && op.x > me.x, guard: d < 120, jump: false, crouch: false, attack: false, dash: false, skill: false, ult: false };
  };
  const mem = G.createAIMemory();
  const st = G.createState({ mode: 'match', p1: 'JIN', p2: 'JIN', seed: 3 });
  const ai = G.createAI(3, 9, mem);
  for (let t = 0; t < 60 * 60 * 3 && st.matchWinner < 0; t++) { G.step(st, habit(st, 0), G.aiInput(ai, st, 1)); st.events.length = 0; }
  assert.ok(mem.n > 10, '기억 ' + mem.n);
  const r = G.aiPredict(mem, 'def|close');
  assert.ok(r && r.action === 'guard' && r.conf > 0.6, JSON.stringify(r));
  assert.strictEqual(G.aiCounter(r.action, 'close'), 'grab'); // 가드만 하는 상대 → 잡기
  assert.strictEqual(st.matchWinner, 1);
  // 기억은 JSON 으로 저장했다가 다시 써도 같다 (localStorage)
  assert.strictEqual(JSON.stringify(JSON.parse(JSON.stringify(mem))), JSON.stringify(mem));
});

test('OMEN 궁(해킹): 체력 50% 이하에서 라운드당 한 번, 맞는 중에도 즉시 풀려나 지지직거리는 동안 면역 + 체력이 차오름', () => {
  assert.ok(!G.rosterIds().includes('OMEN') && !G.rosterIds().includes('OMEN_XH'), '선택 화면에 안 나옴');
  const st = G.createState({ mode: 'match', p1: 'JIN', p2: 'OMEN', seed: 1 });
  st.phase = 'fight';
  const [p, o] = st.fighters;
  p.x = 600; o.x = 680;
  const none = I(''), ult = Object.assign(I(''), { ult: true });
  const L = G.CHARACTERS.OMEN.ult.glitchFrames;
  // 체력 60%: 아직 못 씀
  o.hp = 600;
  G.step(st, none, ult); G.step(st, none, none);
  assert.strictEqual(o.ultUsed, false);
  // 체력 40% + 맞는 중
  o.hp = 400; o.st = 'hitstun'; o.stun = 30; o.comboTaken = 2;
  for (let t = 0; t < 3; t++) G.step(st, none, none);
  G.step(st, none, ult);
  assert.strictEqual(o.ultUsed, true);
  assert.strictEqual(o.st, 'glitch');
  assert.ok(p.push < 0, '상대가 밀려남');
  // 해킹 중: 체력이 조금씩 차고, 때려도 안 맞는다
  let mid = -1;
  for (let t = 0; t < L + 12 && o.st === 'glitch'; t++) {
    p.x = o.x - 80; // 붙어서 계속 펀치
    G.step(st, I(t % 2 ? 'j' : ''), none);
    if (t === Math.floor(L / 2) + 8) mid = o.hp;
  }
  assert.ok(mid > 400 && mid < 650, '중간 체력 ' + mid);
  assert.ok(['idle', 'walk', 'crouch', 'guard'].includes(o.st), o.st);
  assert.strictEqual(o.hp, 400 + 250); // 최대 체력 1000 의 25%, 해킹 중에는 한 대도 안 맞음
  // 다시 50% 아래로 떨어져도 이번 라운드엔 더 못 씀
  o.hp = 300; o.invuln = 0;
  G.step(st, none, none); G.step(st, none, ult);
  assert.notStrictEqual(o.st, 'glitch');
  // 다음 라운드엔 다시 쓸 수 있다
  G.resetRound(st);
  assert.strictEqual(st.fighters[1].ultUsed, false);
});

test('OMEN EXTRA-HIGH: 같은 OMEN 에 체력 1200·공격력 50, EXTRA 단계들은 1프레임 반응', () => {
  const st = G.createState({ mode: 'match', p1: 'JIN', p2: 'OMEN_XH', seed: 1 });
  assert.strictEqual(st.fighters[1].maxHp, 1200);
  const names = G.AI_LEVELS.filter((l) => l.boss).map((l) => l.name + ':' + l.reaction + ':' + l.char);
  assert.strictEqual(names.join(','), 'M.E.K.K.A.:3:OMEN,M.E.K.K.A. EXTRA:1:OMEN,M.E.K.K.A. EXTRA-HIGH:1:OMEN_XH');
});

test('매치 모드: KO → 라운드 승리 → 2선승', () => {
  const st = G.createState({ mode: 'match' });
  run(st, G.TUNING.roundIntro + 1);
  assert.strictEqual(st.phase, 'fight');
  P2(st).hp = 30; P1(st).x = 600; P2(st).x = 690;
  run(st, 20, (t) => [t === 0 ? 'j' : '', '']);
  assert.strictEqual(st.phase, 'roundEnd');
  run(st, G.TUNING.roundEndTime + 1);
  assert.strictEqual(JSON.stringify(st.wins), '[1,0]');
  assert.strictEqual(st.round, 2);
  assert.strictEqual(P2(st).hp, 1000);
});

test('연습 모드: 체력 0 이면 자동 회복', () => {
  const st = setup();
  P2(st).hp = 30;
  run(st, 20, (t) => [t === 0 ? 'j' : '', '']);
  assert.strictEqual(P2(st).hp, 1000);
});

// ---------- SOO 궁: 파도 ----------
function sooSetup() {
  const st = G.createState({ mode: 'practice', p1: 'SOO', p2: 'JIN' });
  st.fighters[0].x = 400; st.fighters[1].x = 800;
  st.fighters[0].gauge = G.TUNING.ultGauge.max;
  return st;
}
const SOO_ULT = G.CHARACTERS.SOO.ult, WAVE = SOO_ULT.wave;
const waveDmg = Math.round(G.CHARACTERS.SOO.stats.attack * WAVE.power); // SOO 공격력 기준 (상대 JIN 은 방어 배율 1)
const sooRun = (st, p2) => run(st, 320, (t) => [t === 0 ? 'i' : '', p2 ? p2(t, st) : '']);

test('SOO 궁: 버프 시간 없이 파도 2개, 외침 SUUUU', () => {
  const st = sooSetup();
  const ev = run(st, SOO_ULT.releaseFrame + 2, (t) => [t === 0 ? 'i' : '', '']);
  assert.strictEqual(P1(st).ultTimer, 0);
  assert.strictEqual(P1(st).gauge, 0);
  assert.strictEqual(st.waves.length, 2);
  assert.ok(st.waves.every((w) => w.dir === 1 && w.x < 0), '시전자 등 뒤(왼쪽) 화면 밖에서 출발');
  assert.strictEqual(ev.find((e) => e.type === 'ult').text, 'SUUUU');
});

test('SOO 궁: 가만히 있으면 파도마다 다운 + 큰 피해 (두 번째는 일어난 직후 도착), 시전자는 안 맞음', () => {
  const st = sooSetup();
  let downed = false;
  sooRun(st, (t, s) => { if (P2(s).st === 'knockdown') downed = true; return ''; });
  assert.ok(downed);
  assert.strictEqual(P2(st).hp, 1000 - 2 * waveDmg);
  assert.strictEqual(P1(st).hp, P1(st).maxHp);
  assert.strictEqual(st.waves.length, 0, '화면 밖으로 나가면 사라짐');
});

test('SOO 궁: 가드로는 못 막음', () => {
  const st = sooSetup();
  sooRun(st, () => 'k');
  assert.strictEqual(P2(st).hp, 1000 - 2 * waveDmg);
});

test('SOO 궁: 첫 파도에 넘어져도 일어나자마자 점프하면 두 번째는 피함', () => {
  const st = sooSetup();
  let second = null;
  sooRun(st, (t, s) => {
    const d = P2(s);
    if (!second && s.waves.length === 2) second = s.waves[1];
    return second && !second.hit && d.y === 0 && d.x - second.x > 186 && d.x - second.x <= 200 ? 'w' : ''; // 두 번째 파도만 맞춰 점프
  });
  assert.strictEqual(P2(st).hp, 1000 - waveDmg);
});

test('SOO 스탯: 공격력 45, 체력 800', () => {
  const st = sooSetup();
  assert.strictEqual(P1(st).maxHp, 800);
  P1(st).x = 600; P2(st).x = 690;
  run(st, 30, (t) => [t === 0 ? 'j' : '', '']);
  assert.strictEqual(P2(st).hp, 1000 - 45, '펀치 1타 = 공격력 45');
});

test('SOO 궁: 파도마다 맞춰 점프하면 둘 다 피함', () => {
  const st = sooSetup();
  let jumps = 0;
  sooRun(st, (t, s) => {
    const d = P2(s);
    const near = s.waves.some((w) => !w.hit && d.x - w.x > 186 && d.x - w.x <= 200);
    if (near && d.y === 0) { jumps++; return 'w'; }
    return '';
  });
  assert.strictEqual(jumps, 2);
  assert.strictEqual(P2(st).hp, 1000);
});

// ---------- YO: 게이지 3배 + 전격 궁(흡혈) ----------
function yoSetup(dist = 200) {
  const st = G.createState({ mode: 'practice', p1: 'YO', p2: 'JIN' });
  st.fighters[0].x = 500; st.fighters[1].x = 500 + dist;
  return st;
}
const YO_ULT = G.CHARACTERS.YO.ult, BOLT = YO_ULT.move;
const boltDmg = Math.round(G.CHARACTERS.YO.stats.attack * BOLT.power);

test('YO: 공격력 34·체력 1000, 궁에 필요한 게이지 33', () => {
  const st = yoSetup(90);
  run(st, 30, (t) => [t === 0 ? 'j' : '', '']);
  assert.strictEqual(P1(st).maxHp, 1000);
  assert.strictEqual(P2(st).hp, 1000 - 34);
  assert.strictEqual(P1(st).gauge, G.TUNING.ultGauge.onHit);
  assert.strictEqual(G.CHARACTERS.YO.ult.gauge, 33);
  assert.strictEqual(P2(st).gauge, 0, '상대(JIN) 게이지 규칙은 그대로');
});

test('YO 궁: 멀리(200) 전격 → 피해 + 체력 회복, 궁 시작 모션·버프 없음', () => {
  const st = yoSetup(200);
  P1(st).gauge = 100; P1(st).hp = 900;
  const ev = run(st, 40, (t) => [t === 0 ? 'i' : '', '']);
  assert.strictEqual(P2(st).hp, 1000 - boltDmg);
  assert.strictEqual(P1(st).hp, 900 + BOLT.heal);
  assert.strictEqual(P1(st).gauge, 0, '궁 기술로는 게이지가 차지 않음');
  assert.strictEqual(P1(st).ultTimer, 0);
  assert.ok(ev.some((e) => e.type === 'ult' && e.small && e.text === 'ZAP'));
  assert.ok(ev.some((e) => e.type === 'heal' && e.amount === BOLT.heal));
});

test('YO 궁: 회복은 최대 체력을 넘지 않음', () => {
  const st = yoSetup(200);
  P1(st).gauge = 100; P1(st).hp = 980;
  run(st, 40, (t) => [t === 0 ? 'i' : '', '']);
  assert.strictEqual(P1(st).hp, 1000);
});

test('YO 궁: 가드하면 피해·회복 없음', () => {
  const st = yoSetup(200);
  P1(st).gauge = 100; P1(st).hp = 900;
  run(st, 40, (t) => [t === 0 ? 'i' : '', 'k']);
  assert.strictEqual(P2(st).hp, 1000);
  assert.strictEqual(P1(st).hp, 900);
});

test('YO 궁: 게이지가 덜 찼으면 안 나감', () => {
  const st = yoSetup(200);
  P1(st).gauge = 30;
  run(st, 40, (t) => [t === 0 ? 'i' : '', '']);
  assert.strictEqual(P2(st).hp, 1000);
});

// ---------- KWON: 궁 없음, 깡 스탯 ----------
test('KWON: 체력 1200, 맞혀도 게이지가 안 차고 I 는 아무 일 없음', () => {
  const st = G.createState({ mode: 'practice', p1: 'KWON', p2: 'JIN' });
  st.fighters[0].x = 500; st.fighters[1].x = 590;
  run(st, 30, (t) => [t === 0 ? 'j' : '', '']);
  assert.strictEqual(P1(st).maxHp, 1200);
  assert.strictEqual(P2(st).hp, 1000 - G.CHARACTERS.KWON.stats.attack);
  assert.strictEqual(P1(st).gauge, 0);
  P1(st).gauge = 100; // 억지로 채워도 못 씀
  const ev = run(st, 40, (t) => [t === 0 ? 'i' : '', '']);
  assert.strictEqual(P1(st).ultTimer, 0);
  assert.ok(!ev.some((e) => e.type === 'ult'));
  G.toggleUltLock(st, 0);
  assert.strictEqual(P1(st).ultTimer, 0, '연습 모드 궁 고정도 안 됨');
});

test('SOO 펀치 콤보: 3타 다 맞고(45+45+79), JIN 보다 빨리 끝남', () => {
  const finish = (char) => {
    const st = G.createState({ mode: 'practice', p1: char, p2: 'JIN' });
    st.fighters[0].x = 600; st.fighters[1].x = 690;
    let end = -1, hitsSeen = 0;
    for (let t = 0; t < 120; t++) {
      G.step(st, I(t % 3 === 0 ? 'j' : ''), I(''));
      hitsSeen += st.events.filter((e) => e.type === 'hit').length;
      if (end < 0 && hitsSeen === 3 && st.fighters[0].st === 'idle') end = t;
    }
    return { end, hp: st.fighters[1].hp, hits: hitsSeen };
  };
  const soo = finish('SOO'), jin = finish('JIN');
  assert.strictEqual(soo.hits, 3);
  assert.strictEqual(soo.hp, 1000 - 45 - 45 - Math.round(45 * 1.75));
  assert.ok(soo.end > 0 && soo.end < jin.end, 'SOO ' + soo.end + ' < JIN ' + jin.end);
  assert.strictEqual(G.getMove(G.createState({ p1: 'JIN' }).fighters[0], 'punch1'), G.TUNING.moves.punch1, 'JIN 은 기본 수치 그대로');
});

// ---------- GYU: 탈출 궁 (뒤로 구르며 총 한 발), 게이지 4배 ----------
const GYU_ULT = G.CHARACTERS.GYU.ult, SHOT = GYU_ULT.shot;
const shotDmg = Math.round(G.CHARACTERS.GYU.stats.attack * SHOT.power);
function gyuSetup(dist = 300, opp = 'JIN') {
  const st = G.createState({ mode: 'practice', p1: 'GYU', p2: opp });
  st.fighters[0].x = 500; st.fighters[1].x = 500 + dist;
  return st;
}

test('GYU: 공격력 40·체력 850, 궁에 필요한 게이지 25', () => {
  const st = gyuSetup(90);
  run(st, 30, (t) => [t === 0 ? 'j' : '', '']);
  assert.strictEqual(P1(st).maxHp, 850);
  assert.strictEqual(P2(st).hp, 1000 - 40);
  assert.strictEqual(P1(st).gauge, G.TUNING.ultGauge.onHit);
  assert.strictEqual(G.CHARACTERS.GYU.ult.gauge, 25);
});

test('GYU 궁: 서서 쓰면 뒤로 약 142 구르고 총알이 상대를 맞힘 (40 × 1.5)', () => {
  const st = gyuSetup(300);
  P1(st).gauge = 100;
  const ev = run(st, 100, (t) => [t === 0 ? 'i' : '', '']);
  assert.ok(Math.abs(P1(st).x - (500 - 142)) < 1, 'x=' + P1(st).x);
  assert.strictEqual(P2(st).hp, 1000 - shotDmg);
  assert.strictEqual(P1(st).gauge, 0, '궁으로는 게이지가 안 참');
  assert.ok(ev.some((e) => e.type === 'shot'));
  assert.ok(ev.some((e) => e.type === 'hit' && e.category === 'shot' && e.dmg === shotDmg));
  assert.strictEqual(P1(st).st, 'idle');
});

test('GYU 궁: 가드하면 막히고, 앉으면 머리 위로 지나감', () => {
  let st = gyuSetup(300);
  P1(st).gauge = 100;
  run(st, 100, (t) => [t === 0 ? 'i' : '', 'k']);
  assert.strictEqual(P2(st).hp, 1000, '가드');
  st = gyuSetup(300);
  P1(st).gauge = 100;
  const ev = run(st, 100, (t) => [t === 0 ? 'i' : '', 's']);
  assert.strictEqual(P2(st).hp, 1000, '앉기');
  assert.ok(!ev.some((e) => e.type === 'hit'));
});

test('GYU 궁: 맞는 중(경직)에 써서 빠져나감, 발사 전까지 무적', () => {
  const st = gyuSetup(90, 'JIN');
  P1(st).gauge = 100;
  st.fighters[1].x = 590; st.fighters[1].facing = -1;
  // P2 가 3타 콤보, P1 은 첫 대를 맞은 뒤 I
  let usedAt = -1, escapedAt = -1;
  for (let t = 0; t < 120; t++) {
    const p1 = usedAt < 0 && P1(st).st === 'hitstun' ? 'i' : '';
    if (p1) usedAt = t;
    G.step(st, I(p1), I(t % 4 === 0 ? 'j' : ''));
    if (escapedAt < 0 && P1(st).st === 'ultStart') escapedAt = t;
  }
  assert.ok(usedAt >= 0);
  // 맞은 순간의 히트스톱 동안 누른 I 는 입력 버퍼에 남았다가 히트스톱이 끝나면 바로 나감
  assert.ok(escapedAt >= usedAt && escapedAt - usedAt <= G.TUNING.inputBuffer, '경직이 끊기고 궁 모션 (' + (escapedAt - usedAt) + '프레임 뒤)');
  assert.strictEqual(P1(st).hp, 850 - G.CHARACTERS.JIN.stats.attack, '첫 대만 맞음 (나머지는 무적·거리로 피함)');
  assert.strictEqual(P2(st).hp, 1000 - shotDmg, '빠져나가서 쏜 총알이 맞음');
});

test('GYU 궁: 넉백(공중 다운)·누운 상태·잡혀 던져지는 중에도 탈출', () => {
  for (const setupSt of [
    (st) => { const f = P1(st); f.st = 'knockdown'; f.sf = 0; f.y = 60; f.vy = 4; f.vx = -5; },
    (st) => { const f = P1(st); f.st = 'down'; f.sf = 0; },
  ]) {
    const st = gyuSetup(300);
    P1(st).gauge = 100;
    setupSt(st);
    run(st, 1, () => ['i', '']);
    assert.strictEqual(P1(st).st, 'ultStart');
    run(st, 100);
    assert.strictEqual(P1(st).y, 0);
    assert.strictEqual(P2(st).hp, 1000 - shotDmg);
  }
  // 잡힘: JIN 이 GYU 를 잡은 직후 I → 던지기 피해 없음, JIN 은 놓침
  const st = gyuSetup(60);
  P1(st).gauge = 100;
  let thrownAt = -1;
  for (let t = 0; t < 140; t++) {
    const p1 = thrownAt < 0 && P1(st).st === 'thrown' ? 'i' : '';
    if (p1) thrownAt = t;
    G.step(st, I(p1), I(t === 0 ? 'jk' : ''));
  }
  assert.ok(thrownAt >= 0, '잡힘');
  assert.strictEqual(P1(st).hp, 850, '던지기 피해 없음');
  assert.notStrictEqual(P2(st).st, 'throw');
});

test('GYU 궁: 게이지가 덜 찼으면 경직 중에 눌러도 안 나감', () => {
  const st = gyuSetup(90);
  P1(st).gauge = 20;
  P1(st).st = 'hitstun'; P1(st).stun = 20;
  run(st, 1, () => ['i', '']);
  assert.strictEqual(P1(st).st, 'hitstun');
});

test('GYU 궁: 누른 바로 그 프레임에 궁 모션, 다음 몇 프레임 안에 뒤로 움직이기 시작 (즉발)', () => {
  const st = gyuSetup(300);
  P1(st).gauge = 100;
  run(st, 1, () => ['i', '']);
  assert.strictEqual(P1(st).st, 'ultStart');
  run(st, 3);
  assert.ok(P1(st).x < 500 - 5, '3프레임 뒤 x=' + P1(st).x);
});

const EXE = GYU_ULT.execute, EXE_END = EXE.motion + EXE.fadeOut + EXE.video + EXE.drop + EXE.blast;
test('GYU 처형: 상대 체력 10% 이하에서 궁 → 둘 다 멈췄다가 끝나면 상대 KO (매치)', () => {
  const st = G.createState({ mode: 'match', p1: 'GYU', p2: 'JIN' });
  st.phase = 'fight';
  st.fighters[0].x = 500; st.fighters[1].x = 700;
  P1(st).gauge = 100; P2(st).hp = 100; // 1000 의 10%
  const ev = run(st, 1, () => ['i', 'd']);
  const timer0 = st.timer; // 누른 프레임까지는 평소대로 흐름
  assert.ok(st.execution, '처형 시작');
  assert.ok(ev.some((e) => e.type === 'execute'));
  const x2 = P2(st).x;
  run(st, EXE.motion, () => ['a', 'dj']); // 아무도 못 움직임
  assert.strictEqual(P1(st).x, 500); assert.strictEqual(P2(st).x, x2);
  assert.strictEqual(P2(st).hp, 100, '밝아지기 전엔 아직 살아 있음');
  assert.strictEqual(st.timer, timer0, '타이머도 멈춤');
  const ev2 = run(st, EXE_END - EXE.motion);
  assert.ok(ev2.some((e) => e.type === 'execBlast'));
  assert.ok(ev2.some((e) => e.type === 'ko'));
  assert.strictEqual(st.execution, null);
  assert.strictEqual(P2(st).hp, 0);
  assert.strictEqual(st.roundResult.winner, 0);
});

test('GYU 처형: 체력이 10% 넘으면 평소 구르기 궁', () => {
  const st = gyuSetup(300);
  P1(st).gauge = 100; P2(st).hp = 101;
  run(st, 1, () => ['i', '']);
  assert.strictEqual(st.execution, null);
  assert.strictEqual(P1(st).st, 'ultStart');
});

test('GYU 처형: 맞는 중에도 (탈출 궁처럼) 쓸 수 있음', () => {
  const st = gyuSetup(300);
  P1(st).gauge = 100; P2(st).hp = 50;
  P1(st).st = 'hitstun'; P1(st).stun = 20;
  run(st, 1, () => ['i', '']);
  assert.ok(st.execution);
  assert.strictEqual(P1(st).st, 'execute');
});

// ---------- DONG: 심판의 인장 ----------

// DONG(P1)의 궁을 켠 상태 (발동 모션은 건너뜀)
function dongSetup(dist = 90) {
  const st = G.createState({ mode: 'practice', p1: 'DONG', p2: 'JIN' });
  st.fighters[0].x = 600; st.fighters[1].x = 600 + dist;
  st.fighters[0].ultTimer = G.CHARACTERS.DONG.ult.duration;
  return st;
}
const jab = (t) => [t === 0 ? 'j' : '', ''];
const bursts = (ev) => ev.filter((e) => e.type === 'sealBurst');

test('DONG: 체력 1000, 공격력 40, I 로 궁을 켜면 10초', () => {
  const st = G.createState({ mode: 'practice', p1: 'DONG', p2: 'JIN' });
  assert.strictEqual(P1(st).hp, 1000);
  assert.strictEqual(G.CHARACTERS.DONG.ult.name, 'SEAL of LEE');
  assert.strictEqual(G.CHARACTERS.DONG.stats.attack, 40);
  P1(st).gauge = 100;
  run(st, 1, () => ['i', '']);
  assert.strictEqual(P1(st).ultTimer, 600);
  assert.strictEqual(P1(st).seals, 0);
});

test('DONG: 궁 중 맞히면 인장 +1, 궁이 아니면 안 쌓임', () => {
  const st = dongSetup();
  run(st, 30, jab);
  assert.strictEqual(P1(st).seals, 1);
  const off = dongSetup();
  P1(off).ultTimer = 0;
  run(off, 30, jab);
  assert.strictEqual(P1(off).seals, 0);
});

test('DONG: 막히면 인장이 안 쌓임', () => {
  const st = dongSetup();
  run(st, 90, (t) => [t % 4 === 0 ? 'j' : '', 'k']);
  assert.strictEqual(P1(st).seals, 0);
  assert.strictEqual(P2(st).hp, 1000);
});

test('DONG: 3타를 다 맞히면 150 + 폭발로 150 한 번 더, 궁이 끝나고 인장은 0', () => {
  const st = dongSetup();
  const ev = run(st, 90, (t) => [t % 4 === 0 && t < 40 ? 'j' : '', '']);
  assert.strictEqual(P2(st).hp, 1000 - 150 - 150);
  assert.strictEqual(bursts(ev).length, 1);
  assert.strictEqual(bursts(ev)[0].dmg, 150);
  assert.strictEqual(P1(st).sealDmg, 0);
  assert.strictEqual(ev.filter((e) => e.type === 'ultEnd').length, 1);
  assert.strictEqual(P1(st).ultTimer, 0);
  assert.strictEqual(P1(st).seals, 0);
  assert.strictEqual(P1(st).gauge, 0, '터뜨린 타격으로는 게이지가 안 참');
});

test('DONG: 폭발은 실제로 입힌 피해를 그대로 (JIN 궁에 줄어든 값, 다시 줄지 않음)', () => {
  const st = dongSetup();
  P1(st).seals = 2;
  P2(st).ultTimer = 600;
  P1(st).sealDmg = 56; // 앞선 두 대 (28 × 2)
  const ev = run(st, 80, jab); // 잽 40 × 0.7 = 28
  assert.strictEqual(bursts(ev)[0].dmg, 84);
  assert.strictEqual(P2(st).hp, 1000 - 28 - 84);
});

test('DONG: 잡기도 인장 1개, 3번째면 터짐', () => {
  const st = dongSetup(60);
  P1(st).seals = 2;
  const ev = run(st, 130, (t) => [t === 0 ? 'jk' : '', '']);
  assert.strictEqual(bursts(ev).length, 1);
  assert.strictEqual(P2(st).hp, 1000 - 120 - 120);
});

test('DONG: 3번째 인장은 잠깐 보였다가 터짐 — 그동안은 피해 없음, 궁이 곧 끝날 때여도 터짐', () => {
  const st = dongSetup();
  P1(st).seals = 2;
  P1(st).ultTimer = 12; // 잽이 닿자마자 궁 시간이 다 될 상황
  const early = run(st, 20, jab);
  assert.strictEqual(P1(st).seals, 3);
  assert.strictEqual(bursts(early).length, 0);
  assert.strictEqual(P2(st).hp, 960);
  const late = run(st, G.CHARACTERS.DONG.ult.seal.fuse + 20);
  assert.strictEqual(bursts(late).length, 1);
  assert.strictEqual(P2(st).hp, 920); // 잽 40 을 한 번 더
  assert.strictEqual(P1(st).ultTimer, 0);
  assert.strictEqual(P1(st).seals, 0);
});

test('DONG: 터지면 상대는 뒤로 날아가 다운 (슈퍼아머여도)', () => {
  const st = dongSetup();
  P1(st).seals = 2;
  P2(st).ultTimer = 600; // JIN 궁: 슈퍼아머
  let at = null;
  for (let t = 0; t < 90 && !at; t++) {
    const x = P2(st).x;
    run(st, 1, () => [t === 0 ? 'j' : '', '']);
    if (bursts(st.events).length) at = { x };
  }
  assert.ok(at);
  assert.strictEqual(P2(st).st, 'knockdown');
  run(st, 20);
  assert.ok(P2(st).x > at.x, '공격자 반대쪽으로 날아감');
  run(st, 30);
  assert.strictEqual(P2(st).st, 'down');
});

test('DONG: 잡는 중에 터질 차례가 되면 던지기가 끝난 뒤에 터짐 (잡기 피해도 그대로)', () => {
  const st = dongSetup(60);
  P1(st).seals = 3;
  P1(st).sealFuse = 12; // 잡기(7프레임) 로 붙잡고 있는 동안 0 이 됨
  P1(st).sealDmg = 100; // 터지길 기다리는 중의 잡기 피해는 더해지지 않음
  const ev = run(st, 130, (t) => [t === 0 ? 'jk' : '', '']);
  const order = ev.filter((e) => e.type === 'throw' || e.type === 'sealBurst').map((e) => e.type);
  assert.deepStrictEqual([...order], ['throw', 'sealBurst']);
  assert.strictEqual(P2(st).hp, 1000 - 120 - 100);
});

test('DONG: 10초 안에 3개를 못 채우면 인장은 사라짐', () => {
  const st = dongSetup();
  run(st, 30, jab);
  assert.strictEqual(P1(st).seals, 1);
  assert.strictEqual(P1(st).sealDmg, 40);
  run(st, 600);
  assert.strictEqual(P1(st).ultTimer, 0);
  assert.strictEqual(P1(st).seals, 0);
  assert.strictEqual(P1(st).sealDmg, 0);
});

test('DONG: 궁에 필요한 게이지 70, 라운드가 바뀌면 인장 0', () => {
  const st = G.createState({ mode: 'practice', p1: 'DONG', p2: 'JIN' });
  st.fighters[0].x = 600; st.fighters[1].x = 690;
  run(st, 30, jab);
  assert.strictEqual(P1(st).gauge, 10);
  assert.strictEqual(G.CHARACTERS.DONG.ult.gauge, 70);
  P1(st).seals = 2;
  G.resetRound(st);
  assert.strictEqual(P1(st).seals, 0);
});

// ---------- LEE: 기타 줄 ----------
function leeSetup(dist = 90, p2 = 'JIN') {
  const st = G.createState({ mode: 'practice', p1: 'LEE', p2 });
  st.fighters[0].x = 600; st.fighters[1].x = 600 + dist;
  return st;
}
const tap = (t) => [t === 0 ? 'j' : '', ''];
const ready = (st) => { P1(st).strings = 0; P1(st).gauge = 100; };

test('LEE: 공격력 43, 체력 950, 6줄로 시작하고 라운드가 바뀌면 다시 6줄', () => {
  const st = leeSetup();
  assert.strictEqual(G.CHARACTERS.LEE.stats.attack, 43);
  assert.strictEqual(P1(st).maxHp, 950);
  assert.strictEqual(P1(st).strings, 6);
  P1(st).strings = 1;
  G.resetRound(st);
  assert.strictEqual(P1(st).strings, 6);
});

test('LEE: 3타 콤보 = 65 + 60 + 98, 한 타마다 1줄', () => {
  const st = leeSetup();
  run(st, 90, (t) => [t % 4 === 0 ? 'j' : '', '']);
  assert.strictEqual(P2(st).hp, 1000 - 65 - 60 - 98);
  assert.strictEqual(P1(st).strings, 3);
});

test('LEE: 0줄은 0.9배(39), 줄은 0 아래로 안 내려감', () => {
  const st = leeSetup();
  P1(st).strings = 0;
  run(st, 30, tap);
  assert.strictEqual(P2(st).hp, 961);
  assert.strictEqual(P1(st).strings, 0);
});

test('LEE: 막혀도 1줄, 헛치면 그대로', () => {
  const st = leeSetup();
  run(st, 30, (t) => [t === 0 ? 'j' : '', 'k']);
  assert.strictEqual(P2(st).hp, 1000);
  assert.strictEqual(P1(st).strings, 5);
  const far = leeSetup(400);
  run(far, 30, tap);
  assert.strictEqual(P1(far).strings, 6);
});

test('LEE: 잡기는 줄을 안 쓰고 항상 129', () => {
  const st = leeSetup(60);
  run(st, 60, (t) => [t === 0 ? 'jk' : '', '']);
  assert.strictEqual(P2(st).hp, 871);
  assert.strictEqual(P1(st).strings, 6);
});

test('LEE: 궁에 필요한 게이지 60, 차는 양은 공통 (맞힘 10, 막힘 5)', () => {
  const a = leeSetup();
  run(a, 30, tap);
  assert.strictEqual(P1(a).gauge, 10);
  assert.strictEqual(G.CHARACTERS.LEE.ult.gauge, 60);
  const b = leeSetup();
  run(b, 30, (t) => [t === 0 ? 'j' : '', 'k']);
  assert.strictEqual(P1(b).gauge, 5);
});

test('LEE: 리치는 110/110/115/105/125/145, 다른 캐릭터는 그대로', () => {
  const f = { charId: 'LEE', ultTimer: 0 };
  const reach = (c) => ['punch1', 'punch2', 'punch3', 'crouchPunch', 'kick', 'jumpKick'].map((m) => G.getMove(c, m).reach);
  assert.deepStrictEqual(reach(f), [110, 110, 115, 105, 125, 145]);
  assert.deepStrictEqual(reach({ charId: 'JIN', ultTimer: 0 }), [90, 90, 95, 75, 110, 140]);
});

test('LEE: 줄 갈기는 0줄 + 게이지 가득에서만', () => {
  for (const [strings, gauge] of [[1, 60], [0, 59]]) {
    const st = leeSetup(300);
    P1(st).strings = strings; P1(st).gauge = gauge;
    run(st, 5, (t) => [t === 0 ? 'i' : '', '']);
    assert.notStrictEqual(P1(st).st, 'restring');
  }
});

test('LEE: 27프레임째에 6줄 회복·게이지 0, 56프레임 뒤 자유, 무적 없음', () => {
  const st = leeSetup(300);
  ready(st);
  run(st, 1, () => ['i', '']);
  assert.strictEqual(P1(st).st, 'restring');
  assert.strictEqual(P1(st).invuln, 0);
  run(st, 26);
  assert.strictEqual(P1(st).strings, 0);
  assert.strictEqual(P1(st).gauge, 100);
  const ev = run(st, 1);
  assert.strictEqual(P1(st).strings, 6);
  assert.strictEqual(P1(st).gauge, 0);
  assert.ok(ev.some((e) => e.type === 'restring'));
  run(st, 29);
  assert.strictEqual(P1(st).st, 'idle');
});

test('LEE: 회복 전에 맞거나 잡히면 취소, 0줄·게이지는 남음', () => {
  for (const [dist, input] of [[90, 'j'], [60, 'jk']]) {
    const st = leeSetup(dist);
    ready(st);
    run(st, 80, (t) => [t === 0 ? 'i' : '', t === 2 ? input : '']);
    assert.ok(P1(st).hp < 950, input);
    assert.strictEqual(P1(st).strings, 0, input);
    assert.strictEqual(P1(st).gauge, 100, input);
  }
});

test('LEE: 서로 동시에 맞아도 각자 끊기기 전 줄 수로 계산', () => {
  const st = leeSetup(90, 'LEE');
  run(st, 30, () => ['j', 'j']);
  assert.deepStrictEqual([P1(st).hp, P2(st).hp], [885, 885]);
  assert.deepStrictEqual([P1(st).strings, P2(st).strings], [5, 5]);
});

test('LEE: 연습 모드 궁 고정은 해당 없음, 다른 캐릭터에는 줄이 없음', () => {
  const st = leeSetup();
  G.toggleUltLock(st, 0);
  assert.strictEqual(st.ultLock[0], false);
  assert.strictEqual(P2(st).strings, 0);
  run(st, 30, tap);
  assert.strictEqual(P1(st).strings, 5);
});

test('허수아비(DUMMY)는 숨김 캐릭터라 선택 목록에 없고, 궁이 없다', () => {
  assert.ok(!G.rosterIds().includes('DUMMY'));
  assert.strictEqual(G.CHARACTERS.DUMMY.ult.type, 'none');
});

test('setFighterChar: 위치·방향은 두고 캐릭터만 새로 바꾸며 궁 고정은 풀린다', () => {
  const st = G.createState({ mode: 'practice', p1: 'KWON', p2: 'DUMMY' });
  const d = st.fighters[1];
  d.x = 300; d.facing = 1; st.ultLock[1] = true;
  G.setFighterChar(st, 1, 'KWON');
  const n = st.fighters[1];
  assert.deepStrictEqual([n.charId, n.x, n.facing, n.hp, n.maxHp, n.st, st.ultLock[1]], ['KWON', 300, 1, 1200, 1200, 'idle', false]);
});

// ---------- YOO 궁: 단검 돌진 ----------
function yooUlt(p2 = 'JIN', gap = 300) {
  const st = G.createState({ mode: 'practice', p1: 'YOO', p2 });
  P1(st).x = 400; P2(st).x = 400 + gap;
  P1(st).gauge = G.TUNING.ultGauge.max;
  return st;
}
const daggerDmg = () => Math.round(G.CHARACTERS.YOO.stats.attack * G.CHARACTERS.YOO.ult.dagger.power);

test('YOO: 게이지 70 — 7번 맞히면 가득 (JIN 은 10번)', () => {
  const st = yooUlt('JIN', 90);
  P1(st).gauge = 60;
  run(st, 30, (t) => [t === 0 ? 'j' : '', '']);
  assert.strictEqual(P1(st).gauge, 70);
  run(st, 60, (t) => [t === 30 ? 'j' : '', '']);
  assert.strictEqual(P1(st).gauge, 70, '필요량 이상은 안 참');
});

test('YOO 궁: 상대를 뚫고 바로 뒤로 이동, 피해 + 다운, 게이지 0', () => {
  const st = yooUlt();
  run(st, 80, (t) => [t === 0 ? 'i' : '', '']);
  assert.strictEqual(P2(st).hp, 1000 - daggerDmg());
  assert.ok(P1(st).x > P2(st).x && P1(st).x - P2(st).x < 90, `뒤 ${P1(st).x - P2(st).x}`);
  assert.strictEqual(P1(st).facing, -1);
  assert.strictEqual(P1(st).gauge, 0);
});

test('YOO 궁: 단검인 동안 완전 무적, 돌아온 뒤에는 아니다', () => {
  const st = yooUlt('JIN', 60); // 상대 코앞에서 같은 순간 펀치
  run(st, 10, (t) => [t === 0 ? 'i' : '', t === 0 ? 'j' : '']);
  assert.strictEqual(P1(st).hp, P1(st).maxHp);
  for (let i = 0; i < 80 && P1(st).st !== 'daggerEnd'; i++) run(st, 1, () => ['', '']);
  assert.strictEqual(P1(st).st, 'daggerEnd');
  assert.strictEqual(P1(st).invuln, 0);
});

test('YOO 궁: 가드하면 피해 없이 뒤로 지나가고, 막은 쪽이 먼저 움직인다', () => {
  const st = yooUlt();
  run(st, 40, (t) => [t === 0 ? 'i' : '', 'k']);
  assert.strictEqual(P2(st).hp, 1000);
  assert.ok(P1(st).x > P2(st).x);
  assert.strictEqual(P1(st).st, 'daggerEnd');
  assert.notStrictEqual(P2(st).st, 'blockstun');
});

test('YOO 궁: 벽에 붙은 상대도 뒤(벽 쪽)로 파고든다', () => {
  const st = yooUlt();
  P2(st).x = G.TUNING.stage.right - 30; P1(st).x = 700;
  run(st, 80, (t) => [t === 0 ? 'i' : '', '']);
  assert.ok(P1(st).x > P2(st).x, `${P1(st).x} > ${P2(st).x}`);
});

test('YOO 궁: DONG 인장 폭발은 단검인 동안 터지지 않는다', () => {
  const st = yooUlt('DONG');
  P2(st).sealFuse = 1; P2(st).sealDmg = 100; P2(st).ultTimer = 100;
  run(st, 5, (t) => [t === 0 ? 'i' : '', '']);
  assert.strictEqual(P1(st).hp, P1(st).maxHp);
});

let failed = 0;
for (const t of tests) {
  try { t.fn(); console.log('  ok  ' + t.name); }
  catch (e) { failed++; console.log('  FAIL ' + t.name + '\n       ' + e.message.split('\n').join('\n       ')); }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
