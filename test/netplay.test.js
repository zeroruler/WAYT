'use strict';
// node test/netplay.test.js — 롤백 넷코드 검증.
// 두 사람을 가짜 연결(지연·흔들림 있음)로 이어 랜덤 입력으로 대전시킨 뒤,
// 1) 두 사람의 최종 상태가 같은지  2) 실제 입력을 지연 없이 그대로 넣은 기준 실행과 같은지 확인한다.
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

function load() {
  const ctx = vm.createContext({ console, structuredClone, performance, location: { search: '', hostname: 'x', port: '', protocol: 'http:', origin: '' }, window: {} });
  for (const f of ['tuning', 'characters', 'maps', 'sim', 'net']) {
    const file = path.join(__dirname, '..', 'src', f + '.js');
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
  }
  return vm.runInContext('({ createState, step, createNetplay, decodeInput, encodeInput, roomCodeChar })', ctx);
}
const G = load();

function rng(seed) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const KEYS = ['', 'd', 'a', 'j', 'jk', 'k', 's', 'sj', 'w', 'l', 'dj', 'i'];
const toInput = (s) => ({ left: s.includes('a'), right: s.includes('d'), jump: s.includes('w'), crouch: s.includes('s'), attack: s.includes('j'), guard: s.includes('k'), dash: s.includes('l'), ult: s.includes('i'), skill: false });
const clean = (st) => { const c = JSON.parse(JSON.stringify(st)); delete c.events; return JSON.stringify(c); };

// loss: P2P 입력 패킷을 잃어버릴 확률, unordered: P2P 처럼 순서가 바뀔 수 있음.
// 마지막 60프레임은 손실 없이 돌려서 잃어버린 입력이 재전송으로 모두 채워지게 한다.
function runMatch({ seed, frames, latency, jitter, loss = 0, unordered = false }) {
  const r = rng(seed);
  let now = 0;
  const peers = [0, 1].map((slot) => {
    const inbox = [];
    return { slot, inbox, state: G.createState({ mode: 'match', seed: 7 }), applied: new Map(), cur: '', hold: 0 };
  });
  peers.forEach((p, i) => {
    const other = peers[1 - i];
    let lastAt = 0;
    const ordered = (m) => { // 서버 중계(WebSocket): 순서는 지키되 지연은 흔들린다
      lastAt = Math.max(lastAt, now + latency + Math.floor(r() * jitter));
      other.inbox.push({ at: lastAt, m: JSON.parse(JSON.stringify(m)) });
    };
    p.conn = {
      slot: p.slot,
      send(m) {
        const lossy = now < frames;
        if (lossy && loss && r() < loss) return;
        if (!(lossy && unordered)) return ordered(m);
        other.inbox.push({ at: now + latency + Math.floor(r() * jitter), m: JSON.parse(JSON.stringify(m)) });
        other.inbox.sort((x, y) => x.at - y.at);
      },
      sendReliable: ordered,
    };
    p.net = G.createNetplay(p.conn, 2);
  });
  const sample = (p) => () => {
    if (p.hold-- <= 0) { p.cur = KEYS[Math.floor(r() * KEYS.length)]; p.hold = 2 + Math.floor(r() * 10); }
    return toInput(p.cur);
  };
  const deliver = (p, all) => { while (p.inbox.length && (all || p.inbox[0].at <= now)) p.net.receive(p.inbox.shift().m); };

  for (now = 0; now < frames + 60; now++) {
    for (const p of peers) {
      deliver(p, false);
      p.net.reconcile(p.state);
      assert.ok(p.net.advance(p.state, sample(p), () => {}), 'stalled at ' + now);
    }
  }
  // 남은 메시지 모두 전달 → 마지막 되감기
  for (const p of peers) { deliver(p, true); p.net.reconcile(p.state); }
  return peers;
}

let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + e.message); }
}

test('초대 코드 입력: 한/영 상태와 상관없이 키 위치로 영문·숫자', () => {
  assert.strictEqual(G.roomCodeChar('KeyA'), 'A'); // 한글 자판에선 ㅁ 이지만 같은 키
  assert.strictEqual(G.roomCodeChar('KeyZ'), 'Z');
  assert.strictEqual(G.roomCodeChar('Digit7'), '7');
  assert.strictEqual(G.roomCodeChar('Numpad2'), '2');
  for (const code of ['KeyO', 'KeyI', 'Digit0', 'Digit1', 'Numpad0']) assert.strictEqual(G.roomCodeChar(code), '', code); // 코드에 안 쓰는 헷갈리는 글자
  for (const code of ['Space', 'ShiftLeft', 'Minus', 'NumpadEnter', 'Lang1', 'F5', '', undefined]) assert.strictEqual(G.roomCodeChar(code), '', String(code));
});

for (const [latency, jitter] of [[0, 1], [3, 2], [5, 4], [9, 4]]) {
  test(`지연 ${latency}+${jitter}프레임: 두 화면 최종 상태가 같다`, () => {
    const [a, b] = runMatch({ seed: 42 + latency, frames: 900, latency, jitter });
    assert.strictEqual(a.state.frame, b.state.frame);
    assert.strictEqual(clean(a.state), clean(b.state));
    assert.ok(!a.net.desync && !b.net.desync, '해시 비교에서 어긋남 감지');
    if (latency >= 3) assert.ok(a.net.rollbacks > 0 || b.net.rollbacks > 0, '되감기가 한 번도 안 일어남 (테스트가 의미 없음)');
  });
}

for (const [loss, latency, jitter] of [[0.1, 3, 6], [0.3, 4, 8]]) {
  test(`P2P 처럼 ${loss * 100}% 손실 + 순서 바뀜 (지연 ${latency}+${jitter}): 두 화면 최종 상태가 같다`, () => {
    const [a, b] = runMatch({ seed: 7 + latency, frames: 900, latency, jitter, loss, unordered: true });
    assert.strictEqual(a.state.frame, b.state.frame);
    assert.strictEqual(clean(a.state), clean(b.state));
    assert.ok(!a.net.desync && !b.net.desync, '해시 비교에서 어긋남 감지');
    assert.ok(a.net.rollbacks > 0, '되감기가 한 번도 안 일어남');
  });
}

test('지연 6+4프레임: 지연 없이 같은 입력으로 돌린 결과와 같다', () => {
  // 같은 시드로 지연 있는 판과 지연 0 판을 돌린다. 입력 생성은 각 피어가 프레임마다 한 번씩 같은 순서로 하므로
  // 난수 소비 순서가 지연에 따라 달라지지 않도록 입력용 난수를 따로 둔다.
  const run = (latency, jitter) => {
    const ir = [rng(1001), rng(2002)];
    let now = 0;
    const peers = [0, 1].map((slot) => ({ slot, inbox: [], state: G.createState({ mode: 'match', seed: 7 }), cur: '', hold: 0 }));
    const jr = rng(9);
    peers.forEach((p, i) => {
      const other = peers[1 - i];
      let lastAt = 0;
      p.conn = { slot: p.slot, send(m) { lastAt = Math.max(lastAt, now + latency + Math.floor(jr() * jitter)); other.inbox.push({ at: lastAt, m: JSON.parse(JSON.stringify(m)) }); } };
      p.net = G.createNetplay(p.conn, 2);
      p.sample = () => { if (p.hold-- <= 0) { p.cur = KEYS[Math.floor(ir[i]() * KEYS.length)]; p.hold = 2 + Math.floor(ir[i]() * 10); } return toInput(p.cur); };
    });
    const deliver = (p, all) => { while (p.inbox.length && (all || p.inbox[0].at <= now)) p.net.receive(p.inbox.shift().m); };
    for (now = 0; now < 900; now++) for (const p of peers) { deliver(p, false); p.net.reconcile(p.state); p.net.advance(p.state, p.sample, () => {}); }
    for (const p of peers) { deliver(p, true); p.net.reconcile(p.state); }
    return peers;
  };
  const slow = run(6, 4), fast = run(0, 1);
  assert.strictEqual(clean(slow[0].state), clean(fast[0].state));
  assert.strictEqual(clean(slow[1].state), clean(fast[1].state));
  assert.ok(slow[0].net.rollbacks > 0);
  const hp = slow[0].state.fighters.map((f) => f.hp);
  assert.ok(hp[0] < 1000 || hp[1] < 1000 || slow[0].state.round > 1, '아무도 안 맞음 (테스트가 의미 없음)');
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
