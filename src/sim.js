'use strict';
// 결정론적 시뮬레이션. step(state, inputP1, inputP2) 가 한 프레임(1/60초)을 진행한다.
// 규칙: 이 파일 안에서 Math.random / Date.now / performance.now 금지. 키보드 직접 읽기 금지.
// state 는 JSON 직렬화 가능한 순수 데이터만 담는다.

const BUTTONS = ['left', 'right', 'jump', 'crouch', 'attack', 'guard', 'skill', 'ult', 'dash'];
const NEUTRAL_STATES = ['idle', 'walk', 'crouch', 'guard'];
const UNHITTABLE_STATES = ['knockdown', 'down', 'throw', 'thrown', 'glitch', 'dagger'];

function neutralInput() {
  const o = {};
  for (const b of BUTTONS) o[b] = false;
  return o;
}

function copyInput(i) {
  const o = {};
  for (const b of BUTTONS) o[b] = !!(i && i[b]);
  return o;
}

// ---------- 생성 / 리셋 ----------

function createFighter(index, charId) {
  const press = {}, used = {};
  const hp = statOf(charId, 'hp');
  for (const b of BUTTONS) { press[b] = -1000; used[b] = -1000; }
  return {
    index, charId,
    x: 0, y: 0, vx: 0, vy: 0, push: 0, facing: 1,
    hp, maxHp: hp,
    st: 'idle', sf: 0,
    move: null, moveStart: 0, moveHit: false, blocked: false, connectFrame: -1,
    stun: 0, invuln: 0, airAttackUsed: false, throwDir: 1, crouchHit: false, hitLow: false, dashDir: 1, dashCd: 0,
    gauge: 0, ultTimer: 0, skillCd: 0, ultUsed: false, glitchHeal: 0, glitchGiven: 0, // ultUsed: 정화형 궁(OMEN)을 이번 라운드에 썼나 (라운드마다 새 fighter), glitch*: 해킹 회복 총량·이미 채운 양
    comboTaken: 0,
    strings: maxStrings(charId), // LEE 기타 줄 (줄이 없는 캐릭터는 0)
    seals: 0, sealDmg: 0, sealFuse: 0, // DONG 궁: 상대에게 새긴 인장 수와 그 타격들의 피해 합 (addSeal), 다 쌓인 뒤 터지기까지 남은 프레임 (updateSeals)
    prev: neutralInput(), press, used, grabUsed: -1000,
  };
}

function resetFighter(f, x, facing) {
  const fresh = createFighter(f.index, f.charId);
  Object.assign(f, fresh, { x, facing });
}

// 연습 모드: 더미의 캐릭터를 그 자리에서 바꾼다 (허수아비 ↔ 동작이 필요한 더미 모드의 캐릭터)
function setFighterChar(state, index, charId) {
  const { x, facing } = state.fighters[index];
  state.fighters[index] = Object.assign(createFighter(index, charId), { x, facing });
  state.ultLock[index] = false;
}

function resetRound(state) {
  const s = TUNING.stage, mid = s.width / 2;
  resetFighter(state.fighters[0], mid - s.startGap / 2, 1);
  resetFighter(state.fighters[1], mid + s.startGap / 2, -1);
  state.timer = TUNING.roundTime * TUNING.fps;
  state.hitstop = 0;
  state.roundResult = null;
  state.waves = [];
  state.shots = [];
  state.execution = null;
}

function setMode(state, mode) {
  state.mode = mode;
  if (state.ultLock) state.ultLock = [false, false]; // 모드를 바꾸면 궁 고정은 풀린다
  state.wins = [0, 0];
  state.round = 1;
  state.matchWinner = -1;
  resetRound(state);
  if (mode === 'match') { state.phase = 'intro'; state.phaseTimer = TUNING.roundIntro; }
  else { state.phase = 'fight'; state.phaseTimer = 0; }
}

function createState(opts = {}) {
  const state = {
    frame: 0,
    mode: 'practice',
    map: opts.map || 'forest', // 맵 id (src/maps.js). 지금은 배경만 다르다
    phase: 'fight', phaseTimer: 0,
    timer: 0, round: 1, wins: [0, 0], roundResult: null, matchWinner: -1,
    hitstop: 0,
    rng: (opts.seed == null ? 0x9e3779b9 : opts.seed) >>> 0, // 필요할 때 nextRandom(state) 사용
    events: [],
    waves: [], // 스킬형 궁이 만든 파도 { owner, dir, x, hit } (updateWaves)
    shots: [], // 스킬형 궁이 쏜 총알 { owner, dir, x, y } (updateShots, GYU)
    execution: null, // 처형 연출 중 { who, t } — 이 동안 둘 다 멈춤 (stepExecution, GYU)
    fighters: [createFighter(0, opts.p1 || 'JIN'), createFighter(1, opts.p2 || 'JIN')],
    ultLock: [false, false], // 연습 모드 궁 고정 (toggleUltLock). 켜져 있으면 궁이 끝나지 않는다
  };
  setMode(state, opts.mode || 'practice');
  return state;
}

// 연습 모드 전용: 궁을 바로 켜서 계속 유지 / 끄기 (변신 모션 없이 즉시). 매치 모드에서는 아무 일도 안 함.
function toggleUltLock(state, index) {
  if (state.mode !== 'practice') return;
  const f = state.fighters[index];
  if (hasNoUlt(f) || isCleanseUlt(f) || charOf(f).ult.type === 'restring') return; // 궁 없는 캐릭터·정화형·줄 갈기는 고정할 궁이 없다
  state.ultLock[index] = !state.ultLock[index];
  if (isSkillUlt(f)) { // 스킬형 궁: 고정하면 게이지가 계속 가득 (updateFighter)
    if (state.ultLock[index]) f.gauge = TUNING.ultGauge.max;
    return;
  }
  if (state.ultLock[index]) {
    f.ultTimer = charOf(f).ult.duration;
    emit(state, 'ult', { who: f.index, x: f.x, y: 200, text: charOf(f).ult.name });
  } else if (f.ultTimer > 0) {
    f.ultTimer = 0; f.seals = 0; f.sealDmg = 0; f.sealFuse = 0;
    emit(state, 'ultEnd', { who: f.index, x: f.x, y: 180 });
  }
}

// 시드 PRNG (mulberry32). 시뮬레이션 안에서 난수가 필요하면 이것만 쓴다.
function nextRandom(state) {
  let t = (state.rng = (state.rng + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// ---------- 캐릭터 파생 값 ----------

function charOf(f) { return CHARACTERS[f.charId]; }

// 기타 줄 (ult.strings, LEE)
function maxStrings(charId) {
  const u = CHARACTERS[charId] && CHARACTERS[charId].ult;
  return u && u.strings ? u.strings.max : 0;
}

// 남은 줄에 따른 데미지 배율. 잡기와 줄 없는 캐릭터는 1
function stringMul(f, m) {
  const S = charOf(f).ult.strings;
  return S && m.category !== 'grab' ? S.mul[f.strings] : 1;
}

// 캐릭터 스탯 (없으면 TUNING 기본값). hp: 체력, attack: 기본공격력
function statOf(charId, key) {
  const st = CHARACTERS[charId] && CHARACTERS[charId].stats;
  if (st && st[key] != null) return st[key];
  return key === 'hp' ? TUNING.maxHp : TUNING.baseAttack;
}

// 기술 한 방의 기본 데미지 = 기본공격력 × 배수 (궁 배율 등은 부르는 쪽에서 곱함)
function moveDamage(f, m) {
  if (m.power != null) return statOf(f.charId, 'attack') * m.power;
  return m.damage || 0; // 배수 대신 고정 데미지를 쓰는 기술 (지금은 없음)
}
function ultActive(f) { return f.ultTimer > 0; }
// 스킬형 궁 (ult.type 'skill'): 버프 시간(ultTimer) 없이 궁 시작 모션 중 한 번 발동 (SOO 파도)
// 기술형 궁 (ult.type 'move'): 궁 시작 모션 없이 ult.move 를 일반 공격처럼 바로 씀 (YO 전격). 가드·피격 규칙도 일반 공격과 같다
function isSkillUlt(f) { const t = charOf(f).ult.type; return t === 'skill' || t === 'move' || t === 'dagger'; }
// 궁 없음 (ult.type 'none', KWON): 게이지가 차지 않고 궁을 쓸 수 없다. 대신 기본 스탯이 높다
function hasNoUlt(f) { return charOf(f).ult.type === 'none'; }
// 정화형 궁 (ult.type 'cleanse', OMEN): 게이지가 없다. 체력 threshold 이하에서 라운드당 한 번
function isCleanseUlt(f) { return charOf(f).ult.type === 'cleanse'; }
function ultStartFrames(f) { return charOf(f).ult.startFrames || TUNING.ultStartFrames; }

function bodyScale(f) {
  const c = charOf(f);
  if (ultActive(f)) return c.ult.hurtScale || 1;
  return c.passive && c.passive.scale ? c.passive.scale(f) : 1;
}

function attackMul(f) {
  return ultActive(f) ? (charOf(f).ult.damageMul || 1) : 1;
}

function defenseMul(f) {
  const c = charOf(f);
  let m = c.passive && c.passive.damageTakenMul ? c.passive.damageTakenMul(f) : 1;
  if (ultActive(f)) m *= c.ult.damageTakenMul || 1;
  return m;
}

function hasArmor(f) {
  return ultActive(f) && !!charOf(f).ult.superArmor && (f.st === 'attack' || f.st === 'airAttack');
}

function canUseUlt(f) {
  const u = charOf(f).ult;
  if (u.type === 'none') return false;
  if (u.type === 'cleanse') return !f.ultUsed && f.hp > 0 && f.hp <= f.maxHp * u.threshold;
  if (u.type === 'restring' && f.strings > 0) return false; // 줄이 다 끊겨야 갈 수 있다
  return !ultActive(f) && f.gauge >= TUNING.ultGauge.max && (!u.canUse || u.canUse(f));
}

// 궁 게이지. 차는 규칙(맞힘/막음/막힘)은 모든 캐릭터 공통이고, 양만 캐릭터별 배율 ult.gaugeMul (YO 처럼 궁을 자주 쓰는 캐릭터).
// 궁이 켜져 있는 동안은 차지 않는다
function addGauge(f, amount) {
  if (ultActive(f) || hasNoUlt(f) || isCleanseUlt(f)) return;
  f.gauge = Math.min(TUNING.ultGauge.max, f.gauge + amount * (charOf(f).ult.gaugeMul || 1));
}

// 인장 (ult.seal, DONG): 궁 중에 맞힐 때마다 +1 (막히면 부르지 않음). count 개가 되면 fuse 프레임 뒤에 터진다 —
// 방어 배율을 거치지 않는 피해라 가드·피해 감소와 상관없이 들어가고, 터지면 궁이 끝난다
function addSeal(a, dmg) {
  const S = charOf(a).ult.seal;
  if (!S || !ultActive(a) || a.sealFuse) return;
  a.sealDmg += dmg;
  if (++a.seals < S.count) return;
  a.sealFuse = S.fuse;
  a.ultTimer = Math.max(a.ultTimer, S.fuse + 1); // 터지기 전에 궁 시간이 끝나지 않게
}

// 명중 처리 뒤에 두 사람을 차례로 (피해는 상대에게만 가므로 순서와 상관없음).
// 터지면 상대는 무조건 뒤로 넘어진다. 던지기·해킹(OMEN) 중에는 그 동작이 끝날 때까지 기다린다 (끊으면 던져지던 쪽이 멈춰 버림)
function updateSeals(state) {
  for (const a of state.fighters) {
    if (!a.sealFuse) continue;
    const d = state.fighters[1 - a.index];
    if (a.sealFuse === 1 && [a.st, d.st].some((s) => s === 'throw' || s === 'thrown' || s === 'glitch' || s === 'dagger')) {
      a.ultTimer = Math.max(a.ultTimer, 2);
      continue;
    }
    if (--a.sealFuse) continue;
    const dmg = a.sealDmg; // 인장을 새긴 타격들이 실제로 입힌 피해를 한 번 더
    d.hp -= dmg;
    knockDown(d, Math.sign(d.x - a.x) || a.facing);
    a.seals = 0;
    a.sealDmg = 0;
    a.ultTimer = 0;
    emit(state, 'sealBurst', { who: a.index, target: d.index, x: d.x, y: d.y + 90, dmg });
    emit(state, 'ultEnd', { who: a.index, x: a.x, y: 180 });
  }
}

function passiveHook(f, name) {
  const p = charOf(f).passive;
  if (p && p[name]) p[name](f);
}

// 기술 수치: TUNING.moves → 캐릭터 고유 덮어쓰기(c.moves, 항상) → 궁 중 사거리 배율(ult.reachMul, 잡기 제외) → 궁 중 덮어쓰기(ult.moves, 그림에 맞춘 값이 우선).
// 합친 결과를 캐릭터·기술별로 한 번만 만든다
const ultMoveCache = {};
function getMove(f, id) {
  if (id === 'skill') return charOf(f).skill.move;
  if (id === 'ult') return charOf(f).ult.move;
  let base = TUNING.moves[id];
  const own = charOf(f).moves && charOf(f).moves[id]; // 캐릭터 고유 기술 수치 (항상 적용, 예: SOO 빠른 콤보)
  if (own) {
    const k = f.charId + '/base/' + id;
    base = ultMoveCache[k] || (ultMoveCache[k] = Object.assign({}, base, own));
  }
  if (!ultActive(f)) return base;
  const u = charOf(f).ult;
  const over = u.moves && u.moves[id];
  const longer = u.reachMul && base.category !== 'grab';
  if (!over && !longer) return base;
  const key = f.charId + '/' + id;
  return ultMoveCache[key] || (ultMoveCache[key] = Object.assign({}, base,
    longer ? { reach: Math.round(base.reach * u.reachMul) } : null, over));
}

// ---------- 판정 박스 ----------

function isCrouching(f) {
  return f.st === 'crouch' || (f.st === 'attack' && f.move === 'crouchPunch') || (f.st === 'hitstun' && f.crouchHit);
}

function isDownish(f) {
  return f.st === 'down' || (f.st === 'knockdown' && f.y <= 0);
}

function getHurtbox(f) {
  const B = TUNING.body;
  if (isDownish(f)) return { x: f.x - B.downWidth / 2, y: 0, w: B.downWidth, h: B.downHeight };
  const s = bodyScale(f);
  const w = B.width * s;
  const h = isCrouching(f) ? B.crouchHeight : B.standHeight * s; // 앉은 높이는 크기와 무관하게 고정
  return { x: f.x - w / 2, y: f.y, w, h };
}

function moveIsActive(f, m) {
  return f.sf >= m.startup && f.sf < m.startup + m.active;
}

// 현재 판정이 살아 있는 공격 박스 (없으면 null). 렌더러 디버그 표시에도 사용.
function getActiveHitbox(f) {
  if (f.st !== 'attack' && f.st !== 'airAttack') return null;
  const m = getMove(f, f.move);
  if (!m || f.moveHit || !moveIsActive(f, m)) return null;
  return { rect: hitboxRect(f, m), move: m };
}

function hitboxRect(f, m) {
  const x1 = f.x + f.facing * m.reach;
  return { x: Math.min(f.x, x1), y: f.y + m.hitY[0], w: m.reach, h: m.hitY[1] - m.hitY[0] };
}

function overlaps(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function halfWidth(f) { return (TUNING.body.width * bodyScale(f)) / 2; }

function clampToStage(f) {
  const s = TUNING.stage, h = halfWidth(f);
  if (f.x < s.left + h) f.x = s.left + h;
  if (f.x > s.right - h) f.x = s.right - h;
}

function atWall(f) {
  const s = TUNING.stage, h = halfWidth(f);
  return f.x <= s.left + h + 1 || f.x >= s.right - h - 1;
}

// ---------- 입력 이력 ----------

function recordInput(f, inp, now) {
  for (const b of BUTTONS) if (inp[b] && !f.prev[b]) f.press[b] = now;
  f.prev = inp;
}

function fresh(f, btn, now) {
  return f.press[btn] > f.used[btn] && now - f.press[btn] <= TUNING.inputBuffer;
}

function consume(f, btn) { f.used[btn] = f.press[btn]; }

// J 와 K 가 simulWindow 이내에 눌렸으면 잡기 (순서 무관)
function grabRequested(f, now) {
  const a = f.press.attack, g = f.press.guard;
  const latest = Math.max(a, g);
  return Math.abs(a - g) <= TUNING.simulWindow && latest > f.grabUsed && now - latest <= TUNING.inputBuffer;
}

function consumeGrab(f) {
  f.grabUsed = Math.max(f.press.attack, f.press.guard);
  consume(f, 'attack');
  consume(f, 'guard');
}

// ---------- 이벤트 ----------

function emit(state, type, data) {
  state.events.push(Object.assign({ type, frame: state.frame }, data));
}

// ---------- 상태 전이 ----------

function setSt(f, st) {
  if (f.st !== st) { f.st = st; f.sf = 0; }
}

function toNeutral(f, inp) {
  const wasLow = isCrouching(f);
  f.move = null; f.sf = 0; f.vx = 0; f.stun = 0; f.comboTaken = 0; f.crouchHit = false; f.hitLow = false;
  if (f.y > 0) { f.st = 'jump'; return; }
  f.st = inp.crouch ? 'crouch' : inp.guard ? 'guard' : 'idle';
  if (f.st === 'crouch' && wasLow) f.sf = TUNING.crouchEnterFrames; // 이미 앉아 있었으면 앉는 동작 생략
}

function startMove(state, f, id, st = 'attack') {
  const prev = f.st;
  f.st = st; f.move = id; f.sf = 0; f.moveStart = state.frame;
  f.moveHit = false; f.blocked = false; f.connectFrame = -1;
  if (st === 'attack') {
    // 걷다가 때리면 걷던 속도를 조금 이어 가며 미끄러진다 (잡기는 제외: 잡기 사거리가 늘어나지 않게)
    const m = getMove(f, id);
    f.vx = prev === 'walk' && m.category !== 'grab' && !m.dashSpeed ? f.vx * TUNING.attackSlide : 0;
  }
}

function faceOpponent(f, opp) {
  if (opp.x !== f.x) f.facing = opp.x > f.x ? 1 : -1;
}

function updateFighter(state, f, opp, inp) {
  if (f.invuln > 0) f.invuln--;
  if (f.skillCd > 0) f.skillCd--;
  if (f.dashCd > 0) f.dashCd--;
  if (state.mode === 'practice' && state.ultLock[f.index]) { // 궁 고정: 줄지 않음 (R 리셋 뒤에도 유지)
    if (isSkillUlt(f)) f.gauge = TUNING.ultGauge.max; else f.ultTimer = charOf(f).ult.duration;
  }
  else if (f.ultTimer > 0) {
    f.ultTimer--;
    if (f.ultTimer === 0) { f.seals = 0; f.sealDmg = 0; emit(state, 'ultEnd', { who: f.index, x: f.x, y: 180 }); }
  }
  f.sf++;

  // 정화형 궁 (OMEN): 어떤 상태에서든 I 로 즉시 (모션 없음)
  if (isCleanseUlt(f) && fresh(f, 'ult', state.frame) && canUseUlt(f) && canEscape(state, f)) {
    omenCleanse(state, f, opp);
    return;
  }

  // 탈출 궁 (ult.escape, GYU): 어떤 상태에서든 I 로 바로 궁 시작 모션으로 빠져나간다
  if (charOf(f).ult.escape && fresh(f, 'ult', state.frame) && canUseUlt(f) && canEscape(state, f)) {
    startUlt(state, f, opp);
    return;
  }

  switch (f.st) {
    case 'idle': case 'walk': case 'crouch': case 'guard':
      doNeutral(state, f, opp, inp); break;
    case 'jump': doAir(state, f, inp); break;
    case 'airAttack': doAirAttack(state, f); break;
    case 'attack': doAttack(state, f, inp); break;
    case 'dash': doDash(state, f, inp); break;
    case 'hitstun':
    case 'blockstun':
      if (--f.stun <= 0) toNeutral(f, inp);
      break;
    case 'down':
      if (state.mode === 'match' && f.hp <= 0) break; // KO 되면 일어나지 않음
      if (f.sf >= TUNING.downTime) {
        toNeutral(f, inp);
        f.invuln = TUNING.wakeupInvuln;
        emit(state, 'wakeup', { who: f.index });
      }
      break;
    case 'glitch': doGlitch(state, f, inp); break;
    case 'restring': doRestring(state, f, inp); break; // 맞거나 잡히면 st 가 바뀌어 저절로 취소
    case 'ultStart':
      if (charOf(f).ult.roll) f.vx = -f.facing * rollStep(charOf(f).ult, f.sf);
      if (charOf(f).ult.wave && f.sf === charOf(f).ult.releaseFrame) spawnWaves(state, f);
      if (charOf(f).ult.shot && f.sf === charOf(f).ult.releaseFrame) spawnShot(state, f);
      if (f.sf >= ultStartFrames(f)) toNeutral(f, inp);
      break;
    case 'throw': doThrow(state, f, opp, inp); break;
    case 'daggerEnd':
      if (f.sf >= charOf(f).ult.dagger.recovery) toNeutral(f, inp);
      break;
    // 'dagger': updateDaggers 가 처리
    // 'knockdown', 'thrown': 물리/상대가 처리
  }
}

// 줄 갈기 (LEE): restoreAt 에 줄을 채우고 게이지를 쓴다. 그전에 끊기면 둘 다 그대로 남는다
function startRestring(state, f) {
  consume(f, 'ult');
  f.st = 'restring'; f.sf = 0; f.vx = 0; f.move = null;
  emit(state, 'ult', { who: f.index, x: f.x, y: 200, text: charOf(f).ult.name, small: true });
}

function doRestring(state, f, inp) {
  const u = charOf(f).ult;
  if (f.sf === u.restoreAt) {
    f.strings = u.strings.max;
    f.gauge = 0;
    emit(state, 'restring', { who: f.index, x: f.x, y: f.y + 110 });
  }
  if (f.sf >= u.frames) toNeutral(f, inp);
}

// 궁 시작 (버프형·스킬형). 궁 시작 모션 동안 무적 — 탈출 궁은 총을 쏘는 순간(releaseFrame)까지만
function startUlt(state, f, opp) {
  const c = charOf(f);
  if (canExecute(f, opp)) { startExecution(state, f, opp); return; }
  consume(f, 'ult');
  if (!isSkillUlt(f)) f.ultTimer = c.ult.duration;
  f.gauge = 0;
  f.seals = 0; f.sealDmg = 0; f.sealFuse = 0;
  if (c.ult.onStart) c.ult.onStart(f);
  if (c.ult.escape) { // 맞던·넘어지던·잡히던 상태를 모두 끊는다. 공중이면 그대로 떨어지며 구른다 (physics: y > 0 이면 중력)
    faceOpponent(f, opp);
    f.stun = 0; f.push = 0; f.crouchHit = false; f.hitLow = false; f.comboTaken = 0;
    if (f.st === 'thrown') f.y = 0; // 던지는 쪽은 doThrow 에서 놓친다
    if (!NEUTRAL_STATES.includes(f.st)) emit(state, 'escape', { who: f.index, x: f.x, y: f.y + 90 }); // 실제로 빠져나갈 때만 'ESCAPE!'
  }
  f.st = 'ultStart'; f.sf = 0; f.vx = 0; f.move = null;
  f.invuln = Math.max(f.invuln, c.ult.escape ? c.ult.releaseFrame : ultStartFrames(f));
  emit(state, 'ult', { who: f.index, x: f.x, y: 200, text: c.ult.name, small: !!c.ult.escape }); // 탈출 궁은 자주 쓰니 연출을 작게 (YO 처럼)
}

// 정화형 궁 (OMEN "해킹"): 맞던·넘어지던·잡히던 상태를 모두 끊고 그 자리(땅)에서 'glitch' 상태로 멈춘다.
// 지지직거리는 glitchFrames 동안 완전 면역이고 체력이 조금씩 차오른다 (게임을 해킹해 피를 채우는 연출, render.js).
// 시작할 때 가까운 상대는 밀려나고 하던 공격이 끊긴다. 끝나면 짧은 무적(invuln) 뒤 평소대로
function omenCleanse(state, f, opp) {
  const u = charOf(f).ult;
  consume(f, 'ult');
  f.ultUsed = true;
  f.glitchHeal = Math.min(Math.round(f.maxHp * u.heal), f.maxHp - f.hp);
  f.glitchGiven = 0;
  f.stun = 0; f.push = 0; f.vx = 0; f.vy = 0; f.y = 0; f.crouchHit = false; f.hitLow = false; f.comboTaken = 0; // 공중이었어도 땅으로 (순간이동 = 해킹)
  f.move = null; f.st = 'glitch'; f.sf = 0;
  faceOpponent(f, opp);
  f.invuln = u.glitchFrames + 1;
  if (Math.abs(opp.x - f.x) < u.pushRange && opp.st !== 'throw' && opp.st !== 'dagger' && !state.execution) {
    const dir = Math.sign(opp.x - f.x) || f.facing;
    opp.push = dir * u.pushback;
    if (opp.st === 'attack' || opp.st === 'airAttack' || opp.st === 'dash') toNeutral(opp, opp.prev); // 하던 공격이 끊긴다 (공중이면 점프 상태로)
  }
  state.hitstop = Math.max(state.hitstop, 8);
  emit(state, 'omen', { who: f.index, x: f.x, y: 100, frames: u.glitchFrames });
}

function doGlitch(state, f, inp) {
  const u = charOf(f).ult, L = u.glitchFrames;
  f.invuln = Math.max(f.invuln, 2);
  const target = Math.round((f.glitchHeal * Math.min(f.sf, L)) / L); // 체력이 계단처럼 차오름
  f.hp += target - f.glitchGiven;
  f.glitchGiven = target;
  if (f.sf >= L) {
    if (f.glitchGiven > 0) emit(state, 'heal', { who: f.index, x: f.x, y: 200, amount: f.glitchGiven });
    emit(state, 'glitchEnd', { who: f.index, x: f.x, y: 100 });
    toNeutral(f, inp);
    f.invuln = u.invuln;
  }
}

// ---------- 처형 (GYU 궁: 상대 체력 10% 이하) ----------
// 상대 체력이 ult.execute.threshold 이하일 때 궁을 쓰면 구르기 대신 처형. 그 자리에서 둘 다 멈추고 (입력·물리·타이머 모두 정지)
// 처형 모션 → 영상 → 게임으로 돌아옴 → 붉게 터짐 → 증발 → 끝나면 상대 KO. 연출은 render.js 가 state.execution.t 로 그린다
function canExecute(f, opp) {
  const E = charOf(f).ult.execute;
  return !!E && opp.hp > 0 && opp.hp <= opp.maxHp * E.threshold && opp.st !== 'glitch' && opp.st !== 'dagger'; // 해킹 중(면역)인 OMEN·단검인 YOO 는 처형 못 함
}

function executionTimes(E) { // 구간 경계 (프레임): dark 영상 시작, lit 게임으로 돌아옴, impact 붉게 터짐, end 끝
  const dark = E.motion + E.fadeOut, lit = dark + E.video, impact = lit + (E.drop || 0);
  return { dark, lit, impact, end: impact + E.blast };
}

function startExecution(state, f, opp) {
  consume(f, 'ult');
  f.gauge = 0;
  faceOpponent(f, opp); faceOpponent(opp, f);
  for (const x of [f, opp]) { x.vx = 0; x.push = 0; }
  f.st = 'execute'; f.sf = 0; f.move = null; f.stun = 0; f.y = 0; f.vy = 0; f.crouchHit = false; f.hitLow = false;
  state.shots = [];
  state.execution = { who: f.index, t: 0 };
  emit(state, 'execute', { who: f.index, x: f.x, y: 200 });
}

function stepExecution(state) {
  const X = state.execution, f = state.fighters[X.who], d = state.fighters[1 - X.who];
  const E = charOf(f).ult.execute, T = executionTimes(E);
  X.t++;
  f.sf = X.t;
  if (X.t === E.fire) emit(state, 'execFire', { who: f.index, x: f.x, y: 330 });
  if (X.t === T.impact) { // 붉게 터지는 순간: 상대가 쓰러진다
    d.hp = 0;
    d.st = 'down'; d.sf = 0; d.move = null; d.stun = 0; d.y = 0; d.vy = 0; d.vx = 0; d.crouchHit = false; d.hitLow = false;
    d.facing = Math.sign(f.x - d.x) || -f.facing;
    emit(state, 'execBlast', { who: f.index, x: d.x, y: 60 });
  }
  if (X.t >= T.end) {
    state.execution = null;
    toNeutral(f, f.prev);
  }
}

// 탈출 궁을 쓸 수 있는 상태: 궁 모션 중·던지는 중이 아니고, 매치에서 KO 되지 않았을 때 (그 밖엔 전부 — 피격·막힘·넉백·다운·잡힘·공격·점프)
function canEscape(state, f) {
  if (f.st === 'ultStart' || f.st === 'throw' || f.st === 'execute') return false;
  return !(state.mode === 'match' && (f.hp <= 0 || state.phase !== 'fight'));
}

// 구르기: 궁 시작 sf 프레임째에 뒤로 움직일 거리 (ult.roll 의 GIF 시각·거리 표를 궁 모션 길이에 맞춰 직선 보간)
function rollAt(u, sf) {
  const R = u.roll, ms = (sf / u.startFrames) * R.totalMs;
  for (let i = 1; i < R.ms.length; i++) {
    if (ms < R.ms[i]) return R.dist[i - 1] + ((R.dist[i] - R.dist[i - 1]) * (ms - R.ms[i - 1])) / (R.ms[i] - R.ms[i - 1]);
  }
  return R.dist[R.dist.length - 1];
}
function rollStep(u, sf) { return rollAt(u, sf) - rollAt(u, sf - 1); }

function doNeutral(state, f, opp, inp) {
  const T = TUNING, now = state.frame, c = charOf(f);
  faceOpponent(f, opp);

  if (grabRequested(f, now)) { consumeGrab(f); startMove(state, f, 'grab'); return; }

  if (fresh(f, 'ult', now) && canUseUlt(f) && c.ult.type === 'move') {
    consume(f, 'ult');
    f.gauge = 0;
    startMove(state, f, 'ult');
    emit(state, 'ult', { who: f.index, x: f.x, y: 200, text: c.ult.name, small: true }); // 자주 쓰는 궁이라 연출은 작게
    return;
  }

  if (fresh(f, 'ult', now) && canUseUlt(f)) {
    if (c.ult.type === 'restring') startRestring(state, f);
    else if (c.ult.type === 'dagger') startDagger(state, f);
    else startUlt(state, f, opp);
    return;
  }

  if (c.skill && fresh(f, 'skill', now) && f.skillCd === 0) {
    consume(f, 'skill');
    f.skillCd = c.skill.cooldown;
    startMove(state, f, 'skill');
    return;
  }

  // 대시: 서 있기·걷기에서만. 앉기·가드 중에 누른 L 은 버린다 (일어난 뒤 대시로 나가지 않게)
  if (fresh(f, 'dash', now) && (inp.guard || inp.crouch)) consume(f, 'dash');
  if (fresh(f, 'dash', now) && f.dashCd === 0) {
    consume(f, 'dash');
    const back = f.facing > 0 ? inp.left && !inp.right : inp.right && !inp.left;
    f.st = 'dash'; f.sf = 0; f.move = null;
    f.dashDir = back ? -1 : 1;
    f.dashCd = TUNING.dash.cooldown;
    f.vx = f.facing * f.dashDir * dashSpeed(dashCfg(f), 0);
    return;
  }

  if (tryAttack(state, f, inp)) return;

  if (fresh(f, 'jump', now)) {
    consume(f, 'jump');
    f.st = 'jump'; f.sf = 0; f.move = null;
    f.vy = T.jumpVelocity;
    f.vx = ((inp.right ? 1 : 0) - (inp.left ? 1 : 0)) * T.jumpVx;
    f.airAttackUsed = false;
    return;
  }

  if (inp.crouch) { // 앉기: 가드 불가, 천천히 걷기 가능
    setSt(f, 'crouch');
    const cdir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
    f.vx = cdir ? cdir * (cdir === f.facing ? T.crouchWalkSpeed : T.crouchBackWalkSpeed) : 0;
    return;
  }
  if (inp.guard) { setSt(f, 'guard'); f.vx = 0; return; }   // 가드: 이동 불가

  const dir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
  if (dir) {
    setSt(f, 'walk');
    f.vx = dir * (dir === f.facing ? T.walkSpeed : T.backWalkSpeed);
  } else {
    setSt(f, 'idle');
    f.vx = 0;
  }
}

// J 입력 → 잡기(J+K) / 발차기(S→J) / 앉아서 펀치 / 펀치. 평상시와 앞 대시 캔슬이 같이 쓴다
function tryAttack(state, f, inp) {
  const T = TUNING, now = state.frame;
  if (grabRequested(f, now)) { consumeGrab(f); startMove(state, f, 'grab'); return true; }
  if (!fresh(f, 'attack', now) || inp.guard) return false;
  consume(f, 'attack');
  const d = f.press.attack - f.press.crouch; // S 가 먼저, 그 뒤 simulWindow 이내에 J
  if (d >= 0 && d <= T.simulWindow) startMove(state, f, 'kick');
  else if (inp.crouch) startMove(state, f, 'crouchPunch');
  else startMove(state, f, 'punch1');
  return true;
}

function dashCfg(f) { return f.dashDir > 0 ? TUNING.dash.forward : TUNING.dash.back; }

// sf 번째 프레임의 대시 속도. 선형 감속, 이동 프레임 합계 = distance
function dashSpeed(cfg, sf) {
  if (sf >= cfg.frames) return 0;
  return ((2 * cfg.distance) / (cfg.frames + 1)) * (1 - sf / cfg.frames);
}

function doDash(state, f, inp) {
  const cfg = dashCfg(f);
  const v = dashSpeed(cfg, f.sf);
  if (f.dashDir > 0 && f.sf >= cfg.cancelFrom && f.sf < cfg.frames && tryAttack(state, f, inp)) {
    f.push += f.facing * v * TUNING.dash.carry; // 미끄러지며 공격
    return;
  }
  f.vx = f.facing * f.dashDir * v;
  if (f.sf >= cfg.frames + cfg.recovery) toNeutral(f, inp);
}

function doAir(state, f, inp) {
  // 공중 조작: 방향키로 조금씩 조절
  const dir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
  if (dir) f.vx = Math.max(-TUNING.jumpVx, Math.min(TUNING.jumpVx, f.vx + dir * TUNING.airControl));
  if (!f.airAttackUsed && fresh(f, 'attack', state.frame)) {
    consume(f, 'attack');
    f.airAttackUsed = true;
    startMove(state, f, 'jumpKick', 'airAttack');
  }
}

function doAirAttack(state, f) {
  const m = getMove(f, f.move);
  if (f.sf >= m.startup + m.active + m.recovery) { f.st = 'jump'; f.move = null; }
}

function doAttack(state, f, inp) {
  const T = TUNING, now = state.frame;
  const m = getMove(f, f.move);
  const end = m.startup + m.active;

  // J→K / S→J→K: 판정 나오기 전이면 잡기로 전환
  if (m.convertible && f.sf <= m.startup && grabRequested(f, now)) {
    consumeGrab(f);
    startMove(state, f, 'grab');
    return;
  }

  // 펀치 콤보: 이전 타가 맞거나 막혔고, 유예 안에 J
  if (m.next && f.connectFrame >= 0 && f.sf >= end &&
      f.press.attack > f.used.attack && f.press.attack > f.moveStart &&
      now - f.connectFrame <= T.comboWindow) {
    consume(f, 'attack');
    startMove(state, f, m.next);
    return;
  }

  if (m.dashSpeed) {
    f.vx = (f.sf >= m.startup && f.sf < end && !f.moveHit) ? f.facing * m.dashSpeed : 0;
  }
  else if (f.vx) { // 걷기 관성: 몇 프레임 안에 멈춘다
    f.vx *= T.attackSlideDecay;
    if (Math.abs(f.vx) < 0.3) f.vx = 0;
  }

  if (m.category === 'grab' && f.sf === end && !f.moveHit) {
    emit(state, 'whiff', { who: f.index, x: f.x, y: 190 });
  }

  const rec = f.blocked && m.recoveryOnBlock ? m.recoveryOnBlock : m.recovery;
  if (f.sf >= end + rec) toNeutral(f, inp);
}

function startThrow(state, a, d) {
  a.st = 'throw'; a.sf = 0; a.move = null; a.vx = 0; a.throwDir = -a.facing;
  d.st = 'thrown'; d.sf = 0; d.move = null; d.vx = 0; d.vy = 0; d.y = 0; d.push = 0; d.stun = 0;
  emit(state, 'grab', { who: a.index, x: (a.x + d.x) / 2, y: 110 });
}

function doThrow(state, f, opp, inp) {
  const T = TUNING;
  if (opp.st !== 'thrown') { toNeutral(f, inp); return; } // 상대가 탈출 궁으로 빠져나감 (GYU)
  // 던지는 방향은 잡은 순간 정해지고(항상 뒤, 어깨 너머로 넘기기) 입력으로 바뀌지 않는다

  opp.x = f.x + f.facing * T.throw.holdDistance;
  opp.y = 0;

  if (f.sf >= T.throw.duration) {
    const dmg = Math.round(moveDamage(f, getMove(f, 'grab')) * attackMul(f) * defenseMul(opp));
    opp.hp -= dmg;
    passiveHook(opp, 'onHit');
    addGauge(f, TUNING.ultGauge.onHit);
    addSeal(f, dmg);
    opp.comboTaken = 1;
    opp.x = f.x + f.throwDir * T.throw.landDistance;
    clampToStage(opp);
    // 바로 누운 상태로. sf 를 음수로 시작해 다운 시간을 downExtra 만큼 늘린다
    opp.st = 'down'; opp.sf = -T.throw.downExtra;
    opp.vx = 0; opp.vy = 0;
    opp.facing = -f.throwDir; // 던진 사람 쪽을 보고 누움 (발이 던진 사람 쪽)
    toNeutral(f, inp);
    state.hitstop = Math.max(state.hitstop, T.hitstop.throw);
    emit(state, 'throw', { who: f.index, x: opp.x, y: 80, dmg });
  }
}

// ---------- 물리 ----------

function physics(state, f) {
  const T = TUNING;
  if (f.st === 'throw' || f.st === 'thrown') return;
  const airborne = f.y > 0 || f.st === 'jump' || f.st === 'airAttack' || f.st === 'knockdown';
  f.x += f.vx;
  if (airborne) {
    f.vy -= T.gravity;
    f.y += f.vy;
    if (f.y <= 0) { f.y = 0; f.vy = 0; land(state, f); }
  }
  if (f.push) {
    f.x += f.push;
    f.push *= T.pushFriction;
    if (Math.abs(f.push) < 0.2) f.push = 0;
  }
  clampToStage(f);
}

function land(state, f) {
  if (f.st === 'knockdown') {
    f.st = 'down'; f.sf = 0; f.vx = 0;
    emit(state, 'land', { who: f.index, x: f.x, y: 0 });
  } else if (f.st === 'jump' || f.st === 'airAttack') {
    toNeutral(f, f.prev);
  }
}

// 몸끼리 겹치지 않게 (대칭 처리). 점프로 충분히 높으면 넘어갈 수 있다.
function separate(a, b) {
  const B = TUNING.body;
  const skip = ['throw', 'thrown', 'knockdown'];
  if (skip.includes(a.st) || skip.includes(b.st) || a.st === 'dagger' || b.st === 'dagger') return; // 단검은 몸을 뚫고 지나간다
  if (!(a.y < b.y + B.pushHeight && b.y < a.y + B.pushHeight)) return;
  const minD = halfWidth(a) + halfWidth(b);
  const dx = b.x - a.x;
  if (Math.abs(dx) >= minD) return;
  const dir = dx !== 0 ? Math.sign(dx) : a.facing;
  const over = minD - Math.abs(dx);
  // 대시 중인 쪽만 있으면 그쪽이 전부 물러난다 (상대를 밀지 않고 부딪혀 멈춤)
  const share = a.st === 'dash' && b.st !== 'dash' ? 1 : b.st === 'dash' && a.st !== 'dash' ? 0 : 0.5;
  a.x -= dir * over * share;
  b.x += dir * over * (1 - share);
  clampToStage(a); clampToStage(b);
  if (Math.abs(b.x - a.x) < minD) {
    if (atWall(a)) b.x = a.x + dir * minD; else a.x = b.x - dir * minD;
    clampToStage(a); clampToStage(b);
  }
}

// ---------- 명중 판정: 먼저 모두 판정 → 그다음 한꺼번에 적용 ----------

function vulnerable(d) {
  return d.invuln === 0 && !UNHITTABLE_STATES.includes(d.st);
}

function detectHit(a, d) {
  const hb = getActiveHitbox(a);
  if (!hb || !vulnerable(d)) return null;
  const m = hb.move;
  if (m.category === 'grab' && (d.y > 0 || d.st === 'hitstun')) return null;
  return overlaps(hb.rect, getHurtbox(d)) ? m : null;
}

function canBlock(d, a) {
  if (d.st !== 'guard' && d.st !== 'blockstun') return false;
  if (d.y > 0) return false;
  const side = a.x === d.x ? d.facing : Math.sign(a.x - d.x);
  return side === d.facing;
}

// 적용 전 스냅샷으로 결과를 계산 (부작용 없음)
function computeOutcome(a, d, m) {
  if (m.category === 'grab') return { kind: 'grab', move: m };
  const blocked = canBlock(d, a);
  let crush = null, mul = 1, knockdown = false;
  if (!blocked) {
    if (m.category === 'kick' && isCrouching(d)) { crush = 'low'; mul = m.crouchBonus || 1; }
    if (m.category === 'punch' && d.y > 0) crush = 'air';
    if (d.y > 0) knockdown = true; // 공중 피격은 다운
  }
  const armored = !blocked && hasArmor(d);
  const dmg = blocked ? 0 : Math.round(moveDamage(a, m) * attackMul(a) * stringMul(a, m) * mul * defenseMul(d));
  return {
    kind: blocked ? 'block' : 'hit', move: m, dmg, crush, crouching: isCrouching(d), lowHit: !!m.lowHit,
    knockdown: knockdown && !armored, armored,
    hitY: a.y + (m.hitY[0] + m.hitY[1]) / 2,
  };
}

function applyOutcome(state, a, d, o) {
  const T = TUNING, m = o.move;
  a.moveHit = true;
  a.connectFrame = state.frame;
  if (o.kind === 'block') a.blocked = true;

  if (o.kind === 'grab') {
    startThrow(state, a, d);
    state.hitstop = Math.max(state.hitstop, 4);
    return;
  }

  const dir = Math.sign(d.x - a.x) || a.facing;
  const fx = d.x - dir * halfWidth(d);
  if (a.strings > 0) { // 맞거나 막히면 1줄 끊김 (데미지는 computeOutcome 에서 끊기기 전 줄 수로 계산됨)
    a.strings--;
    emit(state, 'snap', { who: a.index, left: a.strings });
  }
  const pushBack = (amount) => {
    if (atWall(d) && Math.sign(d.x - T.stage.width / 2) === dir) a.push -= dir * amount;
    else d.push = dir * amount;
  };

  if (o.kind === 'block') {
    d.st = 'blockstun'; d.sf = 0; d.stun = m.blockstun; d.vx = 0;
    pushBack(m.push * 0.8);
    passiveHook(d, 'onBlock');
    addGauge(d, T.ultGauge.onBlock);
    if (!m.noGauge) addGauge(a, T.ultGauge.onBlocked);
    state.hitstop = Math.max(state.hitstop, T.hitstop.block);
    emit(state, 'block', { who: a.index, x: fx, y: o.hitY, dir, category: m.category });
    return;
  }

  d.hp -= o.dmg;
  passiveHook(d, 'onHit');
  if (!m.noGauge) addGauge(a, T.ultGauge.onHit); // noGauge: 궁 기술이 스스로 게이지를 채워 무한 반복되지 않게
  if (m.heal) { // 흡혈: 맞혔을 때만 (막히면 없음)
    const healed = Math.min(m.heal, a.maxHp - a.hp);
    a.hp += healed;
    if (healed > 0) emit(state, 'heal', { who: a.index, x: a.x, y: 200, amount: healed });
  }
  d.comboTaken++;
  addSeal(a, o.dmg); // 게이지 뒤에: 터뜨린 타격으로는 게이지가 차지 않는다

  if (o.armored) {
    emit(state, 'armor', { who: d.index, x: fx, y: o.hitY, dmg: o.dmg });
  } else if (o.knockdown) {
    knockDown(d, dir);
  } else {
    d.st = 'hitstun'; d.sf = 0; d.move = null; d.stun = m.hitstun; d.vx = 0;
    d.crouchHit = o.crouching; // 앉은 채 맞으면 앉은 판정 그대로
    d.hitLow = o.lowHit;       // 하단 피격 모션용
    pushBack(m.push);
  }

  const heavy = !!(m.heavy || o.knockdown);
  state.hitstop = Math.max(state.hitstop, o.crush ? T.hitstop.crush : heavy ? T.hitstop.heavy : T.hitstop.hit);
  emit(state, 'hit', { who: a.index, x: fx, y: o.hitY, dmg: o.dmg, crush: o.crush, category: m.category, combo: d.comboTaken, dir, heavy, knockdown: !!o.knockdown });
}

// dir 쪽으로 날아가 다운 (점프 중에 맞았을 때와 같음)
function knockDown(d, dir) {
  const K = TUNING.knockdown;
  d.st = 'knockdown'; d.sf = 0; d.move = null; d.stun = 0; d.crouchHit = false; d.hitLow = false;
  d.vx = dir * K.vx; d.vy = Math.max(d.vy, 0) * 0.3 + K.vy * 0.6;
}

function resolveHits(state, a, b) {
  const ma = detectHit(a, b), mb = detectHit(b, a);
  let oa = ma ? computeOutcome(a, b, ma) : null;
  let ob = mb ? computeOutcome(b, a, mb) : null;

  if (oa && ob && oa.kind === 'grab' && ob.kind === 'grab') {
    const dir = Math.sign(b.x - a.x) || a.facing;
    toNeutral(a, a.prev); toNeutral(b, b.prev);
    a.push = -dir * TUNING.grabClashPush; b.push = dir * TUNING.grabClashPush;
    emit(state, 'clash', { x: (a.x + b.x) / 2, y: 110 });
    return;
  }
  // 공격 > 잡기: 같은 프레임이면 잡기는 무효
  if (oa && oa.kind === 'grab' && ob) oa = null;
  if (ob && ob.kind === 'grab' && oa) ob = null;

  if (oa) applyOutcome(state, a, b, oa);
  if (ob) applyOutcome(state, b, a, ob);
}

// ---------- 파도 (SOO 궁) ----------
// 궁 시작 모션의 releaseFrame 에 시전자 등 뒤 화면 끝에서 출발해 상대 쪽으로 화면을 가로지른다.
// 판정은 바닥부터 hitHeight 까지 → 점프로 넘을 수 있다. 가드 불가, 맞으면 다운. 시전자는 맞지 않는다.

function spawnWaves(state, f) {
  const W = charOf(f).ult.wave, s = TUNING.stage, dir = f.facing;
  const x0 = dir > 0 ? -W.hitWidth : s.width + W.hitWidth;
  for (let i = 0; i < W.count; i++) state.waves.push({ owner: f.index, dir, x: x0 - dir * i * W.gap * W.speed, hit: false });
  emit(state, 'waveCall', { who: f.index, x: f.x, y: 0, dir });
}

function waveRect(w, W) { return { x: w.x - W.hitWidth / 2, y: 0, w: W.hitWidth, h: W.hitHeight }; }

function updateWaves(state) {
  if (!state.waves.length) return;
  const T = TUNING, s = T.stage;
  state.waves = state.waves.filter((w) => {
    const owner = state.fighters[w.owner], d = state.fighters[1 - w.owner];
    const W = charOf(owner).ult.wave;
    w.x += w.dir * W.speed;
    if (!w.hit && vulnerable(d) && overlaps(waveRect(w, W), getHurtbox(d))) {
      w.hit = true;
      const dmg = Math.round(statOf(owner.charId, 'attack') * W.power * defenseMul(d));
      d.hp -= dmg;
      passiveHook(d, 'onHit');
      d.comboTaken++;
      d.st = 'knockdown'; d.sf = 0; d.move = null; d.stun = 0; d.push = 0; d.crouchHit = false; d.hitLow = false;
      d.vx = w.dir * T.knockdown.vx; d.vy = T.knockdown.vy;
      state.hitstop = Math.max(state.hitstop, T.hitstop.heavy);
      emit(state, 'hit', { who: owner.index, x: d.x, y: W.hitHeight * 0.6, dmg, crush: null, category: 'wave', combo: d.comboTaken, dir: w.dir, heavy: true, knockdown: true });
    }
    return w.dir > 0 ? w.x < s.width + W.hitWidth * 2 : w.x > -W.hitWidth * 2; // 반대편 화면 밖으로 나가면 끝
  });
}

// ---------- 총알 (GYU 궁) ----------
// 궁 시작 모션의 releaseFrame 에 총구(몸 중심 앞 offsetX, 높이 y)에서 상대 쪽으로 곧게 날아간다.
// 한 발, 맞거나 막히면 사라짐. 가드 가능, 앉으면 머리 위로 지나감(높이 y > 앉은 몸 높이). 궁 기술이라 게이지는 안 참.

function spawnShot(state, f) {
  const S = charOf(f).ult.shot;
  const x = f.x + f.facing * S.offsetX, y = f.y + S.y;
  state.shots.push({ owner: f.index, dir: f.facing, x, y });
  emit(state, 'shot', { who: f.index, x, y, dir: f.facing });
}

function shotRect(s, S) { return { x: s.x - S.hitWidth / 2, y: s.y - S.hitHeight / 2, w: S.hitWidth, h: S.hitHeight }; }

function updateShots(state) {
  if (!state.shots || !state.shots.length) return;
  const T = TUNING, st = T.stage;
  state.shots = state.shots.filter((s) => {
    const owner = state.fighters[s.owner], d = state.fighters[1 - s.owner];
    const S = charOf(owner).ult.shot;
    // 빠른 총알이 몸을 건너뛰지 않게 이번 프레임에 지나간 구간 전체로 판정
    const prevX = s.x;
    s.x += s.dir * S.speed;
    const sweep = { x: Math.min(prevX, s.x) - S.hitWidth / 2, y: s.y - S.hitHeight / 2, w: S.speed + S.hitWidth, h: S.hitHeight };
    if (vulnerable(d) && overlaps(sweep, getHurtbox(d))) {
      const from = { x: prevX - s.dir * 1, facing: s.dir }; // canBlock 은 공격 위치로 앞뒤를 본다 → 총알이 온 쪽
      const dir = s.dir, fx = d.x - dir * halfWidth(d);
      if (canBlock(d, from)) {
        d.st = 'blockstun'; d.sf = 0; d.stun = S.blockstun; d.vx = 0; d.push = dir * S.push * 0.8;
        passiveHook(d, 'onBlock');
        addGauge(d, T.ultGauge.onBlock);
        state.hitstop = Math.max(state.hitstop, T.hitstop.block);
        emit(state, 'block', { who: s.owner, x: fx, y: s.y, dir, category: 'shot' });
        return false;
      }
      const dmg = Math.round(statOf(owner.charId, 'attack') * S.power * defenseMul(d));
      d.hp -= dmg;
      passiveHook(d, 'onHit');
      d.comboTaken++;
      if (hasArmor(d)) emit(state, 'armor', { who: d.index, x: fx, y: s.y, dmg });
      else if (d.y > 0) { // 공중에서 맞으면 다운 (일반 기술과 같은 규칙)
        d.st = 'knockdown'; d.sf = 0; d.move = null; d.stun = 0;
        d.vx = dir * T.knockdown.vx; d.vy = Math.max(d.vy, 0) * 0.3 + T.knockdown.vy * 0.6;
      } else {
        d.st = 'hitstun'; d.sf = 0; d.move = null; d.stun = S.hitstun; d.vx = 0;
        d.crouchHit = isCrouching(d); d.hitLow = false; d.push = dir * S.push;
      }
      state.hitstop = Math.max(state.hitstop, T.hitstop.heavy);
      emit(state, 'hit', { who: s.owner, x: fx, y: s.y, dmg, crush: null, category: 'shot', combo: d.comboTaken, dir, heavy: true, knockdown: d.st === 'knockdown' });
      return false;
    }
    return s.x > -60 && s.x < st.width + 60; // 화면 밖으로 나가면 끝
  });
}

// ---------- 단검 돌진 (YOO 궁) ----------
// 몸이 단검이 되어(st 'dagger', UNHITTABLE_STATES 라 완전 무적) windup 뒤 바라보던 쪽으로 날아간다.
// 상대를 지나치는 순간 판정하고, 맞든 막히든 빗나가든 상대의 바로 뒤에 나타난다 (st 'daggerEnd', 빈틈).

function startDagger(state, f) {
  consume(f, 'ult');
  f.gauge = 0;
  f.st = 'dagger'; f.sf = 0; f.vx = 0; f.push = 0; f.move = null; f.moveStart = state.frame;
  emit(state, 'ult', { who: f.index, x: f.x, y: 200, text: charOf(f).ult.name, small: true });
  emit(state, 'daggerStart', { who: f.index, x: f.x, y: charOf(f).ult.dagger.y });
}

function updateDaggers(state) {
  for (const f of state.fighters) {
    if (f.st !== 'dagger') continue;
    const D = charOf(f).ult.dagger, d = state.fighters[1 - f.index], dir = f.facing;
    if (f.sf < D.windup) continue;
    const from = f.x, to = f.x + dir * D.speed;
    if ((to - d.x) * dir < 0) { f.x = to; continue; }
    daggerPierce(state, f, d, D, from, dir);
  }
}

function daggerPierce(state, f, d, D, from, dir) {
  const y = f.y + D.y;
  const path = { x: Math.min(from, d.x), y: y - D.hitHeight / 2, w: Math.abs(d.x - from), h: D.hitHeight };
  const hit = vulnerable(d) && overlaps(path, getHurtbox(d));
  const blocked = hit && canBlock(d, { x: d.x - dir, facing: dir }); // 날아온 쪽을 보고 있어야 막는다

  // 상대 바로 뒤에 나타남. 벽에 붙어 자리가 없으면 상대를 앞으로 밀고 들어간다
  const minD = halfWidth(f) + halfWidth(d);
  f.x = d.x + dir * (minD + D.gap);
  clampToStage(f);
  if ((f.x - d.x) * dir < minD) { d.x = f.x - dir * minD; clampToStage(d); }
  f.st = 'daggerEnd'; f.sf = 0; f.facing = -dir;
  emit(state, 'daggerStrike', { who: f.index, x: d.x, y, dir });

  if (!hit) return;
  if (blocked) {
    d.st = 'blockstun'; d.sf = 0; d.stun = D.blockstun; d.vx = 0; d.push = 0;
    passiveHook(d, 'onBlock');
    addGauge(d, TUNING.ultGauge.onBlock);
    state.hitstop = Math.max(state.hitstop, TUNING.hitstop.block);
    emit(state, 'block', { who: f.index, x: d.x, y, dir, category: 'dagger' });
    return;
  }
  const dmg = Math.round(statOf(f.charId, 'attack') * D.power * defenseMul(d));
  d.hp -= dmg;
  passiveHook(d, 'onHit');
  d.comboTaken++;
  const armored = hasArmor(d);
  if (armored) emit(state, 'armor', { who: d.index, x: d.x, y, dmg });
  else { knockDown(d, dir); d.vx = 0; d.push = 0; } // 그 자리에서 쓰러짐 (YOO 가 바로 뒤에 남게)
  state.hitstop = Math.max(state.hitstop, TUNING.hitstop.crush);
  emit(state, 'hit', { who: f.index, x: d.x, y, dmg, crush: null, category: 'dagger', combo: d.comboTaken, dir, heavy: true, knockdown: !armored });
}

// ---------- 라운드 ----------

function checkKO(state) {
  const fs = state.fighters;
  if (state.mode === 'practice') {
    for (const f of fs) if (f.hp <= 0) {
      f.hp = f.maxHp;
      emit(state, 'refill', { who: f.index, x: f.x, y: 200 });
    }
    return;
  }
  const ko = fs.filter((f) => f.hp <= 0);
  if (!ko.length || state.phase !== 'fight') return;
  for (const f of ko) {
    f.hp = 0;
    if (f.st !== 'knockdown' && f.st !== 'down') {
      const other = fs[1 - f.index];
      const dir = Math.sign(f.x - other.x) || -f.facing;
      f.st = 'knockdown'; f.sf = 0; f.move = null;
      f.vx = dir * TUNING.knockdown.vx; f.vy = 10;
    }
  }
  state.phase = 'roundEnd';
  state.phaseTimer = TUNING.roundEndTime;
  state.roundResult = { winner: ko.length === 2 ? -1 : 1 - ko[0].index, reason: 'ko' };
  emit(state, 'ko', {});
}

function updatePhase(state) {
  if (state.mode !== 'match') return;
  switch (state.phase) {
    case 'intro':
      if (--state.phaseTimer <= 0) { state.phase = 'fight'; emit(state, 'fight', {}); }
      break;
    case 'fight':
      if (--state.timer <= 0) {
        state.timer = 0;
        const [a, b] = state.fighters;
        const ra = a.hp / a.maxHp, rb = b.hp / b.maxHp;
        state.roundResult = { winner: ra === rb ? -1 : ra > rb ? 0 : 1, reason: 'time' };
        state.phase = 'roundEnd';
        state.phaseTimer = TUNING.roundEndTime;
        emit(state, 'timeup', {});
      }
      break;
    case 'roundEnd':
      if (--state.phaseTimer <= 0) endRound(state);
      break;
  }
}

function endRound(state) {
  const w = state.roundResult ? state.roundResult.winner : -1;
  if (w >= 0) state.wins[w]++;
  if (w >= 0 && state.wins[w] >= TUNING.roundsToWin) {
    state.phase = 'matchEnd';
    state.matchWinner = w;
    emit(state, 'matchEnd', { winner: w });
    return;
  }
  state.round++;
  resetRound(state);
  state.phase = 'intro';
  state.phaseTimer = TUNING.roundIntro;
}

// ---------- 한 프레임 ----------

function step(state, inP1, inP2) {
  state.events = [];
  state.frame++;
  const acting = state.phase === 'fight';
  const inputs = acting ? [copyInput(inP1), copyInput(inP2)] : [neutralInput(), neutralInput()];
  const [a, b] = state.fighters;

  recordInput(a, inputs[0], state.frame);
  recordInput(b, inputs[1], state.frame);

  if (state.execution) { // 처형 연출: 둘 다 멈춤 (타이머도). 끝나면 아래 checkKO 가 KO 처리
    stepExecution(state);
    if (!state.execution) { checkKO(state); updatePhase(state); }
    return state;
  }

  if (state.hitstop > 0) { state.hitstop--; return state; }

  updateFighter(state, a, b, inputs[0]);
  updateFighter(state, b, a, inputs[1]);
  physics(state, a);
  physics(state, b);
  separate(a, b);
  resolveHits(state, a, b);
  updateDaggers(state);
  updateWaves(state);
  updateShots(state);
  updateSeals(state);
  checkKO(state);
  updatePhase(state);
  return state;
}
