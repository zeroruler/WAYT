'use strict';
// 온라인 대전: 방 서버(server/worker.js, Cloudflare Durable Object) 로 상대를 만나고, 가능하면 WebRTC 로
// 직접 연결(P2P)해서 입력을 주고받는다. P2P 가 안 되면 서버 중계로 그대로 간다. 게임은 입력만 주고받는 롤백 넷코드 (createNetplay) —
// 시뮬레이션이 결정론적이라 같은 프레임에 같은 두 입력으로 step 하면 화면이 똑같이 흘러간다.
//
// 메시지 (클라이언트끼리):
//   cursor{i}  lock{char}  unlock            캐릭터 선택
//   start{chars, map, seed}                  방장(slot 0)이 대전 시작을 알림
//   in{s, bs, k, a}                          s 프레임부터의 내 입력들(비트마스크), k = 상대 입력 받은 데까지, a = 앞선 프레임 수
//   rtc{sdp | cand}                          WebRTC P2P 연결 협상 (src/p2p.js)
//   ping{s} / pong{s}                        왕복 지연 측정
//   sum{f, h}                                동기화 확인용 상태 해시
//   rematch                                  대전 끝 → 캐릭터 선택으로

// 방 서버 주소: ?server=URL > window.WAYT_SERVER > 로컬 개발이면 :8787 > 같은 출처
function serverBase() {
  const q = new URLSearchParams(location.search).get('server');
  if (q) return q.replace(/\/$/, '');
  if (window.WAYT_SERVER) return window.WAYT_SERVER.replace(/\/$/, '');
  if (location.protocol === 'file:') return 'http://localhost:8787';
  const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (local && location.port !== '8787') return location.protocol + '//' + location.hostname + ':8787';
  return location.origin;
}

const ROOM_CODE_LEN = 6;
const normalizeRoomCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/[01OI]/g, '');
// 코드 입력: 글자(e.key)가 아니라 키 위치(e.code)로 읽는다 → 한/영 상태와 상관없이 영문·숫자. 쓸 수 없는 키면 ''
const roomCodeChar = (code) => normalizeRoomCode((/^(?:Key([A-Z])|(?:Digit|Numpad)([0-9]))$/.exec(code) || []).slice(1).join(''));

async function createRoom() {
  const res = await fetch(serverBase() + '/api/rooms', { method: 'POST' });
  if (!res.ok) throw new Error('server ' + res.status);
  return (await res.json()).code;
}

// handlers.onMessage(m), handlers.onClose(reason)  — reason: 'notFound' | 'full' | 'lost'
function connectRoom(code, handlers) {
  const ws = new WebSocket(serverBase().replace(/^http/, 'ws') + '/api/rooms/' + code + '/ws');
  const conn = {
    code, slot: -1, closed: false,
    send(obj) { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); },
    close() { conn.closed = true; try { ws.close(1000); } catch (e) { /* 무시 */ } },
  };
  let failReason = 'lost';
  ws.onmessage = (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch (err) { return; }
    if (m.t === 'welcome') conn.slot = m.slot;
    if (m.t === 'error') { failReason = m.reason; return; }
    handlers.onMessage(m);
  };
  ws.onclose = () => {
    if (conn.closed) return;
    conn.closed = true;
    handlers.onClose(failReason);
  };
  return conn;
}

// ---------- 입력 인코딩 ----------

function encodeInput(inp) {
  let b = 0;
  BUTTONS.forEach((k, i) => { if (inp[k]) b |= 1 << i; });
  return b;
}
function decodeInput(b) {
  const o = {};
  BUTTONS.forEach((k, i) => { o[k] = !!(b & (1 << i)); });
  return o;
}

// ---------- 롤백 넷코드 ----------
// 상대 입력을 기다리지 않는다. 아직 안 온 상대 입력은 "마지막으로 받은 입력 그대로"라고 예측해서 진행하고,
// 실제 입력이 도착했는데 예측과 다르면 그 프레임 직전 상태로 되돌려(rollback) 지금 프레임까지 다시 계산한다.
// 시뮬레이션이 결정론적이고 상태가 객체 하나라서 가능하다 (SPEC 6장).
//
// 입력은 P2P(WebRTC, 빠르지만 잃어버리거나 순서가 바뀔 수 있음) 또는 서버 중계로 간다. 그래서 매번
// "상대가 아직 받았다고 알려 주지 않은 내 입력 전부"를 다시 보낸다: in{s 시작 프레임, bs 입력들, k 받은 데까지, a 앞선 정도}
//   delay: 내 입력을 몇 프레임 뒤에 적용할지. 작게 두면 반응이 빠르고 대신 되감기가 잦다.
//   NET_MAX_ROLLBACK: 상대 확정 입력보다 이만큼 넘게 앞서면 멈추고 기다린다 (연결이 많이 느릴 때).
// conn: { slot, send(obj) 빠른 길, sendReliable(obj) 확실한 길(없으면 send) }
const NET_MAX_ROLLBACK = 15;
const NET_MAX_RESEND = 60; // 한 번에 다시 보내는 입력 최대 개수

function createNetplay(conn, delay = 2) {
  const local = new Map(), remote = new Map(), used = new Map(), snaps = new Map();
  for (let f = 1; f <= delay; f++) { local.set(f, 0); remote.set(f, 0); }
  let remoteHead = delay;  // 여기까지는 상대 입력이 빠짐없이 확정
  let peerAck = delay;     // 상대가 여기까지 내 입력을 받았다
  let rollbackFrom = 0;    // 예측이 틀린 가장 이른 프레임 (0 = 없음)
  let remoteAdv = 0, waitBudget = 0;
  const pendingSums = [], mySums = new Map(), theirSums = new Map();
  const reliable = (obj) => (conn.sendReliable ? conn.sendReliable(obj) : conn.send(obj));

  const np = {
    delay, stalled: 0, desync: false, rollbacks: 0, maxRollback: 0, ping: 0,

    receive(m) {
      if (m.t === 'in') {
        if (m.k > peerAck) peerAck = m.k;
        remoteAdv = m.a || 0;
        m.bs.forEach((b, i) => {
          const f = m.s + i;
          if (f <= remoteHead || remote.has(f)) return; // 이미 받음
          remote.set(f, b);
          const u = used.get(f);
          if (u != null && u !== b && (!rollbackFrom || f < rollbackFrom)) rollbackFrom = f;
        });
        while (remote.has(remoteHead + 1)) remoteHead++;
      } else if (m.t === 'sum') {
        if (mySums.has(m.f)) { if (mySums.get(m.f) !== m.h) np.desync = true; mySums.delete(m.f); }
        else theirSums.set(m.f, m.h);
      } else if (m.t === 'ping') conn.send({ t: 'pong', s: m.s });
      else if (m.t === 'pong') np.ping = Math.round(performance.now() - m.s);
    },

    // 매 화면 프레임 처음에: 틀린 예측이 있으면 되감아서 지금 프레임까지 다시 계산
    reconcile(state) {
      if (!rollbackFrom) return;
      const from = rollbackFrom, target = state.frame;
      rollbackFrom = 0;
      if (from > target || !snaps.has(from)) return;
      restoreState(state, snaps.get(from));
      while (state.frame < target) {
        const n = state.frame + 1;
        snaps.set(n, structuredClone(state));
        step(state, ...inputsFor(n)); // 다시 계산할 때 나온 이벤트(이펙트)는 이미 보여 줬으므로 버린다
      }
      np.rollbacks++;
      np.maxRollback = Math.max(np.maxRollback, target - from + 1);
      checkSums(state);
    },

    // 한 프레임 진행. 너무 앞서 있으면 false (멈춤)
    advance(state, sample, consume) {
      const n = state.frame + 1;
      if (n - remoteHead > NET_MAX_ROLLBACK) { np.stalled++; sendInputs(state); return false; }
      np.stalled = 0;
      if (!local.has(n + delay)) local.set(n + delay, encodeInput(sample()));
      sendInputs(state);
      snaps.set(n, structuredClone(state));
      step(state, ...inputsFor(n));
      consume(state.events);
      if (n % 60 === 0) pendingSums.push(n);
      checkSums(state);
      prune(state);
      return true;
    },

    // 시간 맞추기: 내가 상대보다 앞서 달리고 있으면 가끔 한 프레임 쉬어서 되감기가 한쪽으로 쏠리지 않게 한다
    shouldWait(state) {
      if (waitBudget > 0) { waitBudget--; return false; }
      const diff = (localAdv(state) - remoteAdv) / 2;
      if (diff >= 1.5) { waitBudget = 6; return true; }
      return false;
    },

    sendPing() { conn.send({ t: 'ping', s: performance.now() }); },
  };

  // 상대가 지금 몇 프레임에 있는지 추정: 상대는 프레임 m 에서 m+delay 입력을 만든다
  function localAdv(state) { return state.frame - (remoteHead - delay); }

  function sendInputs(state) {
    let last = peerAck;
    while (local.has(last + 1)) last++;
    const s = peerAck + 1, e = Math.min(last, s + NET_MAX_RESEND - 1);
    const bs = [];
    for (let f = s; f <= e; f++) bs.push(local.get(f));
    conn.send({ t: 'in', s, bs, k: remoteHead, a: localAdv(state) });
  }

  function inputsFor(f) {
    const mine = local.get(f) || 0;
    const theirs = remote.has(f) ? remote.get(f) : remote.get(remoteHead); // 아직 없으면 예측
    used.set(f, theirs);
    return conn.slot === 0 ? [decodeInput(mine), decodeInput(theirs)] : [decodeInput(theirs), decodeInput(mine)];
  }

  // 확정된 프레임(양쪽 입력이 모두 진짜)만 해시를 비교한다. 해시는 잃어버리면 안 되므로 확실한 길로
  function checkSums(state) {
    for (let i = 0; i < pendingSums.length;) {
      const f = pendingSums[i];
      if (remoteHead < f || rollbackFrom || state.frame < f) { i++; continue; }
      pendingSums.splice(i, 1);
      const s = state.frame === f ? state : snaps.get(f + 1);
      if (!s) continue;
      const h = stateHash(s);
      reliable({ t: 'sum', f, h });
      if (theirSums.has(f)) { if (theirSums.get(f) !== h) np.desync = true; theirSums.delete(f); }
      else mySums.set(f, h);
    }
  }

  // 확정돼서 다시 되감을 일이 없는 프레임 기록은 버린다 (내 입력은 상대가 받을 때까지 남긴다)
  function prune(state) {
    const keep = Math.min(remoteHead, state.frame);
    for (const m of [remote, used, snaps]) for (const k of m.keys()) if (k < keep) m.delete(k);
    const keepLocal = Math.min(keep, peerAck + 1);
    for (const k of local.keys()) if (k < keepLocal) local.delete(k);
  }

  return np;
}

function restoreState(state, snap) {
  const c = structuredClone(snap);
  for (const k of Object.keys(state)) delete state[k];
  Object.assign(state, c);
}

function stateHash(state) {
  let h = state.frame | 0;
  for (const f of state.fighters) {
    for (const v of [f.x, f.y, f.hp, f.gauge, f.sf, f.ultTimer, f.seals, f.sealDmg, f.sealFuse, f.strings]) h = (Math.imul(h, 31) + Math.round(v * 100)) | 0;
  }
  return h;
}
