'use strict';
// 대전·VS 화면에서 어떤 순간에 어떤 효과음을 낼지. state 를 읽기만 하고 절대 바꾸지 않는다.
// 판정(맞음·막음·잡기·KO…)은 sim.js 이벤트로, 동작 시작(휘두르기·점프·걷기…)은 직전 프레임과 비교해서 알아낸다.
// 온라인에서 되감기가 일어나면 다음 프레임에 바로잡힌 상태를 보고 그때 소리를 낸다.
// sound: createSoundBank (sfx.js) — play(name, delayMs), loop(name, on), cancel()

const CUE_ATTACKS = { punch1: 'jab_1', punch2: 'jab_2', punch3: 'jab_3', crouchPunch: 'low_jab', kick: 'kick', jumpKick: 'air_kick', grab: 'grab_reach' };
const CUE_HITS = { wave: 'soo_wave_hit', shot: 'gyu_bullet_hit', bolt: 'yo_bolt_hit' };
const CUE_STEP = { walk: 18, kwon: 24, crouch: 24, first: 6 }; // 발소리 간격(프레임)과 걷기 시작 뒤 첫 소리까지
const CUE_RESULT_DELAY = 1200; // ms. 라운드가 끝나고 승리음까지 (마지막 타격음과 겹치지 않게)
const CUE_VS = [[0, 'vs_slide'], [12, 'vs_stamp'], [32, 'stage_name']]; // VS 화면 프레임 (ui.js 로고가 12프레임째에 부딪힘)

function createCues(sound) {
  let prev = null;      // 직전 프레임 요약 (null = 방금 시작)
  let hitTurn = 0;      // 일반 타격 3가지를 번갈아
  let waveAt = -1000;

  function onEvents(state, events) {
    const armored = new Set(events.filter((e) => e.type === 'armor').map((e) => e.who));
    for (const e of events) {
      const f = state.fighters[e.who];
      switch (e.type) {
        case 'hit': {
          if (armored.has(1 - e.who)) break; // 버틴 소리 하나만
          let name = CUE_HITS[e.category] || (e.crush ? 'crush' : CHARACTERS[f.charId].sprite.set === 'kwon' ? 'kwon_hit' : e.heavy ? 'heavy' : null);
          if (!name) name = 'hit_' + (1 + (hitTurn++ % 3));
          sound.play(name); // 타격음 하나만. 피격 신음·콤보 알림음은 겹쳐 들려서 뺌 (2026-11-29)
          break;
        }
        case 'block': sound.play(e.category === 'shot' ? 'gyu_bullet_guard' : 'guard'); break;
        case 'armor': sound.play('armor'); break;
        case 'grab': sound.play('grab_lock'); break;
        case 'throw': sound.play('throw_land'); break;
        case 'whiff': sound.play('grab_miss'); break;
        case 'clash': sound.play('clash'); break;
        case 'land': sound.play('down'); break;
        case 'wakeup': sound.play('rise'); break;
        case 'ult':
          if (!e.small) sound.play('cutin');
          if (f.charId === 'JIN') sound.play('jin_transform');
          else if (f.charId === 'GYU') sound.play('gyu_roll');
          break;
        case 'ultEnd': if (f.charId === 'JIN') sound.play('jin_release'); break;
        case 'sealBurst': sound.play('crush'); break;
        case 'restring': sound.play('meter_full'); break; // LEE 줄 갈기 완료
        case 'escape': sound.play('gyu_escape'); break;
        case 'shot': sound.play('gyu_shot'); break;
        case 'daggerStart': case 'daggerStrike': sound.play('dash_f'); break; // YOO 단검: 변할 때·뚫고 지나갈 때
        case 'waveCall': sound.play('soo_slam'); break;
        case 'heal': if (CHARACTERS[f.charId].ult.type !== 'cleanse') sound.play('yo_heal'); break; // OMEN 해킹 회복은 해킹 소리(src/hackaudio.js)만
        case 'execute': sound.play('gyu_execution'); break;
        case 'execFire': sound.play('gyu_flare'); break;
        case 'execBlast': sound.play('gyu_red'); break;
        case 'ko': case 'timeup': // 무승부는 승리음 없음
          if (state.roundResult && state.roundResult.winner >= 0) sound.play('round_win', CUE_RESULT_DELAY);
          break;
      }
    }
  }

  function onFighter(state, f, p, me) {
    const entered = (st) => f.st === st && p.st !== st;
    const from = (...list) => list.includes(p.st);

    if ((f.st === 'attack' || f.st === 'airAttack') && (p.st !== f.st || p.moveStart !== f.moveStart)) {
      if (CUE_ATTACKS[f.move]) sound.play(CUE_ATTACKS[f.move]);
    }
    if (f.st === 'attack' && f.move === 'ult') { // YO 전격: 판정이 나오는 순간
      const at = getMove(f, 'ult').startup;
      if (f.sf >= at && !(p.move === 'ult' && p.sf >= at)) sound.play('yo_bolt');
    }
    if (entered('jump') && from(...NEUTRAL_STATES)) sound.play('jump');
    if (from('jump', 'airAttack') && NEUTRAL_STATES.includes(f.st) && f.y === 0) sound.play('land');
    if (entered('dash')) sound.play(f.dashDir > 0 ? 'dash_f' : 'dash_b');
    if (entered('crouch') && from('idle', 'walk', 'guard')) sound.play('crouch');
    if (entered('guard') && from('idle', 'walk', 'crouch')) sound.play('guard_up');

    if (f.sf !== p.sf) { // 발소리: 동작 프레임에 맞춤 (히트스톱 동안은 sf 가 멈춤)
      const crouching = f.st === 'crouch' && f.vx !== 0;
      if (f.st === 'walk' || crouching) {
        const period = crouching ? CUE_STEP.crouch : CHARACTERS[f.charId].sprite.set === 'kwon' ? CUE_STEP.kwon : CUE_STEP.walk;
        if (f.sf % period === CUE_STEP.first) {
          sound.play(crouching ? 'crouch_walk' : CHARACTERS[f.charId].sprite.set === 'kwon' ? 'kwon_step' : Math.floor(f.sf / period) % 2 ? 'walk_r' : 'walk_l');
        }
      }
    }

    if (f.index === me && p.dashCd === 1 && f.dashCd === 0) sound.play('dash_reset');
    const max = TUNING.ultGauge.max;
    if (p.gauge < max && f.gauge >= max && !hasNoUlt(f)) sound.play('meter_full');
  }

  function observe(state, me) {
    const X = state.execution;
    const seconds = Math.ceil(state.timer / 60);
    if (prev) {
      if (state.mode === 'match' && state.phase === 'fight' && seconds !== prev.seconds && seconds >= 1 && seconds <= 10) {
        sound.play(seconds <= 3 ? 'timer_tick_3' : 'timer_tick_10');
      }
      for (const f of state.fighters) onFighter(state, f, prev.fighters[f.index], me);
      for (const w of state.waves) { // 파도가 화면에 들어올 때
        const { speed } = CHARACTERS[state.fighters[w.owner].charId].ult.wave;
        const edge = w.dir > 0 ? 0 : TUNING.stage.width, past = (w.x - edge) * w.dir;
        if (past >= 0 && past < speed && state.frame - waveAt > 30) { waveAt = state.frame; sound.play('soo_wave'); }
      }
      if (X) { // 처형 연출의 화면 전환 순간들
        const E = CHARACTERS[state.fighters[X.who].charId].ult.execute, T = executionTimes(E);
        const crossed = (at) => prev.execT < at && X.t >= at;
        if (crossed(E.motion) || crossed(T.lit)) sound.play('gyu_white');
        if (crossed(T.impact + (E.redHold || 0))) sound.play('gyu_fade');
      }
    }
    sound.loop('jin_aura', !X && state.fighters.some((f) => f.charId === 'JIN' && f.ultTimer > 0));
    prev = {
      seconds, execT: X ? X.t : 0,
      fighters: state.fighters.map(({ st, sf, move, moveStart, dashCd, gauge }) => ({ st, sf, move, moveStart, dashCd, gauge })),
    };
  }

  return {
    // 시뮬레이션 한 프레임 뒤마다. me: 내 자리 (0 | 1)
    step(state, events, me = 0) {
      onEvents(state, events);
      observe(state, me);
    },
    // VS 화면: 시각이 from → to 프레임으로 흐름
    versus(from, to) {
      for (const [at, name] of CUE_VS) if (from <= at && to > at) sound.play(name);
    },
    // 대전을 새로 시작하거나 나갈 때
    reset() {
      prev = null; waveAt = -1000;
      sound.cancel();
      sound.loop('jin_aura', false);
    },
  };
}
