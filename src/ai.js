'use strict';
// vs AI 모드의 상대 입력원. 더미(src/dummy.js)처럼 "한 프레임 입력 객체"만 만들고 상태는 읽기만 한다.
// 구조: (1) 상대를 reaction 프레임 늦게 본다 (사람의 반응 속도 흉내)
//       (2) 반응: 상대 공격이 보이면 가드, 잡기가 보이면 피함, 점프로 들어오면 대공, 헛친 기술은 딜캐
//       (3) 생각: 할 일이 끝나면 think 프레임 쉬었다가 거리·상대 상태로 다음 행동(계획)을 고른다
//           가드만 하는 상대 → 잡기, 앉아 있는 상대 → 발차기 (가위바위보 읽기)
//       (4) 학습 (최상위 OMEN 만): 상대가 어떤 상황에서 무엇을 하는지 세어 두었다가, 버릇이 보이면 그걸 이기는 수를 먼저 둔다
//           기억(createAIMemory)은 판이 끝나도 남는다 (main.js 가 localStorage 에 저장)
// 난이도는 아래 수치만 다르다. 난수는 AI 자신의 시드 PRNG (게임 상태의 rng 는 건드리지 않는다).

const AI_LEVELS = [
  // 2026-11-30 전체 상향 (플레이 피드백: 쉬움·보통이 너무 쉽고 어려움도 안 어렵다). 새 쉬움 ≈ 옛 보통, 새 어려움 ≈ 옛 최상위보다 위
  { id: 'easy',   name: '쉬움',   sub: '가끔 막고, 가끔 실수합니다',
    reaction: 16, think: 16, block: 0.45, punish: 0.4, read: 0.35, combo: 2, antiAir: 0.3, avoidGrab: 0.25, ult: 0.5, mistake: 0.14, aggro: 0.45, dash: 0.25 },
  { id: 'normal', name: '보통',   sub: '잘 막고 헛친 기술을 놓치지 않습니다',
    reaction: 10, think: 10, block: 0.72, punish: 0.75, read: 0.6, combo: 3, antiAir: 0.6, avoidGrab: 0.5, ult: 0.85, mistake: 0.05, aggro: 0.55, dash: 0.4 },
  { id: 'hard',   name: '어려움', sub: '사람보다 빠르게 반응하고 가드를 잡기로 뚫습니다',
    reaction: 6,  think: 5,  block: 0.9, punish: 0.95, read: 0.85, combo: 3, antiAir: 0.88, avoidGrab: 0.8, ult: 1, mistake: 0.01, aggro: 0.62, dash: 0.55 },
  // 최상위: 기본기가 어려움보다 위, 그 위에 학습. 싸울수록 당신의 버릇을 읽는다
  { id: 'omen',   name: 'M.E.K.K.A.', sub: '싸울수록 당신의 버릇을 배우는 AI', boss: true, learn: 1, tier: 0, char: 'OMEN',
    // 사람이 반응할 수 없는 속도(3프레임)로 보고, 보이는 타격은 전부 막고, 헛친 건 전부 응징한다. 그 위에 학습
    reaction: 3,  think: 3,  block: 1, punish: 1, read: 0.95, combo: 3, antiAir: 1, avoidGrab: 1, ult: 1, mistake: 0, aggro: 0.68, dash: 0.65 },
  // OMEN 위 숨은 단계 (난이도 메뉴의 OMEN 칸에서 좌우로). OMEN 을 이기면 EXTRA, EXTRA 를 이기면 EXTRA-HIGH 가 풀린다 (main.js)
  { id: 'omenEx', name: 'M.E.K.K.A. EXTRA', sub: '1프레임 반응. 보고 움직이면 이미 늦습니다', boss: true, learn: 1, tier: 1, char: 'OMEN',
    reaction: 1,  think: 2,  block: 1, punish: 1, read: 1, combo: 3, antiAir: 1, avoidGrab: 1, ult: 1, mistake: 0, aggro: 0.7, dash: 0.68 },
  { id: 'omenXH', name: 'M.E.K.K.A. EXTRA-HIGH', sub: '1프레임 반응 · 체력 1200 · 공격력 50', boss: true, learn: 1, tier: 2, char: 'OMEN_XH',
    reaction: 1,  think: 2,  block: 1, punish: 1, read: 1, combo: 3, antiAir: 1, avoidGrab: 1, ult: 1, mistake: 0, aggro: 0.72, dash: 0.7 },
];
// OMEN 칸에서 고를 수 있는 단계들 (AI_LEVELS 의 번호, tier 순)
const AI_OMEN_LEVELS = AI_LEVELS.map((l, i) => (l.boss ? i : -1)).filter((i) => i >= 0);

const AI_HISTORY = 32;

function createAI(level = 1, seed = 4321, memory = null) {
  const lv = AI_LEVELS[level];
  return { level, lv, rng: seed >>> 0, hist: [], plan: null, next: null, cool: 0, coolGuard: false,
    lastThreat: null, lastPunish: null, lastIn: '', prevSt: 'idle',
    mem: lv.learn ? (memory || createAIMemory()) : null,
    obs: { st: 'idle', moveStart: -1, walkT: 0, wakeAt: -999, blockAt: -999, last: 'none', myBlocked: false },
    events: [], readAt: -999 }; // events: 화면에 띄울 'READ' 표시 (main.js → renderer.consume)
}

// ---------- 학습 기억 ----------
// t[상황][행동] = 가중치. 같은 상황에서 새 표본이 들어올 때마다 옛 표본은 DECAY 배로 흐려진다 (버릇이 바뀌면 따라감)
const AI_DECAY = 0.95;
const AI_COUNTER_DECAY = 0.985; // 맞받아친 수의 성적은 더 천천히 흐려진다 (표본이 적어서)

// c[읽은 행동|거리][맞받아친 수] = { s: 성공 점수, n: 시도 } — 어떤 수가 이 사람에게 실제로 먹혔나 (aiPickCounter)
function createAIMemory() { return { v: 1, n: 0, matches: 0, t: {}, c: {} }; }

function aiRemember(mem, key, action) {
  const row = mem.t[key] || (mem.t[key] = {});
  for (const k in row) row[k] *= AI_DECAY;
  row[action] = (row[action] || 0) + 1;
  mem.n++;
}

// 상대 캐릭터별 기억도 따로 (캐릭터마다 버릇이 다르니까). 예측은 표본이 쌓인 쪽을 쓴다
function aiLearn(ai, key, action, oppChar) {
  aiRemember(ai.mem, key, action);
  aiRemember(ai.mem, oppChar + ':' + key, action);
}
function aiPredictFor(mem, key, oppChar) {
  const own = aiPredict(mem, oppChar + ':' + key), all = aiPredict(mem, key);
  return own && (!all || own.conf >= all.conf * 0.9) ? own : all;
}

// 가장 잦은 행동과 확신도 (표본이 적으면 낮다)
function aiPredict(mem, key) {
  const row = mem && mem.t[key];
  if (!row) return null;
  let total = 0, best = null, bw = 0;
  for (const k in row) { total += row[k]; if (row[k] > bw) { bw = row[k]; best = k; } }
  if (!best) return null;
  const p = bw / total;
  return { action: best, p, conf: p * Math.min(1, total / 8) };
}

const aiBucket = (dist) => (dist < 110 ? 'close' : dist < 190 ? 'mid' : 'far');

// 상대의 행동 분류 (상태가 바뀌는 순간)
function aiClassify(ai, opp, me, frame) {
  const o = ai.obs, prev = o.st;
  let a = null;
  const toward = (vx) => Math.sign(vx) === Math.sign(me.x - opp.x);
  if (opp.st === 'attack' && opp.moveStart !== o.moveStart) {
    o.moveStart = opp.moveStart;
    a = { punch1: 'punch', crouchPunch: 'cpunch', kick: 'kick', grab: 'grab', skill: 'special', ult: 'special' }[opp.move] || null;
  } else if (opp.st !== prev) {
    if (opp.st === 'jump' && NEUTRAL_STATES.includes(prev)) a = opp.vx === 0 ? 'jump' : toward(opp.vx) ? 'jumpIn' : 'jumpBack';
    else if (opp.st === 'dash') a = opp.dashDir > 0 ? 'dashIn' : 'dashBack';
    else if (opp.st === 'guard' && prev !== 'blockstun') a = 'guard';
    else if (opp.st === 'crouch') a = 'crouch';
    else if (opp.st === 'ultStart' || opp.st === 'dagger') a = 'special';
  }
  if (opp.st === 'walk') { if (++o.walkT === 8) a = toward(opp.vx) ? 'walkIn' : 'walkBack'; }
  else o.walkT = 0;
  if (prev === 'down' && opp.st !== 'down') o.wakeAt = frame;
  if (prev === 'blockstun' && opp.st !== 'blockstun') o.blockAt = frame;
  o.st = opp.st;
  return a;
}

// 상대가 지금 무엇을 하고 있나 (내 공격이 닿는 순간의 모습 = 방어 버릇)
function aiPosture(opp, me) {
  if (opp.st === 'guard' || opp.st === 'blockstun') return 'guard';
  if (opp.st === 'crouch') return 'crouch';
  if (opp.st === 'jump' || opp.st === 'airAttack') return 'jump';
  if (opp.st === 'attack') return opp.move === 'grab' ? 'grab' : 'punch';
  if (opp.st === 'dash') return opp.dashDir > 0 ? 'dashIn' : 'dashBack';
  if (opp.st === 'walk') return Math.sign(opp.vx) === Math.sign(me.x - opp.x) ? 'walkIn' : 'walkBack';
  return 'none';
}

function aiObserve(ai, state, me, opp) {
  if (!ai.mem || state.phase !== 'fight' || state.execution) return;
  const mem = ai.mem, o = ai.obs, f = state.frame;
  if (!mem.c) mem.c = {}; // 예전 기억 (맞받아친 수 기록 없음)
  const dist = Math.abs(opp.x - me.x), b = aiBucket(dist);
  const a = aiClassify(ai, opp, me, f);
  if (a) {
    const ctx = f - o.wakeAt < 24 ? 'wake' : f - o.blockAt < 18 ? 'afterBlock' : 'neutral', oc = opp.charId;
    aiLearn(ai, ctx + '|' + b, a, oc);
    if (ctx === 'neutral') {
      aiLearn(ai, 'seq|' + o.last, a, oc);                       // 직전 행동 → 다음 행동
      aiLearn(ai, 'seq2|' + (o.prev || 'none') + '>' + o.last, a, oc); // 직전 두 행동 → 다음 행동
    }
    o.prev = o.last;
    o.last = a;
  }
  // 내 타격 판정이 처음 나오는 프레임에 상대가 무엇을 하고 있었나
  if (me.st === 'attack' && me.move) {
    const m = getMove(me, me.move);
    if (m && m.category !== 'grab' && me.sf === m.startup && dist < 160) aiLearn(ai, 'def|' + b, aiPosture(opp, me), opp.charId);
  }
  // 맞받아친 수의 결과: 내가 더 때렸으면 성공(1), 내가 더 맞았으면 실패(0), 아무 일 없으면 중립(0.5)
  const pd = ai.pending;
  if (pd) {
    const dealt = pd.op - opp.hp, took = pd.my - me.hp;
    if (dealt > 0 || took > 0 || f >= pd.until) {
      const score = took > dealt ? 0 : dealt > 0 ? 1 : 0.5;
      const row = mem.c[pd.key] || (mem.c[pd.key] = {});
      for (const k in row) { row[k].s *= AI_COUNTER_DECAY; row[k].n *= AI_COUNTER_DECAY; }
      const st = row[pd.plan] || (row[pd.plan] = { s: 0, n: 0 });
      st.s += score; st.n += 1;
      ai.pending = null;
    }
  }
}

// 읽은 행동의 기본 맞받아치기 (후보 목록의 첫째)
// 앉아서 펀치 흘리기, 발차기는 점프로 넘기, 잡기엔 더 빠른 펀치, 가드엔 잡기, 앉기엔 발차기, 점프엔 대공 …
function aiCounter(action, b) { return aiCounters(action, b)[0] || null; }

// 읽은 행동에 쓸 수 있는 후보 수들 (첫째가 기본). 어느 게 실제로 먹히는지는 학습 (aiPickCounter)
function aiCounters(action, b) {
  const far = b === 'far', close = b === 'close';
  const list = {
    punch: far ? [] : ['duckWait', 'guard', close ? 'backDash' : 'meetWait'],
    cpunch: far ? [] : ['guard', 'jumpIn', 'backDash'],
    kick: far ? [] : close ? ['jumpIn', 'guard', 'backDash'] : ['guard', 'meetWait'],
    grab: far ? [] : close ? ['punch', 'jumpBack', 'backDash'] : ['meetWait', 'backDash'],
    guard: far ? ['forward', 'dashGrab'] : ['grab', 'dashGrab', 'kickIn'],
    crouch: far ? ['forward'] : ['kickIn', 'grab'],
    jump: far ? [] : ['antiAirWait', 'guard', 'backDash'],
    jumpIn: far ? [] : ['antiAirWait', 'guard', 'backDash'],
    jumpBack: ['forward', 'dashPunch'],
    dashIn: ['meetWait', 'guard', 'kick'],
    walkIn: ['meetWait', 'kick', 'guard'],
    dashBack: far ? ['forward'] : ['dashPunch', 'forward', 'jumpIn'],
    walkBack: far ? ['forward'] : ['dashPunch', 'forward', 'jumpIn'],
    special: ['guard', 'backDash'],
    none: close ? ['punch', 'grab', 'kick'] : [],
  }[action];
  return list || [];
}

// 후보 중 고르기: 기본 수가 이 사람에게 잘 먹히는 동안은 기본 수. 기본 수가 막히기 시작하면(점수 40% 아래, 표본 5 이상)
// 다른 후보를 써 보고 실제로 먹힌 비율이 가장 높은 수로 갈아탄다 (사람이 OMEN 의 읽기를 피해 가는 법을 배우면 OMEN 도 바꾼다)
function aiPickCounter(ai, action, b, me) {
  let list = aiCounters(action, b);
  if (me.dashCd > 0) list = list.filter((p) => p !== 'backDash' && p !== 'dashPunch' && p !== 'dashGrab');
  if (!list.length) return null;
  const row = (ai.mem.c && ai.mem.c[action + '|' + b]) || {};
  const mean = (p) => { const st = row[p]; return st ? (st.s + 0.6 * 2) / (st.n + 2) : 0.6; };
  const d = row[list[0]];
  if (!d || d.n < 5 || mean(list[0]) >= 0.4) return list[0];
  let total = 0;
  for (const p of list) total += row[p] ? row[p].n : 0;
  let best = list[0], bs = -1;
  for (const p of list) {
    const n = row[p] ? row[p].n : 0;
    const score = mean(p) + 0.25 * Math.sqrt(Math.log(total + 2) / (n + 1)) + aiRandom(ai) * 0.01;
    if (score > bs) { bs = score; best = p; }
  }
  return best;
}

// 학습한 버릇이 충분히 확실하면 그걸 이기는 계획을 세운다. 세웠으면 true
function aiUseRead(ai, state, me, keys, b, delay = 0) {
  if (!ai.mem) return false;
  let best = null;
  const oc = state.fighters[1 - me.index].charId;
  for (const k of keys) { const r = aiPredictFor(ai.mem, k, oc); if (r && (!best || r.conf > best.conf)) best = r; }
  if (!best || best.conf < 0.4 || !aiChance(ai, best.conf * ai.lv.learn)) return false;
  const plan = aiPickCounter(ai, best.action, b, me);
  if (!plan) return false;
  const opp = state.fighters[1 - me.index];
  ai.pending = { key: best.action + '|' + b, plan, my: me.hp, op: opp.hp, until: state.frame + delay + 80 };
  // 기상: 일어난 직후는 무적이라, 때리는 수는 무적이 끝날 때 닿게 늦춘다 (기다리는 수는 일어나는 순간부터)
  if (delay > 0 && AI_PLANS[plan].kind === 'atk') delay += TUNING.wakeupInvuln - 6;
  if (delay > 0) { ai.plan = { name: 'wait', t: 0, len: delay, n: 1, kind: 'atk' }; ai.next = [plan, ai.lv.combo]; }
  else aiSetPlan(ai, plan, ai.lv.combo);
  if (best.conf > 0.5 && state.frame - ai.readAt > 120) { // 화면에 'READ' (너무 자주는 안 띄움)
    ai.readAt = state.frame;
    ai.events.push({ type: 'aiRead', who: me.index, x: me.x, y: 250 });
  }
  return true;
}

function aiRandom(ai) {
  let t = (ai.rng = (ai.rng + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const aiChance = (ai, p) => aiRandom(ai) < p;

function aiPick(ai, table) {
  let total = 0;
  for (const [, w] of table) total += w;
  let r = aiRandom(ai) * total;
  for (const [name, w] of table) { if ((r -= w) < 0) return name; }
  return table[table.length - 1][0];
}

// 계획: f(p, c) → 입력 문자열 (a/d 방향은 c.fwd / c.back, w 점프, s 앉기, j 공격, k 가드, l 대시, i 궁)
// kind 'move' 는 반응(가드·회피)으로 끊을 수 있고, 'atk' 는 끝까지 간다
const AI_PLANS = {
  wait:     { kind: 'move', len: 12, f: () => '' },
  guard:    { kind: 'move', len: 18, f: () => 'k' },
  crouch:   { kind: 'move', len: 20, f: () => 's' },
  forward:  { kind: 'move', len: 14, f: (p, c) => c.fwd },
  back:     { kind: 'move', len: 12, f: (p, c) => c.back },
  // 펀치 n타 (맞거나 막히면 다음 타가 이어진다)
  punch:    { kind: 'atk', len: 44, f: (p) => (p.t === 0 || (p.t === 9 && p.n > 1) || (p.t === 18 && p.n > 2) ? 'j' : '') },
  // S → J (8프레임 안): 발차기. 첫 프레임은 비워서 앞 계획의 앉기와 끊는다
  kick:     { kind: 'atk', len: 32, f: (p) => (p.t === 0 ? '' : p.t === 3 ? 'sj' : p.t < 6 ? 's' : '') },
  // 잡기: 닿는 거리까지 걸어간 뒤 J+K (가드를 한 프레임 놓아서 K 를 새로 누른다)
  grab:     { kind: 'atk', len: 60, f: (p, c) => {
    if (p.fired) return '';
    if (c.dist > 66 && p.t < 26) return c.fwd;
    if (!p.gap) { p.gap = true; return ''; }
    p.fired = true; p.len = p.t + 32;
    return 'jk';
  } },
  dashPunch: { kind: 'atk', len: 44, f: (p) => (p.t === 0 ? 'l' : p.t === 6 || (p.t === 15 && p.n > 1) || (p.t === 24 && p.n > 2) ? 'j' : '') },
  dashGrab:  { kind: 'atk', len: 44, f: (p) => (p.t === 0 ? 'l' : p.t === 6 ? 'jk' : '') },
  backDash:  { kind: 'atk', len: 26, f: (p, c) => (p.t === 0 ? c.back + 'l' : p.t < 3 ? c.back : '') },
  jumpIn:    { kind: 'atk', len: 46, f: (p, c) => (p.t === 0 ? c.fwd + 'w' : p.t === 13 ? c.fwd + 'j' : c.fwd) },
  jumpBack:  { kind: 'atk', len: 40, f: (p, c) => (p.t === 0 ? c.back + 'w' : c.back) },
  antiAir:   { kind: 'atk', len: 22, f: (p) => (p.t === 0 ? 'j' : '') },
  antiAirWait: { kind: 'move', len: 34, f: () => '' }, // 점프해 들어오면 대공 (aiThink)
  meetWait:  { kind: 'move', len: 34, f: () => '' },   // 걸어·대시로 들어오면 사거리에서 펀치 (aiThink)
  duckWait:  { kind: 'move', len: 30, f: () => 's' },  // 앉아서 상대 펀치를 흘려보냄 (헛치면 aiThink 의 딜캐)
  // 발차기: 닿는 거리까지 걸어간 뒤 S → J
  kickIn:    { kind: 'atk', len: 60, f: (p, c) => {
    if (p.k == null) { if (c.dist > 100 && p.t < 24) return c.fwd; p.k = p.t; p.len = p.t + 32; }
    const k = p.t - p.k;
    return k === 0 ? '' : k === 3 ? 'sj' : k < 6 ? 's' : '';
  } },
  ult:       { kind: 'atk', len: 10, f: (p) => (p.t === 0 ? 'i' : '') },
};

function aiSetPlan(ai, name, n = 1) {
  ai.next = null; // 새 계획을 세우면 예약해 둔 다음 계획은 버린다
  ai.plan = { name, t: 0, len: AI_PLANS[name].len, n, kind: AI_PLANS[name].kind };
}

function aiToInput(s) {
  return {
    left: s.includes('a'), right: s.includes('d'), jump: s.includes('w'), crouch: s.includes('s'),
    attack: s.includes('j'), guard: s.includes('k'), dash: s.includes('l'), skill: false, ult: s.includes('i'),
  };
}

function aiSnapshot(f) {
  return { x: f.x, y: f.y, vx: f.vx, st: f.st, sf: f.sf, move: f.move, moveStart: f.moveStart, moveHit: f.moveHit };
}

// 상대가 지금 휘두르는 타격 기술 (판정이 나오기 전·나오는 중). 잡기는 따로
function aiStrike(opp, seen) {
  if ((seen.st !== 'attack' && seen.st !== 'airAttack') || !seen.move) return null;
  const m = getMove(opp, seen.move);
  if (!m || m.category === 'grab') return null;
  return seen.sf < m.startup + m.active ? m : null;
}

function aiWhiffing(opp, seen) { // 헛치고 빈틈(후딜) 중
  if (seen.st !== 'attack' || !seen.move || seen.moveHit) return false;
  const m = getMove(opp, seen.move);
  return !!m && seen.sf >= m.startup + m.active && seen.sf < m.startup + m.active + m.recovery - 4;
}

function aiInput(ai, state, index) {
  const me = state.fighters[index], opp = state.fighters[1 - index], L = ai.lv;
  ai.hist.push(aiSnapshot(opp));
  if (ai.hist.length > AI_HISTORY) ai.hist.shift();
  const seen = ai.hist[Math.max(0, ai.hist.length - 1 - L.reaction)];
  aiObserve(ai, state, me, opp);
  const s = aiThink(ai, state, me, opp, seen);
  ai.prevSt = me.st;
  // 같은 버튼을 계속 누르고 있으면 "새로 누름"이 안 되므로, 누르기 계획은 문자열 그대로 내보낸다 (계획이 떼는 프레임을 갖고 있음)
  ai.lastIn = s;
  return aiToInput(s);
}

function aiThink(ai, state, me, opp, seen) {
  const L = ai.lv;
  if (state.phase !== 'fight' || state.execution) { ai.plan = null; ai.next = null; return ''; }
  const fwd = opp.x >= me.x ? 'd' : 'a', back = fwd === 'd' ? 'a' : 'd';
  const dist = Math.abs(seen.x - me.x);
  const c = { fwd, back, dist };
  const ultCfg = charOf(me).ult;

  // 탈출 궁 (GYU): 콤보를 맞는 중이면 궁으로 빠져나온다
  if (ultCfg.escape && canUseUlt(me) && canEscape(state, me) && !ai.lastIn.includes('i') &&
      ((me.st === 'hitstun' && me.comboTaken >= 2) || me.st === 'thrown') && aiChance(ai, L.ult * 0.25)) {
    ai.plan = null; ai.next = null;
    return 'i';
  }

  // 정화형 궁 (OMEN): 잡혀서 던져지기 직전(던지기 데미지를 통째로 피함), 콤보에 맞는 중, 넘어간 순간에 바로 쓴다.
  // 체력이 아주 낮으면 언제든 (회복)
  if (ultCfg.type === 'cleanse' && canUseUlt(me) && canEscape(state, me) && !ai.lastIn.includes('i')) {
    const trapped = me.st === 'thrown' || (me.st === 'hitstun' && me.comboTaken >= 1) || me.st === 'knockdown';
    if ((trapped || me.hp < me.maxHp * 0.2) && aiChance(ai, L.ult)) { ai.plan = null; ai.next = null; return 'i'; }
  }

  const neutral = NEUTRAL_STATES.includes(me.st);
  if (!neutral) {
    // 막는 중이면 가드를 계속 쥔다 (풀리자마자 가드 자세). 그 밖의 상태는 계획대로 버튼만 넣는다
    if (me.st === 'blockstun') { ai.plan = null; ai.next = null; return 'k'; }
    if (me.st === 'hitstun' || me.st === 'down' || me.st === 'knockdown' || me.st === 'thrown') { ai.plan = null; ai.next = null; return ''; }
    return aiRunPlan(ai, c);
  }

  // ---- 반응 (보이는 상대 기준) ----
  if (seen.st === 'dagger') { // YOO 단검: 한 번 판단해서, 막기로 했으면 날아오는 동안 가드를 쥔다
    if (ai.daggerSeen !== seen.moveStart) { ai.daggerSeen = seen.moveStart; ai.daggerGuard = aiChance(ai, L.block); }
    if (ai.daggerGuard && opp.st === 'dagger') { ai.plan = null; ai.next = null; return 'k'; }
  }
  if (!ai.plan || ai.plan.kind === 'move') {
    const strike = aiStrike(opp, seen);
    const key = seen.moveStart + ':' + seen.move;
    const ducking = ai.plan && ai.plan.name === 'duckWait' && strike && strike.category === 'punch' && !strike.lowHit;
    if (strike && dist < strike.reach + 70 && ai.lastThreat !== key && !ducking) {
      ai.lastThreat = key;
      if (seen.st === 'airAttack' || seen.y > 0) {
        if (aiChance(ai, L.block)) aiSetPlan(ai, 'guard');
      } else if (aiChance(ai, L.block)) {
        aiSetPlan(ai, 'guard');
        // 펀치는 앉아서 피하고 발차기로 되받아칠 수도 (어려움 이상에서 가끔)
        if (strike.category === 'punch' && aiChance(ai, L.read * 0.25)) aiSetPlan(ai, 'crouch');
      }
    } else if (seen.move === 'grab' && seen.st === 'attack' && dist < 130 && ai.lastThreat !== key) {
      ai.lastThreat = key;
      if (aiChance(ai, L.avoidGrab)) aiSetPlan(ai, me.dashCd === 0 && aiChance(ai, 0.5) ? 'backDash' : 'jumpBack');
    } else if (seen.y > 25 && seen.st !== 'knockdown' && dist < 170 && Math.sign(seen.vx) === Math.sign(me.x - seen.x) && ai.lastThreat !== 'air' + seen.moveStart) {
      ai.lastThreat = 'air' + seen.moveStart; // 점프로 들어옴
      if (aiChance(ai, L.antiAir)) ai.plan = { name: 'antiAirWait', t: 0, len: 30, n: 1, kind: 'move' };
      else if (aiChance(ai, L.block)) aiSetPlan(ai, 'guard', 1);
    }
    // 대공: 상대가 머리 위 사거리로 떨어질 때 펀치 (공중 피격은 다운)
    if (ai.plan && ai.plan.name === 'antiAirWait' && dist < 105 && seen.y > 15) aiSetPlan(ai, 'antiAir');
    if (ai.plan && ai.plan.name === 'meetWait' && dist < 95 && seen.y === 0) aiSetPlan(ai, 'punch', L.combo);
    // YOO 단검: 상대가 기술을 내밀어 가드할 수 없는 틈에 바로 꽂는다
    if (charOf(me).ult.type === 'dagger' && canUseUlt(me) && seen.st === 'attack' && ai.lastDagger !== seen.moveStart) {
      ai.lastDagger = seen.moveStart;
      if (aiChance(ai, L.ult * L.punish)) aiSetPlan(ai, 'ult');
    }
    // 딜레이 캐치: 헛친 기술의 빈틈
    const pkey = seen.moveStart + ':' + seen.move;
    if (aiWhiffing(opp, seen) && dist < 115 && ai.lastPunish !== pkey) {
      ai.lastPunish = pkey;
      if (aiChance(ai, ai.plan && ai.plan.name === 'duckWait' ? 1 : L.punish)) aiSetPlan(ai, dist < 90 ? 'punch' : 'kick', L.combo);
    }
  }
  // 내 공격이 막힌 뒤: 상대가 막고 나서 늘 하는 행동을 읽는다 (학습)
  if (me.st === 'attack' && me.blocked) ai.obs.myBlocked = true;
  if (ai.prevSt === 'attack' && ai.obs.myBlocked) {
    ai.obs.myBlocked = false;
    if (dist < 150 && (!ai.plan || ai.plan.kind === 'move')) aiUseRead(ai, state, me, ['afterBlock|' + aiBucket(dist)], aiBucket(dist));
  }
  // 막고 난 직후: 상대가 아직 빈틈이면 반격
  if (ai.prevSt === 'blockstun' && (!ai.plan || ai.plan.kind === 'move') && dist < 95 && aiChance(ai, L.punish * 0.7)) {
    aiSetPlan(ai, aiChance(ai, 0.3) ? 'grab' : 'punch', L.combo);
  }

  if (ai.plan) return aiRunPlan(ai, c);

  // ---- 생각 (쉬는 시간) ----
  if (ai.cool > 0) {
    ai.cool--;
    return ai.coolGuard ? 'k' : '';
  }
  aiDecide(ai, state, me, opp, seen, c);
  ai.cool = Math.round(L.think * (0.5 + aiRandom(ai)));
  ai.coolGuard = aiChance(ai, L.block * 0.5);
  return aiRunPlan(ai, c);
}

function aiRunPlan(ai, c) {
  const p = ai.plan;
  if (!p) return '';
  const def = AI_PLANS[p.name];
  const s = def ? def.f(p, c) : '';
  p.t++;
  if (p.t >= p.len) {
    ai.plan = null;
    if (ai.next) { const nx = ai.next; aiSetPlan(ai, nx[0], nx[1]); }
  }
  return s;
}

// 단검을 그냥 던지면 막히고 반격당하므로, 상대가 가드할 수 없는 상태를 노린다 (가끔은 기습으로)
function daggerOpening(ai, seen) {
  if (seen.st === 'down' || seen.st === 'knockdown') return false; // 누운 상대는 안 맞음
  return ['attack', 'airAttack', 'dash', 'jump'].includes(seen.st) || aiChance(ai, 0.12);
}

function aiDecide(ai, state, me, opp, seen, c) {
  const L = ai.lv, dist = c.dist;
  const ultCfg = charOf(me).ult;

  // 궁: 처형(GYU) 이 되면 무조건, 기술형은 닿는 거리에서, 그 밖은 아무 때나
  if (canUseUlt(me) && !ultCfg.escape && ultCfg.type !== 'cleanse' && aiChance(ai, L.ult)) {
    // 줄 갈기(LEE)는 무적이 없어서 떨어져 있거나 상대가 누웠을 때만
    const inRange = ultCfg.type === 'move' ? dist < 170 : ultCfg.type === 'restring' ? dist > 220 || seen.st === 'down'
      : ultCfg.type === 'dagger' ? daggerOpening(ai, seen) : true;
    if (inRange) { aiSetPlan(ai, 'ult'); return; }
  }
  if (ultCfg.escape && canUseUlt(me) && typeof canExecute === 'function' && canExecute(me, opp) && aiChance(ai, L.ult)) {
    aiSetPlan(ai, 'ult'); return;
  }

  if (seen.st === 'down' && dist < 200) { // 일어나면서 늘 하는 행동을 읽고, 일어나는 순간에 맞춰 둔다 (학습)
    const left = Math.max(1, TUNING.downTime - seen.sf - L.reaction);
    if (aiUseRead(ai, state, me, ['wake|' + aiBucket(dist)], aiBucket(dist), left)) return;
  }
  if (seen.st === 'down' || seen.st === 'knockdown') { // 누운 상대: 일어날 자리로 다가가서 기다림
    aiSetPlan(ai, dist > 110 ? 'forward' : aiChance(ai, L.block) ? 'guard' : 'wait');
    return;
  }

  if (aiChance(ai, L.mistake)) { // 실수: 상황과 상관없이 아무거나
    aiSetPlan(ai, aiPick(ai, [['punch', 2], ['kick', 2], ['grab', 1], ['jumpIn', 1], ['wait', 2], ['back', 1], ['crouch', 1], ['forward', 2]]), 1);
    return;
  }

  const A = L.aggro;
  if (dist > 150) { // 멀다: 다가간다
    const t = [['forward', 5], ['wait', 1.5 * (1 - A)], ['guard', 1 - A]];
    if (me.dashCd === 0) t.push(['dashPunch', 4 * L.dash], ['dashGrab', 2 * L.dash]);
    if (dist < 260) t.push(['jumpIn', 0.8 * A]);
    aiSetPlan(ai, aiPick(ai, t), L.combo);
    return;
  }

  // 학습: 지금 거리에서 늘 하는 행동 / 방금 한 행동 다음에 늘 하는 행동
  const b = aiBucket(dist);
  if (aiUseRead(ai, state, me, ['neutral|' + b, 'seq|' + (ai.obs.last || 'none'), 'seq2|' + (ai.obs.prev || 'none') + '>' + (ai.obs.last || 'none')], b)) return;
  // 학습: 가까이서 내가 때릴 때 상대가 하고 있던 것 (가드 → 잡기, 앉기 → 발차기, 마구 누르기 → 앉아 피하기 …)
  if (b === 'close' && aiUseRead(ai, state, me, ['def|close'], b)) return;

  // 읽기: 가드만 하는 상대 → 잡기, 앉은 상대 → 발차기
  if (seen.st === 'guard' && aiChance(ai, L.read)) { aiSetPlan(ai, 'grab'); return; }
  if (seen.st === 'crouch' && dist < 115 && aiChance(ai, L.read)) { aiSetPlan(ai, 'kick'); return; }

  if (dist > 100) { // 중거리: 발차기 거리이거나 한 걸음 더
    aiSetPlan(ai, aiPick(ai, [['forward', 4], ['kick', 2 * A], ['guard', 1.5 * (1 - A)], ['wait', 1 - A], ['back', 0.5]]), L.combo);
    if (ai.plan.name === 'forward') ai.plan.len = 6 + Math.round(aiRandom(ai) * 8);
    return;
  }

  // 근거리: 가위바위보
  aiSetPlan(ai, aiPick(ai, [
    ['punch', 4 * A], ['kick', 2 * A], ['grab', 2 * A], ['guard', 3 * (1 - A)], ['crouch', 0.8], ['back', 1], ['wait', 0.6],
    ...(me.dashCd === 0 ? [['backDash', 0.6 * L.dash]] : []),
  ]), L.combo);
  if (ai.plan.name === 'guard') ai.plan.len = 10 + Math.round(aiRandom(ai) * 16);
}
