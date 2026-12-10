'use strict';
// 렌더링 전용. state 를 읽기만 하고 절대 바꾸지 않는다.
// 이펙트(파티클/떠오르는 글자)는 렌더러 쪽 상태라 결정론과 무관.

const COLORS = {
  wave: '#4fd3ff', // SOO 파도
  bg1: '#141824', bg2: '#232a3d', floor: '#2d3550', floorLine: '#5a6688',
  text: '#e8ecf4', dim: '#8b93a8',
  hp: '#3ccf6e', hpLow: '#e5484d', hpLag: '#f5f5f5', hpBack: '#1a1e2a',
  gauge: '#ffb020', ult: '#ff5a3c', skill: '#5ab0ff',
  hurt: '#3d8bfd', hit: '#ff3b3b', grab: '#ffd60a',
  guard: '#5ee7ff', crush: '#ff3df0',
};

// 라운드·경기 결과 문구. 보는 사람(me: 0 = 1P, 1 = 2P) 기준으로 이겼는지 졌는지 말한다. 결과 화면이 아니면 null
const RESULT_STYLE = {
  win: { color: '#ffd60a', deep: '#c0392b' },
  lose: { color: '#ff4040', deep: '#6e0f0f' },
  draw: { color: '#ffffff', deep: '#4a5578' },
};
function resultBanner(state, me) {
  if (state.phase === 'roundEnd' && state.roundResult) {
    const { winner, reason } = state.roundResult;
    const kind = winner < 0 ? 'draw' : winner === me ? 'win' : 'lose';
    const text = { win: 'ROUND WIN', lose: 'ROUND LOSE', draw: 'DRAW' }[kind];
    return { text, sub: reason === 'ko' ? 'K.O.' : 'TIME', ...RESULT_STYLE[kind] };
  }
  if (state.phase === 'matchEnd') {
    const won = state.matchWinner === me;
    return { text: won ? 'YOU WIN' : 'YOU LOSE', sub: null, ...RESULT_STYLE[won ? 'win' : 'lose'] };
  }
  return null;
}

function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const W = TUNING.stage.width, H = TUNING.stage.height, GY = TUNING.stage.groundY;
  const fx = {
    particles: [], texts: [], sparks: [], shake: 0, kickX: 0, lagHp: [TUNING.maxHp, TUNING.maxHp],
    flash: { a: 0, color: '#fff' }, zoom: { amt: 0, x: 0, y: 0 }, slow: 0,
    comboSeen: [0, 0], comboPop: [0, 0],
  };

  // ---------- 글꼴 (픽셀: Galmuri) ----------
  // Galmuri11 은 12px, Galmuri14 는 15px 의 배수일 때 가장 또렷하다
  const FONT_FACE = { body: 'Galmuri11', bold: 'Galmuri11Bold', big: 'Galmuri14' };
  const font = (px, kind = 'bold') => px + 'px "' + FONT_FACE[kind] + '", system-ui, sans-serif';
  if (document.fonts) for (const k of Object.values(FONT_FACE)) document.fonts.load('12px "' + k + '"').catch(() => {});
  // 외곽선: strokeText 대신 8방향으로 o 만큼 밀어 찍어 각진 픽셀 테두리를 만든다
  function pixelText(text, x, y, color, o = 2, outline = 'rgba(0,0,0,0.85)') {
    if (o > 0) { // o = 0 은 외곽선 없음 (아래 반복문은 o 만큼씩 나아가므로 0 이면 끝나지 않는다)
      ctx.fillStyle = outline;
      for (let dx = -o; dx <= o; dx += o) for (let dy = -o; dy <= o; dy += o) if (dx || dy) ctx.fillText(text, x + dx, y + dy);
      ctx.fillText(text, x, y + o * 2); // 아래로 한 칸 더: 두께감 있는 그림자
    }
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }
  // 아주 두꺼운 글자: 가로로 여러 번 겹쳐 찍어 획을 굵게(가짜 볼드) + 두꺼운 테두리 + 아래쪽 진한 그림자
  function heavyText(text, x, y, color, deep, weight = 3, o = 5) {
    ctx.fillStyle = 'rgba(0,0,0,0.9)';
    for (let dx = -o; dx <= weight + o; dx += Math.max(1, o / 2)) for (let dy = -o; dy <= o + o; dy += Math.max(1, o / 2)) ctx.fillText(text, x + dx, y + dy);
    ctx.fillStyle = deep; // 아래쪽 입체감
    for (let dx = 0; dx <= weight; dx++) ctx.fillText(text, x + dx, y + weight);
    ctx.fillStyle = color;
    for (let dx = 0; dx <= weight; dx++) ctx.fillText(text, x + dx, y);
  }

  // 오락실식 픽셀 테두리: 검은 외곽 → 밝은 금속 테 → 안쪽 그림자, 모서리는 한 칸씩 깎음 (p = 한 칸 크기)
  function pixelFrame(x, y, w, h, p) {
    const box = (d, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(x - d + p, y - d, w + 2 * d - 2 * p, h + 2 * d);
      ctx.fillRect(x - d, y - d + p, w + 2 * d, h + 2 * d - 2 * p);
    };
    box(p * 3, '#000000');
    box(p * 2, '#f4e7c3');
    ctx.fillStyle = '#b89a5c'; // 테의 아래·오른쪽 어두운 면
    ctx.fillRect(x - p, y + h + p, w + 2 * p, p);
    ctx.fillRect(x + w + p, y - p, p, h + 2 * p);
    box(p, '#2a1d12');
    ctx.fillStyle = COLORS.hpBack; ctx.fillRect(x, y, w, h);
  }

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const scale = Math.min(window.innerWidth / W, window.innerHeight / H);
    canvas.style.width = Math.floor(W * scale) + 'px';
    canvas.style.height = Math.floor(H * scale) + 'px';
    canvas.width = Math.floor(W * scale * dpr);
    canvas.height = Math.floor(H * scale * dpr);
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  const sy = (y) => GY - y;

  // ---------- 스프라이트 ----------
  // 공격 애니: 발생/지속/회복 구간마다 쓸 프레임. 게임 프레임 데이터와 동기화된다.
  const ATTACK_FRAMES = {
    punch1: { anim: 'punch1', startup: [0, 1], active: [2], recovery: [3, 4] },
    punch2: { anim: 'punch2', startup: [0, 1], active: [2], recovery: [3, 4] },
    punch3: { anim: 'punch3', startup: [0, 1], active: [2], recovery: [3, 4] },
    kick:   { anim: 'kick',   startup: [0, 1, 2], active: [3], recovery: [4, 5] },
    grab:   { anim: 'grab',   startup: [0, 1], active: [2], recovery: [3, 4, 5] },
    jumpKick: { anim: 'jumpKick', startup: [5, 6], active: [7, 8], recovery: [9, 10] }, // 14프레임 GIF: 5 접기 → 7·8 뻗음 → 9 접기
    ultJumpKick: { anim: 'ultJumpKick', startup: [6, 7], active: [8, 9], recovery: [10, 11] }, // 궁 외형 15프레임: 한 프레임씩 뒤로 밀림
    crouchPunch: { anim: 'crouchPunch', startup: [0, 1], active: [2], recovery: [3, 4] },
  };
  // 궁 외형 공격: 기본 기술 이름 → 궁 전용 프레임 맵 (그 애니가 있는 캐릭터만)
  // ultCombo 11컷: 0 자세 → 2 잽 → 5 두 번째 펀치 → 8 하이킥 → 10 자세
  const ULT_ATTACK_FRAMES = {
    // ultCombo v2 (13컷, 2026-11-28): 0 대기 1~2 준비 3 1타 4 회수 | 5~6 몸 비틀기 7 2타 8 회수 | 9 무릎 10 3타 발차기 11~12 회수
    punch1: { anim: 'ultCombo', startup: [0, 1, 2], active: [3], recovery: [4] },
    punch2: { anim: 'ultCombo', startup: [5, 6], active: [7], recovery: [8] },
    punch3: { anim: 'ultCombo', startup: [8, 9], active: [10], recovery: [11, 12] },
    grab:   { anim: 'ultGrab', startup: [0, 1], active: [2], recovery: [1, 0] }, // 3컷뿐이라 헛잡기는 뻗기를 거꾸로
  };
  const TINTS = {
    ult: 'rgba(255,50,30,0.33)',
    flash: 'rgba(255,255,255,0.8)',
    block: 'rgba(110,225,255,0.45)',
    ghost: 'rgba(120,200,255,0.55)',
    ultFlash: 'rgba(255,210,150,0.6)',
  };

  const sprites = {};
  if (typeof SPRITE_DATA !== 'undefined') {
    for (const [set, anims] of Object.entries(SPRITE_DATA)) {
      sprites[set] = {};
      for (const [name, meta] of Object.entries(anims)) {
        const url = meta.src + (window.ASSET_VERSION ? '?v=' + window.ASSET_VERSION : '');
        sprites[set][name] = { meta, img: new Image(), url, tints: {} };
      }
    }
  }
  // 그림은 처음부터 다 받지 않는다: 메뉴는 대기(idle) 컷만, 나머지는 대전에 들어갈 때 preload 가 받는다.
  // 받기 시작했으면 끝났는지(실패 포함) 알려 주는 함수를 돌려준다. 실패한 것은 다시 받는다
  function wantSprite(s) {
    if (!s.img.getAttribute('src')) s.img.src = s.url;
    else if (s.img.complete && !s.img.naturalWidth) { s.img.src = ''; s.img.src = s.url; }
    return () => s.img.complete;
  }
  for (const anims of Object.values(sprites)) if (anims.idle) wantSprite(anims.idle);

  function spriteImage(s, tint) {
    if (!s.img.complete || !s.img.naturalWidth) return null;
    if (!tint) return s.img;
    if (!s.tints[tint]) {
      const c = document.createElement('canvas');
      c.width = s.img.naturalWidth; c.height = s.img.naturalHeight;
      const x = c.getContext('2d');
      x.drawImage(s.img, 0, 0);
      x.globalCompositeOperation = 'source-atop';
      x.fillStyle = TINTS[tint];
      x.fillRect(0, 0, c.width, c.height);
      s.tints[tint] = c;
    }
    return s.tints[tint];
  }

  function pick(list, t) { return list[Math.min(list.length - 1, Math.max(0, Math.floor(t * list.length)))]; }

  function attackFrame(f, m, map) {
    const end = m.startup + m.active;
    const rec = f.blocked && m.recoveryOnBlock ? m.recoveryOnBlock : m.recovery;
    if (f.sf < m.startup) return pick(map.startup, f.sf / m.startup);
    if (f.sf < end) return pick(map.active, (f.sf - m.startup) / m.active);
    return pick(map.recovery, (f.sf - end) / rec);
  }

  // 기술 → 프레임 맵. 우선순위: characters.js 의 sprite.attackFrames → 모션 팩의 접촉 컷(meta.contact)으로 자동 → JIN 기준 ATTACK_FRAMES
  // 자동: 접촉 컷 앞은 준비, 접촉 컷이 판정, 뒤는 회복 (모션 팩 캐릭터는 따로 적을 필요 없음)
  const autoMaps = {};
  function attackMap(f, move) {
    const cs = CHARACTERS[f.charId].sprite;
    if (cs && cs.attackFrames && cs.attackFrames[move]) return cs.attackFrames[move];
    const s = cs && sprites[cs.set] && sprites[cs.set][move];
    if (s && s.meta.contact != null) {
      const key = cs.set + '/' + move;
      if (!autoMaps[key]) {
        const c = s.meta.contact, idx = [...Array(s.meta.frames).keys()];
        autoMaps[key] = { anim: move, startup: c ? idx.slice(0, c) : [0], active: [c], recovery: idx.slice(c + 1).length ? idx.slice(c + 1) : [c] };
      }
      return autoMaps[key];
    }
    return ATTACK_FRAMES[move];
  }

  // 이 캐릭터의 스프라이트 세트에 anim 이 있는가 (궁 외형처럼 일부 캐릭터만 가진 애니용)
  function hasAnim(f, anim) {
    const cs = CHARACTERS[f.charId].sprite;
    return !!(cs && sprites[cs.set] && sprites[cs.set][anim]);
  }

  // GIF 프레임 길이 비율대로 [0, total) 게임 프레임에 나눠 배치
  function byDelays(delays, t, total) {
    const sum = delays.reduce((a, b) => a + b, 0);
    let at = (Math.max(0, t) / total) * sum;
    for (let i = 0; i < delays.length; i++) { if (at < delays[i]) return i; at -= delays[i]; }
    return delays.length - 1;
  }

  // 변신 t 프레임째에 보일 컷 (TRANSFORM_CUTS 를 각 컷의 원래 길이 비율대로 ultStartFrames 에 나눠 배치)
  function transformCut(delays, t) {
    return TRANSFORM_CUTS[byDelays(TRANSFORM_CUTS.map((c) => delays[c]), t, TUNING.ultStartFrames)];
  }

  // 궁이 풀릴 때: 변신 모션 앞 5컷(4 코트 완성 → 0 기본)을 거꾸로. 그림만 바뀌고 조작은 막지 않는다 —
  // 서 있는 동안만 보이고, 움직이거나 공격하면 바로 기본 모습으로 넘어간다.
  const UNTRANSFORM_CUTS = [4, 3, 2, 1, 0];
  // 궁 변신에 쓰는 컷 (GIF 순서). 5번(팔을 옆으로 뻗는 포즈)은 0.8초로 줄이면 튀어 보여서 뺀다 (2026-11-28)
  const TRANSFORM_CUTS = [0, 1, 2, 3, 4, 6, 7];
  const UNTRANSFORM_FRAMES = 18; // 0.3초 (0.5초 → 0.3초, 2026-11-28)
  const untransform = [null, null]; // { start } — start < 0 이면 다음 그리기에서 시작 프레임을 잡는다

  function untransformSel(state, f) {
    const u = untransform[f.index];
    if (!u || f.ultTimer > 0 || !hasAnim(f, 'ultTransform')) return null;
    if (u.start < 0) u.start = state.frame;
    const t = state.frame - u.start;
    if (t >= UNTRANSFORM_FRAMES) { untransform[f.index] = null; return null; }
    const cs = CHARACTERS[f.charId].sprite;
    const delays = sprites[cs.set].ultTransform.meta.delays;
    const i = byDelays(UNTRANSFORM_CUTS.map((c) => delays[c]), t, UNTRANSFORM_FRAMES);
    return { anim: 'ultTransform', idx: UNTRANSFORM_CUTS[i] };
  }

  // 반복 애니(대기·걷기)의 컷 번호. 컷 수는 시트마다 다르다 (GYU 대기 4컷, JIN 6컷 — 6으로 고정하면 없는 컷을 그려 깜빡임).
  // 컷 길이가 모두 같으면 예전처럼 step 프레임마다 한 컷, 다르면 GIF 컷 길이 비율대로 (GYU 대기 200·160ms)
  function loopIdx(f, anim, frame, step) {
    const cs = CHARACTERS[f.charId].sprite, s = cs && sprites[cs.set] && sprites[cs.set][anim];
    if (!s) return Math.floor(frame / step) % 4;
    const d = s.meta.delays, n = s.meta.frames;
    if (d.every((v) => v === d[0])) return Math.floor(frame / step) % n;
    const total = d.reduce((a, b) => a + b, 0);
    return byDelays(d, ((frame * 1000) / 60) % total, total);
  }

  // 허수아비 (CHARACTERS.DUMMY): 대기 · 상단/하단 피격 · 넘어짐 · 깜빡이며 기상만 있다.
  // 팩의 재생 시간 비율을 지키되 길이는 게임의 경직·다운 시간에 맞춘다 (판정 시간은 바꾸지 않음)
  const DUMMY_FALL = 16, DUMMY_GETUP = 34; // 프레임: 맞아서 날아가는 동안 쓰러지기, 다운 끝의 기상
  function dummySprite(state, f) {
    const set = sprites[CHARACTERS[f.charId].sprite.set];
    const cut = (anim, t, total) => ({ anim, idx: byDelays(set[anim].meta.delays, Math.max(0, Math.min(t, total - 1)), total) });
    const lying = () => ({ anim: 'fall', idx: set.fall.meta.frames - 1 });
    switch (f.st) {
      case 'hitstun': return cut(f.hitLow || f.crouchHit ? 'hitLow' : 'hitHigh', f.sf, f.sf + f.stun);
      case 'knockdown': return cut('fall', f.sf, DUMMY_FALL);
      case 'down': {
        const start = TUNING.downTime - DUMMY_GETUP;
        if ((state.mode === 'match' && f.hp <= 0) || f.sf < start) return lying();
        return cut('getup', f.sf - start, DUMMY_GETUP);
      }
      case 'thrown': { // 던져지는 동안 넘어지며 착지할 자리(던진 사람 뒤)로 넘어간다 — 다운으로 바뀔 때 순간이동처럼 보이지 않게
        const opp = state.fighters[1 - f.index];
        if (opp.st !== 'throw') return lying();
        const T = TUNING.throw, S = TUNING.stage, half = TUNING.body.width / 2;
        const p = Math.min(1, opp.sf / T.duration), q = Math.max(0, (p - 0.25) / 0.75);
        const land = Math.max(S.left + half, Math.min(S.right - half, opp.x + opp.throwDir * T.landDistance));
        return Object.assign(cut('fall', opp.sf, T.duration),
          { host: Object.assign({}, f, { x: f.x + (land - f.x) * q, y: Math.sin(Math.PI * q) * 70, facing: -opp.throwDir }) });
      }
      default: return { anim: 'idle', idx: 0, rot: Math.sin(state.frame * 0.045) * 0.025 }; // 말뚝 끝을 축으로 살짝 흔들림
    }
  }

  // 현재 상태 → { anim, idx, rot, overlay } (null 이면 그리지 않음)
  function spriteFor(state, f) {
    const opp = state.fighters[1 - f.index];
    const ult = f.ultTimer > 0;
    if (untransform[f.index] && f.st !== 'idle') untransform[f.index] = null; // 풀리는 도중 다른 행동을 하면 풀림 모션은 버린다 (나중에 다시 나오지 않게)
    if (CHARACTERS[f.charId].sprite.dummy) return dummySprite(state, f);
    switch (f.st) {
      case 'ultStart':
        if (hasAnim(f, 'ultCall')) { // 스킬형 궁 시작 모션 (SOO 파도 부르기): 컷 길이 비율대로 궁 시작 시간에 맞춤
          const cs = CHARACTERS[f.charId];
          // wallClamp: 구르기 궁 (GYU) — 공 모양 그림이 몸 판정보다 넓어서, 벽 앞에서는 그림을 벽 안쪽으로 밀어 벽에 막혀 구르게
          return { anim: 'ultCall', idx: byDelays(sprites[cs.sprite.set].ultCall.meta.delays, f.sf, cs.ult.startFrames || TUNING.ultStartFrames), wallClamp: !!cs.ult.roll };
        }
        if (hasAnim(f, 'ultTransform')) { // 변신 모션을 궁 시작 시간에 맞춰 재생
          const cs = CHARACTERS[f.charId].sprite;
          return { anim: 'ultTransform', idx: transformCut(sprites[cs.set].ultTransform.meta.delays, f.sf) };
        }
        return { anim: 'idle', idx: loopIdx(f, 'idle', state.frame, 7) };
      case 'restring': { // LEE 줄 갈기: 컷 길이 비율대로 (5번째 컷에 들어갈 때 줄이 돌아옴 = ult.restoreAt)
        const cs = CHARACTERS[f.charId];
        const s = sprites[cs.sprite.set] && sprites[cs.sprite.set].restring;
        return s ? { anim: 'restring', idx: byDelays(s.meta.delays, f.sf, cs.ult.frames) } : { anim: 'idle', idx: 0 };
      }
      case 'execute': { // GYU 처형 모션: 컷 길이 비율대로 motion 프레임 동안, 끝나면 마지막 컷 유지
        const E = CHARACTERS[f.charId].ult.execute, cs = CHARACTERS[f.charId].sprite;
        const s = sprites[cs.set] && sprites[cs.set].execute;
        if (!s) return { anim: 'idle', idx: 0 };
        return { anim: 'execute', idx: byDelays(s.meta.delays, Math.min(f.sf, E.motion - 1), E.motion) };
      }
      case 'dagger': { // YOO 궁: 모으는 동안 웅크렸다 변신, 날아갈 때는 단검
        const D = CHARACTERS[f.charId].ult.dagger;
        return f.sf < D.windup ? { anim: 'daggerStart', idx: f.sf < D.windup / 2 ? 0 : 1 } : { anim: 'daggerFly', idx: 0 };
      }
      case 'daggerEnd': { // 단검에서 사람으로: 컷 길이 비율대로 빈틈 시간에 맞춤
        const cs = CHARACTERS[f.charId], s = sprites[cs.sprite.set] && sprites[cs.sprite.set].daggerEnd;
        return s ? { anim: 'daggerEnd', idx: byDelays(s.meta.delays, f.sf, cs.ult.dagger.recovery) } : { anim: 'idle', idx: 0 };
      }
      case 'idle':
        return untransformSel(state, f) || { anim: 'idle', idx: loopIdx(f, 'idle', state.frame, 7) };
      case 'walk': {
        const anim = Math.sign(f.vx) === f.facing ? 'walkForward' : 'walkBack';
        return { anim, idx: loopIdx(f, anim, state.frame, 8) };
      }
      case 'crouch':
        // 앉는 동작(0~3)이 끝난 뒤 움직이면 앉아서 걷기
        if (f.vx && f.sf >= 6) {
          let anim = Math.sign(f.vx) === f.facing ? 'crouchWalkForward' : 'crouchWalkBack';
          if (ult && hasAnim(f, 'ult' + anim[0].toUpperCase() + anim.slice(1))) anim = 'ult' + anim[0].toUpperCase() + anim.slice(1);
          return { anim, idx: loopIdx(f, anim, state.frame, 8) };
        }
        return { anim: 'crouch', idx: Math.min(3, Math.floor(f.sf / 2)) };
      case 'guard': // 판정은 누른 프레임부터 막으므로, 그림도 바로 올린다 (팔 올리는 중 → 다음 프레임 완전 가드)
        return { anim: 'guard', idx: f.sf < 1 ? 2 : 3 };
      case 'dash': { // 박차고(2) → 쭉 뻗음(3) → 빈틈 동안 복귀(4)
        const cfg = f.dashDir > 0 ? TUNING.dash.forward : TUNING.dash.back;
        const anim = f.dashDir > 0 ? 'dashForward' : 'dashBack';
        if (f.sf >= cfg.frames) return { anim, idx: 4 };
        return { anim, idx: f.sf < cfg.frames * 0.3 ? 2 : 3 };
      }
      case 'blockstun': // 막는 순간 뒤로 살짝 밀렸다 돌아옴
        return { anim: 'guard', idx: 3, dx: -6 * Math.max(0, 1 - f.sf / 6) };
      case 'hitstun': {
        // 크게 젖힘(1) → 회복(2,3). 경직 길이에 맞춰 늘린다
        const p = f.sf / Math.max(1, f.sf + f.stun);
        return { anim: f.crouchHit ? 'crouchHit' : f.hitLow ? 'hitLow' : 'hit', idx: 1 + Math.min(2, Math.floor(p * 3)) };
      }
      case 'airAttack': {
        const map = ult && hasAnim(f, 'ultJumpKick') ? ATTACK_FRAMES.ultJumpKick : attackMap(f, 'jumpKick');
        return { anim: map.anim, idx: attackFrame(f, getMove(f, f.move), map) };
      }
      case 'jump': { // 공중 프레임: 기본 2~8, 궁 외형 2~9 (웅크린 프레임이 하나 더 있음)
        const v = Math.max(-1, Math.min(1, f.vy / TUNING.jumpVelocity));
        if (ult && hasAnim(f, 'ultJump')) return { anim: 'ultJump', idx: 2 + Math.round(((1 - v) / 2) * 7) };
        return { anim: 'jump', idx: 2 + Math.round(((1 - v) / 2) * 6) };
      }
      case 'glitch': // 해킹(M.E.K.K.A. 궁): 팩의 상태 복원 컷을 해킹 시간에 맞춰 한 번
        if (!hasAnim(f, 'ult')) break;
        { const c = CHARACTERS[f.charId];
          return { anim: 'ult', idx: byDelays(sprites[c.sprite.set].ult.meta.delays, f.sf, c.ult.glitchFrames) }; }
      case 'knockdown':
        return f.y > 0 || f.vy > 0 ? { anim: 'knockdown', idx: Math.min(7, Math.floor(f.sf / 3)) } : { anim: 'knockdown', idx: 8 };
      case 'down': {
        const start = TUNING.downTime - 20;
        if (state.mode === 'match' && f.hp <= 0) return { anim: 'wakeup', idx: 0 };
        return { anim: 'wakeup', idx: f.sf < start ? 0 : 1 + Math.min(4, Math.floor(((f.sf - start) / 20) * 5)) };
      }
      case 'throw':
        return { anim: 'throw', idx: Math.min(7, Math.floor((f.sf / TUNING.throw.duration) * 8)) };
      case 'thrown':
        // 던지는 쪽 모션과 같은 캔버스라, 던지는 사람 위치·방향·크기에 맞춰 같은 프레임을 그린다
        if (opp.st === 'throw') return { anim: 'thrown', idx: Math.min(7, Math.floor((opp.sf / TUNING.throw.duration) * 8)), host: opp };
        return { anim: 'knockdown', idx: 1 };
      case 'attack': {
        const um = ult && ULT_ATTACK_FRAMES[f.move];
        const map = um && hasAnim(f, um.anim) ? um : attackMap(f, f.move);
        if (!map) return { anim: 'idle', idx: 0, overlay: true };
        return { anim: map.anim, idx: attackFrame(f, getMove(f, f.move), map), overlay: f.move === 'skill' };
      }
    }
    return { anim: 'idle', idx: 0 };
  }

  // 한 프레임 그리기. host = 위치·방향 기준 {x, y, facing}, height = 서 있을 때 화면 키
  function blit(img, m, sel, host, height, alpha, filter) {
    const k = height / m.standHeight;
    let ax = m.fx ? m.fx[sel.idx] : m.ax, ay = m.ay;
    if (m.anchor === 'feet') { const b = m.boxes[sel.idx]; if (!m.fx) ax = b[0] + b[2] / 2; ay = b[1] + b[3]; }
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(host.x, sy(host.y));
    if (host.facing < 0) ctx.scale(-1, 1);
    if (sel.dx) ctx.translate(sel.dx, 0);
    if (sel.rot) ctx.rotate(sel.rot);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (filter) ctx.filter = filter; // 임시 외형 색 바꾸기 (OMEN = KWON 그림). restore 로 되돌아감
    ctx.drawImage(img, sel.idx * m.fw, 0, m.fw, m.fh, -ax * k, -ay * k, m.fw * k, m.fh * k);
    ctx.restore();
  }

  // 이 컷 그림(bbox)이 무대 벽(stage.left/right) 밖으로 나가는 만큼 안쪽으로 미는 거리 (blit 의 sel.dx = 바라보는 방향 기준).
  // 첫 컷(서 있는 자세 = 평소 대기 그림)만큼 넘어가는 건 그대로 둔다 — 궁 시작할 때 몸이 튀지 않게, 그보다 넓은 구르기 컷만 민다
  function wallPush(m, idx, f, height) {
    const k = height / m.standHeight, S = TUNING.stage;
    const over = (i) => { // [왼쪽 벽 밖으로 나간 양, 오른쪽 벽 밖으로 나간 양] (화면 px)
      const b = m.boxes[i], ax = m.fx ? m.fx[i] : m.ax;
      const a = f.x + f.facing * (b[0] - ax) * k, c = f.x + f.facing * (b[0] + b[2] - ax) * k;
      return [Math.max(0, S.left - Math.min(a, c)), Math.max(0, Math.max(a, c) - S.right)];
    };
    const o = over(idx), o0 = over(0);
    const shift = Math.max(0, o[0] - o0[0]) - Math.max(0, o[1] - o0[1]); // 화면 좌표 x 이동 (왼쪽 벽이면 +)
    return shift * f.facing;
  }

  // 대시 잔상 기록: 대시로 움직이는 동안 2 스텝마다 자세를 남기고, 멈추면 한 스텝에 하나씩 지운다
  const GHOST_ALPHA = [0.12, 0.22, 0.35];
  const trails = [[], []];
  let trailFrame = -1;
  function recordTrails(state) {
    if (state.frame === trailFrame) return;
    trailFrame = state.frame;
    for (const f of state.fighters) {
      const t = trails[f.index];
      const cfg = f.dashDir > 0 ? TUNING.dash.forward : TUNING.dash.back;
      const moving = f.st === 'dash' && f.sf < cfg.frames;
      if (moving) {
        if (state.frame % 2 === 0) {
          const sel = spriteFor(state, f);
          if (sel) t.push({ x: f.x, y: f.y, facing: f.facing, sel });
          if (t.length > GHOST_ALPHA.length) t.shift();
        }
      } else if (t.length) t.shift();
    }
  }

  // 궁 중에는 궁 전용 외형이 있는 애니를 그것으로 바꾼다 (ultIdle 등)
  // 컷 구성이 기본 애니와 같은 것만 (같은 idx 를 그대로 씀): kick 6컷, guard 6컷, crouch 0~3컷, 앉아서 펀치·피격 5컷
  const ULT_ANIMS = {
    idle: 'ultIdle', walkForward: 'ultWalkForward', walkBack: 'ultWalkBack', kick: 'ultKick', guard: 'ultGuard', crouch: 'ultCrouch',
    crouchPunch: 'ultCrouchPunch', hit: 'ultHit', hitLow: 'ultHitLow', crouchHit: 'ultCrouchHit',
    // 던지기: 던지는 사람은 자기 궁 여부로 ultThrow, 던져지는 사람도 자기 궁 여부로 ultThrown (둘 다 같은 8컷·같은 캔버스 구도)
    throw: 'ultThrow', thrown: 'ultThrown',
    dashForward: 'ultDashForward', dashBack: 'ultDashBack', knockdown: 'ultKnockdown', wakeup: 'ultWakeup',
  };

  // 스킬형 궁의 파도 (sim.js state.waves). 코드로 직접 그린다 (ult.wave.sprite 를 주면 그 스프라이트로).
  // 반 해상도 캔버스에 그린 뒤 키워서 붙여 도트 느낌을 맞춘다.
  // 모양: 말리지 않고 밀려오는 언덕 모양 해일. 앞(진행 방향) = +x, 위 = -y, 바닥 = 0. 꼭대기 높이 110 기준 → drawHeight 로 배율.
  // 꼭대기(x=0)가 판정 박스 가운데. 앞쪽이 조금 더 가파르다.
  const WAVE_PX = 2;                                   // 도트 한 칸 = 논리 2px
  const WAVE_BOX = { back: 330, front: 230, top: 160 }; // 모양 좌표 범위 (물보라 포함)
  const waveCanvas = document.createElement('canvas');
  const waveCtx = waveCanvas.getContext('2d');

  // 언덕 높이 (위가 +). 앞·뒤 기울기가 다른 종 모양 + 꼭대기 출렁임
  function waveHeight(x, t) {
    const sig = x >= 0 ? 88 : 125;
    return (110 + Math.sin(t * 0.2) * 3) * Math.exp(-((x / sig) ** 2)) + Math.sin(x * 0.08 - t * 0.35) * 1.5 * Math.exp(-((x / 150) ** 2));
  }

  function mound(c, t, scale, x0, x1) {
    c.beginPath();
    c.moveTo(x0, 0);
    for (let x = x0; x <= x1; x += 4) c.lineTo(x, -waveHeight(x, t) * scale);
    c.lineTo(x1, 0);
    c.closePath();
  }

  function drawWaveShape(c, t) {
    const B = WAVE_BOX;
    // 뒤로 남는 얕은 물
    c.fillStyle = 'rgba(42,157,224,0.4)';
    c.beginPath(); c.moveTo(-B.back, 0); c.quadraticCurveTo(-260, -10, -170, -14); c.lineTo(-150, 0); c.closePath(); c.fill();
    // 몸통: 단색 + 아래쪽만 살짝 어둡게 (그라데이션·빛반사는 최소로)
    c.fillStyle = '#2a9de0'; mound(c, t, 1, -300, 200); c.fill();
    c.fillStyle = 'rgba(10,60,140,0.3)'; mound(c, t + 7, 0.45, -260, 170); c.fill();
    // 앞 발치 거품
    for (let i = 0; i < 8; i++) {
      const x = 120 + i * 12 + Math.sin(t * 0.4 + i) * 3, r = 5 + 3 * Math.sin(t * 0.35 + i * 2.1);
      c.fillStyle = i % 2 ? '#ffffff' : '#c9f6ff'; c.beginPath(); c.arc(x, -4, Math.max(2, r), 0, Math.PI * 2); c.fill();
    }
    // 물보라: 꼭대기 앞쪽에서 앞·위로 튀었다가 떨어짐
    for (let i = 0; i < 14; i++) {
      const ph = (t * 0.035 + i * 0.071) % 1;
      const x = -10 + (i % 5) * 12 + ph * 80, y = -112 - ph * 38 + ph * ph * 60;
      c.globalAlpha = 1 - ph;
      c.fillStyle = i % 3 ? '#ffffff' : '#9ae9ff';
      c.fillRect(x - 2, y - 2, 4, 4);
    }
    c.globalAlpha = 1;
  }

  // 기술형 궁 YO 전격: 준비 중엔 손에 전기가 모이고, 판정 중엔 사거리 끝까지 지그재그 번개
  function boltNoise(a, b) { const h = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return h - Math.floor(h); }
  function drawBolts(state) {
    for (const f of state.fighters) {
      if (f.st !== 'attack' || f.move !== 'ult') continue;
      const c = CHARACTERS[f.charId], m = getMove(f, 'ult');
      const col = c.ult.fxColor || COLORS.ult;
      const y = sy(f.y + (m.hitY[0] + m.hitY[1]) / 2), hx = f.x + f.facing * 34;
      const end = m.startup + m.active;
      ctx.save();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (f.sf < m.startup) { // 모으기
        const p = f.sf / m.startup;
        ctx.globalAlpha = 0.5 + 0.5 * p;
        ctx.fillStyle = col; ctx.beginPath(); ctx.arc(hx, y, 6 + 10 * p, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(hx, y, 3 + 5 * p, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = col; ctx.lineWidth = 2;
        for (let i = 0; i < 4; i++) { // 튀는 작은 불꽃
          const a = boltNoise(state.frame, i) * Math.PI * 2, r = 14 + 12 * p;
          ctx.beginPath(); ctx.moveTo(hx, y); ctx.lineTo(hx + Math.cos(a) * r, y + Math.sin(a) * r); ctx.stroke();
        }
      } else if (f.sf < end + 4) { // 번개 (회복 첫 4프레임은 흐려지며 사라짐)
        ctx.globalAlpha = f.sf < end ? 1 : 1 - (f.sf - end) / 4;
        const tip = f.x + f.facing * m.reach, n = 12, pts = [];
        for (let i = 0; i <= n; i++) {
          const jit = i === 0 || i === n ? 0 : (boltNoise(state.frame >> 1, i) - 0.5) * 26;
          pts.push([hx + ((tip - hx) * i) / n, y + jit]);
        }
        const stroke = (w, color) => {
          ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath();
          pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.stroke();
        };
        stroke(12, 'rgba(185,140,255,0.3)'); stroke(5, col); stroke(2, '#ffffff');
        ctx.strokeStyle = col; ctx.lineWidth = 2; // 갈래
        for (let i = 2; i < n; i += 3) {
          const [px, py] = pts[i], dy = (boltNoise(state.frame >> 1, i + 50) - 0.5) * 40;
          ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + f.facing * 16, py + dy); ctx.stroke();
        }
        ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(tip, y, 7, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
  }

  // ---------- GYU 처형 연출 (sim.js state.execution) ----------
  // 시간표(프레임, ult.execute — sim.js executionTimes 와 같은 경계):
  //   0 시네마 바 내려옴 · 모션 → fire 신호탄 → motion~dark 신호탄 빛이 솟으며 하얗게 → dark~lit 영상(흰 화면에서 나타나 끝에 다시 하얗게)
  //   → lit~impact 게임으로 돌아옴 (카메라 줌 없음, 2026-11-29) → impact 붉게 터짐·진동·바 걷힘(HUD 도 돌아옴) → end 까지 증발
  function execInfo(state) {
    const X = state.execution;
    if (!X) return null;
    const f = state.fighters[X.who], d = state.fighters[1 - X.who];
    const E = CHARACTERS[f.charId].ult.execute;
    const dark = E.motion + E.fadeOut, lit = dark + E.video, impact = lit + (E.drop || 0);
    return { t: X.t, E, f, d, who: X.who, dark, lit, impact, end: impact + E.blast };
  }
  const ease = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

  // 신호탄 빛(발사 ~ 영상 직전): 총구에서 하늘로 솟는 붉은 불덩이 + 꼬리 + 점점 커지는 빛무리
  function drawExecWorld(state) {
    const X = execInfo(state);
    if (!X) return;
    ctx.save();
    if (X.t >= X.E.fire && X.t < X.dark) {
      const k = X.t - X.E.fire, gx = X.f.x + X.f.facing * 42, h = 218 + k * k * 0.35 + k * 4, y = sy(h);
      const glow = 40 + k * 3;
      const r = ctx.createRadialGradient(gx, y, 0, gx, y, glow);
      r.addColorStop(0, 'rgba(255,240,220,0.95)'); r.addColorStop(0.25, 'rgba(255,90,60,0.6)'); r.addColorStop(1, 'rgba(255,40,20,0)');
      ctx.fillStyle = r; ctx.fillRect(gx - glow, y - glow, glow * 2, glow * 2);
      const tail = Math.min(260, 30 + k * 6), tg = ctx.createLinearGradient(gx, y, gx, y + tail);
      tg.addColorStop(0, 'rgba(255,200,160,0.9)'); tg.addColorStop(1, 'rgba(255,60,30,0)');
      ctx.fillStyle = tg; ctx.fillRect(gx - 3, y, 6, tail);
      ctx.fillStyle = '#ffffff'; ctx.fillRect(gx - 4, y - 4, 8, 8);
    }
    ctx.restore();
  }
  function hash01(a, b) { const h = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return h - Math.floor(h); }

  // 폭발 (ult.execute.explosion): 터지는 순간 상대 몸에서 도트 폭발이 터져 연기로 흩어진다 (컷 애니메이션, 인물 앞).
  // 그림은 대전에 들어갈 때 preload 가 받는다
  const blastImages = {};
  function blastImage(src) {
    const url = src + (window.ASSET_VERSION ? '?v=' + window.ASSET_VERSION : '');
    let img = blastImages[src];
    if (!img) { img = blastImages[src] = new Image(); img.src = url; }
    else if (img.complete && !img.naturalWidth) { img.src = ''; img.src = url; } // 실패했으면 다시
    return img;
  }
  function drawExecBlast(state) {
    const X = execInfo(state);
    const B = X && X.E.explosion;
    if (!B || X.t < X.impact) return;
    const since = X.t - X.impact;
    let ms = since * (1000 / 60), idx = 0;
    while (idx < B.ms.length && ms >= B.ms[idx]) ms -= B.ms[idx++];
    const img = blastImage(B.src);
    if (idx < B.ms.length && img.complete && img.naturalWidth) {
      const w = B.w * B.scale, h = B.h * B.scale;
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, idx * B.h, B.w, B.h, Math.round(X.d.x - B.cx * B.scale), GY - B.ground * B.scale, w, h);
      ctx.restore();
    }
    // 터진 직후 화면 전체가 잠깐 밝아짐
    if (since < 20) {
      const k = 1 - since / 20, r = ctx.createRadialGradient(X.d.x, GY - 90, 0, X.d.x, GY - 90, W * 0.6);
      r.addColorStop(0, 'rgba(255,230,190,' + 0.55 * k + ')'); r.addColorStop(0.5, 'rgba(255,120,40,' + 0.2 * k + ')'); r.addColorStop(1, 'rgba(255,80,0,0)');
      ctx.save(); ctx.fillStyle = r; ctx.fillRect(0, 0, W, H); ctx.restore();
    }
  }

  // 처형 영상 (ult.execute.videoSrc): 게임을 열 때 파일 전체를 메모리로 받아 두고(재생 중 내려받느라 끊기지 않게),
  // 깜깜한 구간(dark ~ lit)에 화면 전체로 재생 (소리 포함)
  const execVideos = {};
  for (const c of Object.values(CHARACTERS)) {
    const E = c.ult && c.ult.execute;
    if (!E || !E.videoSrc || execVideos[E.videoSrc]) continue;
    const v = document.createElement('video');
    v.preload = 'auto'; v.playsInline = true;
    v.dataset.url = E.videoSrc + (window.ASSET_VERSION ? '?v=' + window.ASSET_VERSION : '');
    execVideos[E.videoSrc] = v;
  }
  // 이 캐릭터가 대전에 나올 때 처음 받기 시작한다 (preload)
  function wantVideo(v) {
    if (!v.getAttribute('src')) {
      const url = v.dataset.url;
      v.src = url; // 받는 동안은 바로 주소로 (받기에 실패해도 재생은 됨)
      fetch(url).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b && v.paused) v.src = URL.createObjectURL(b); }).catch(() => {});
    } else if (v.error) v.load();
  }
  const execPlay = { v: null, key: null, lastT: -1, still: 0 };
  function setMuted(muted) { for (const v of Object.values(execVideos)) v.muted = muted; } // 소리 끄기 버튼
  function stopExecVideo() {
    if (execPlay.v && !execPlay.v.paused) execPlay.v.pause();
    execPlay.v = null; execPlay.key = null;
  }
  // 영상 한 장 그리기 (가로세로 비율 유지, 화면을 꽉 채움). 아직 못 그리면 false.
  // 재생이 시작되면 영상은 제 속도로 흐르게 둔다 (게임 프레임이 조금 밀릴 때마다 위치를 옮기면 그게 끊김이 됨, 2026-11-29).
  // 크게(1초 넘게) 어긋날 때만 맞춤 — 일시정지했다 풀었을 때 등. 영상이 게임보다 먼저 끝나면 마지막 장면을 그대로 둔다
  const EXEC_RESYNC = 1;
  // 영상은 보이기 0.2초 전부터 미리 재생 (첫 장면을 내기 전 잠깐 멈칫하는 것을 흰 화면 뒤로 숨김, 2026-11-29). draw=false 면 재생만
  const EXEC_PREROLL = 12;
  function drawExecVideo(state, X, draw) {
    const v = X.E.videoSrc && execVideos[X.E.videoSrc];
    if (!v) return false;
    const key = X.who + '@' + (state.frame - X.t); // 이번 처형 (시작 프레임으로 구분)
    const want = (X.t - X.dark + EXEC_PREROLL) / 60; // 게임 시간으로 본 영상 위치 (초). 보이기 PREROLL 프레임 전부터 재생
    if (execPlay.key !== key) {
      stopExecVideo(); execPlay.v = v; execPlay.key = key;
      if (v.currentTime !== want) { try { v.currentTime = want; } catch (e) { /* 아직 못 불러옴 */ } }
    }
    // 게임이 멈추면(일시정지) 영상도 멈춤, 다시 흐르면 이어서
    execPlay.still = X.t === execPlay.lastT ? execPlay.still + 1 : 0;
    execPlay.lastT = X.t;
    if (execPlay.still > 10) { if (!v.paused) v.pause(); }
    else if (!v.ended) {
      if (Math.abs(v.currentTime - want) > EXEC_RESYNC && want < (v.duration || 99)) { try { v.currentTime = want; } catch (e) { /* 무시 */ } }
      if (v.paused) { const p = v.play(); if (p && p.catch) p.catch(() => {}); }
    }
    if (!draw || v.readyState < 2 || !v.videoWidth) return false;
    const k = Math.max(W / v.videoWidth, H / v.videoHeight), w = v.videoWidth * k, h = v.videoHeight * k;
    ctx.drawImage(v, (W - w) / 2, (H - h) / 2, w, h);
    return true;
  }

  // 암전: 모션이 끝나면 어두워지고, 깜깜한 동안 처형 영상 재생, 붉게 터지는 순간 빠르게 밝아짐. HUD 까지 덮는다 (영상이 화면 전체를 쓰므로)
  // 밝아질 때 화면 진동: rumble 프레임 동안 세게 시작해 점점 약해짐 (draw 앞에서 fx.shake 를 채운다)
  const EXEC_RUMBLE_AMP = 26;
  function execRumble(state) {
    const X = execInfo(state);
    if (!X || !X.E.rumble || X.t < X.impact) return;
    const q = (X.t - X.impact) / X.E.rumble;
    if (q < 1) fx.shake = Math.max(fx.shake, EXEC_RUMBLE_AMP * (1 - q) * (1 - q * 0.3));
  }

  // 화면 맨 위 (HUD 까지 덮음): 영상 → 흰색 전환 → 시네마 바
  //   흰색: 모션 뒤 하얗게 번짐 → 영상이 흰 화면에서 나타남 → 영상 끝이 하얗게 번짐 → 게임이 흰 화면에서 돌아옴
  const EXEC_WHITE_IN = 18, EXEC_WHITE_END = 30, EXEC_WHITE_BACK = 14, EXEC_BAR = 0.11, EXEC_BAR_IN = 20, EXEC_BAR_OUT = 24;
  // 시네마 바 진행도 0~1 (처형 아닐 땐 0). HUD 도 이 값으로 위·아래로 걷는다
  function execBar(state) {
    const X = execInfo(state);
    if (!X) return 0;
    const t = X.t;
    return t < EXEC_BAR_IN ? ease(t / EXEC_BAR_IN) : t < X.impact ? 1 : Math.max(0, 1 - ease((t - X.impact) / EXEC_BAR_OUT));
  }

  function drawExecOverlay(state) {
    const X = execInfo(state);
    if (!X) { if (execPlay.v) stopExecVideo(); return; }
    const inVideo = X.t >= X.dark && X.t < X.lit, playing = X.t >= X.dark - EXEC_PREROLL && X.t < X.lit;
    if (!playing && execPlay.v) stopExecVideo();
    if (inVideo) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); }
    if (playing) drawExecVideo(state, X, inVideo);
    const t = X.t;
    let white = 0;
    if (t >= X.E.motion && t < X.dark) white = ease((t - X.E.motion) / X.E.fadeOut);
    else if (inVideo) white = Math.max(1 - (t - X.dark) / EXEC_WHITE_IN, (t - (X.lit - EXEC_WHITE_END)) / EXEC_WHITE_END, 0);
    else if (t >= X.lit) white = 1 - (t - X.lit) / EXEC_WHITE_BACK;
    if (white > 0) { ctx.fillStyle = 'rgba(255,250,240,' + Math.min(1, white) + ')'; ctx.fillRect(0, 0, W, H); }
    // 시네마 바: 시작할 때 내려오고, 붉게 터지면 걷힘
    const bar = execBar(state);
    if (bar > 0) {
      const bh = Math.round(H * EXEC_BAR * bar);
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, bh); ctx.fillRect(0, H - bh, W, bh);
    }
  }


  // GYU 궁 총알 (sim.js state.shots): 밝은 탄두 + 뒤로 길게 남는 궤적. 판정 박스는 디버그 때만
  function drawShots(state, opts) {
    for (const s of state.shots || []) {
      const c = CHARACTERS[state.fighters[s.owner].charId], S = c.ult.shot, col = c.ult.fxColor || '#ffd166';
      const y = sy(s.y), tail = S.speed * 2.2;
      ctx.save();
      const g = ctx.createLinearGradient(s.x - s.dir * tail, y, s.x, y);
      g.addColorStop(0, 'rgba(255,209,102,0)'); g.addColorStop(1, col);
      ctx.fillStyle = g;
      ctx.fillRect(Math.min(s.x, s.x - s.dir * tail), y - 3, tail, 6);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(s.x - (s.dir > 0 ? 10 : 0), y - 2, 10, 4);
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(s.x, y, 4, 0, Math.PI * 2); ctx.fill();
      if (opts.debug) { ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.strokeRect(s.x - S.hitWidth / 2, y - S.hitHeight / 2, S.hitWidth, S.hitHeight); }
      ctx.restore();
    }
  }

  function drawWaves(state, opts) {
    for (const w of state.waves || []) {
      const c = CHARACTERS[state.fighters[w.owner].charId], W = c.ult.wave;
      const t = state.frame + w.x * 0.05; // 파도마다 출렁임이 조금씩 다르게
      const s = W.sprite && sprites[c.sprite.set] && sprites[c.sprite.set][W.sprite];
      const img = s && spriteImage(s);
      if (img) {
        const m = s.meta, idx = Math.floor(state.frame / 5) % m.frames;
        blit(img, m, { idx }, { x: w.x, y: 0, facing: w.dir }, W.drawHeight, 1); // 오른쪽으로 말리는 그림 → 왼쪽으로 갈 땐 뒤집음
      } else {
        const k = W.drawHeight / 110, B = WAVE_BOX;
        const cw = Math.ceil(((B.back + B.front) * k) / WAVE_PX), ch = Math.ceil((B.top * k) / WAVE_PX);
        if (waveCanvas.width !== cw || waveCanvas.height !== ch) { waveCanvas.width = cw; waveCanvas.height = ch; }
        waveCtx.setTransform(1, 0, 0, 1, 0, 0);
        waveCtx.clearRect(0, 0, cw, ch);
        waveCtx.setTransform(k / WAVE_PX, 0, 0, k / WAVE_PX, (B.back * k) / WAVE_PX, ch);
        drawWaveShape(waveCtx, t);
        ctx.save();
        ctx.translate(w.x, sy(0));
        if (w.dir < 0) ctx.scale(-1, 1);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(waveCanvas, -B.back * k, -ch * WAVE_PX, cw * WAVE_PX, ch * WAVE_PX);
        ctx.restore();
      }
      if (opts.debug) { // 판정 박스
        ctx.strokeStyle = w.hit ? 'rgba(255,255,255,0.4)' : '#4fd3ff';
        ctx.lineWidth = 2;
        ctx.strokeRect(w.x - W.hitWidth / 2, sy(W.hitHeight), W.hitWidth, W.hitHeight);
      }
    }
  }

  // 스프라이트로 그렸으면 true
  function drawSprite(state, f) {
    const cs = CHARACTERS[f.charId].sprite;
    const set = cs && sprites[cs.set];
    if (!set) return false;
    let sel = spriteFor(state, f);
    if (!sel) return true;
    const ultForm = f.ultTimer > 0 && ULT_ANIMS[sel.anim] && set[ULT_ANIMS[sel.anim]];
    if (ultForm) sel = Object.assign({}, sel, { anim: ULT_ANIMS[sel.anim] });
    const s = set[sel.anim];
    if (!s) return false;
    let tint = null;
    const noTint = CHARACTERS[f.charId].ult.noTint; // DONG: 몸 색을 바꾸지 않음
    if (!noTint && f.ultTimer > 0 && !ultForm && !/^ult/.test(sel.anim)) tint = 'ult'; // 궁 외형이 있으면 빨간 틴트 대신 외형으로 보여 준다
    if (!noTint && f.st === 'ultStart' && sel.anim !== 'ultCall' && !(f.ultTimer > 0 && sel.anim === 'ultTransform')) tint = (state.frame >> 1) % 2 ? 'ultFlash' : 'ult';
    if (f.st === 'hitstun' && f.sf < 4) tint = 'flash';
    if (f.st === 'blockstun' && f.sf < 4) tint = 'block';
    const img = spriteImage(s, tint);
    if (!img) return false;

    // 대시 잔상: 오래된 것부터 흐리게
    const ghosts = trails[f.index];
    ghosts.forEach((g, i) => {
      const gs = set[g.sel.anim];
      const gimg = gs && spriteImage(gs, 'ghost');
      if (gimg) blit(gimg, gs.meta, g.sel, g, cs.height * bodyScale(f), GHOST_ALPHA[GHOST_ALPHA.length - ghosts.length + i], cs.filter);
    });

    // 히트스톱 동안 맞은/막은 쪽만 좌우로 떨린다 (정지된 화면에 충격을 남김)
    let drawSel = sel;
    if (state.hitstop > 0 && f.sf <= 1 && (f.st === 'hitstun' || f.st === 'blockstun' || f.st === 'knockdown')) {
      const amp = f.st === 'blockstun' ? 2 : f.st === 'knockdown' ? 7 : 5;
      drawSel = Object.assign({}, sel, { dx: (sel.dx || 0) + (state.hitstop % 2 ? amp : -amp) });
    }
    if (sel.wallClamp) drawSel = Object.assign({}, drawSel, { dx: (drawSel.dx || 0) + wallPush(s.meta, sel.idx, f, cs.height * bodyScale(f)) });
    if (f.st === 'glitch') { // OMEN 해킹: 몸이 덜덜 떨리며 색이 갈라지고(RGB 어긋남) 가끔 사라졌다 나타남
      const h = cs.height * bodyScale(f), base = cs.filter ? cs.filter + ' ' : '';
      const jx = (Math.random() - 0.5) * 14;
      blit(img, s.meta, Object.assign({}, drawSel, { dx: (drawSel.dx || 0) + jx - 7 }), f, h, 0.55, base + 'hue-rotate(120deg) saturate(3)');
      blit(img, s.meta, Object.assign({}, drawSel, { dx: (drawSel.dx || 0) + jx + 7 }), f, h, 0.55, base + 'hue-rotate(-100deg) saturate(3)');
      if (Math.random() < 0.82) blit(img, s.meta, Object.assign({}, drawSel, { dx: (drawSel.dx || 0) + jx }), f, h, 1, cs.filter);
    } else
    blit(img, s.meta, drawSel, sel.host || f, cs.height * bodyScale(sel.host || f), 1, cs.filter); // 던져질 때는 던지는 사람 기준

    // LEE: 남은 줄이 적을수록 기타 빨간 도장이 회색으로 (<anim>Fade 시트를 겹침)
    const max = maxStrings(f.charId), fade = max && set[sel.anim + 'Fade'];
    if (fade && !tint && f.strings < max) {
      const fimg = spriteImage(fade);
      if (fimg) blit(fimg, fade.meta, drawSel, sel.host || f, cs.height * bodyScale(sel.host || f), 1 - f.strings / max);
    }

    if (sel.overlay) drawLimbs(state, f, getHurtbox(f));
    return true;
  }

  // ---------- 이펙트 ----------
  // 시간 단위는 60fps 기준 프레임. 고주사율 화면에서도 같은 속도로 흐르도록 draw 에서 경과 시간 k 를 넘긴다.

  function burst(x, y, color, n, speed, size) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = speed * (0.4 + Math.random() * 0.8);
      fx.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, decay: 0.04 + Math.random() * 0.03, color, size });
    }
  }

  // 맞은 방향으로 튀는 불꽃 줄기
  function streaks(x, y, dir, color, n, speed) {
    for (let i = 0; i < n; i++) {
      const a = (dir > 0 ? 0 : Math.PI) + (Math.random() - 0.5) * 1.3, v = speed * (0.6 + Math.random() * 0.7);
      fx.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1.5, life: 1, decay: 0.07 + Math.random() * 0.04, color, size: 3, streak: true });
    }
  }

  // 별 모양 히트스파크: 첫 2프레임 흰 원판 → 가시가 퍼지며 사라짐
  function hitSpark(x, y, color, size, rays, max = 10, dir = 1) {
    const twinkles = [];
    for (let i = 0; i < 2 + Math.floor(size / 20); i++) {
      const a = Math.random() * Math.PI * 2;
      twinkles.push({ a, d: 0.75 + Math.random() * 0.6, delay: Math.random() * 0.25, s: 0.5 + Math.random() * 0.6 });
    }
    fx.sparks.push({ x, y, color, deep: shade(color, -0.45), size, rays, dir, twinkles, rot: Math.random() * Math.PI, life: 0, max });
  }

  function floatText(text, x, y, color, size = 24, life = 50, pop = false) {
    fx.texts.push({ text, x, y, color, size, life, max: life, age: 0, pop });
  }

  function shake(amount, dir = 0) {
    fx.shake = Math.max(fx.shake, amount);
    if (dir) fx.kickX = dir * amount * 0.9; // 맞은 방향으로 화면을 툭 민다
  }
  function flash(color, a) { if (a >= fx.flash.a) fx.flash = { color, a }; }
  function zoom(amt, x, y) { if (amt >= fx.zoom.amt) fx.zoom = { amt, x, y }; }

  function consume(events) {
    for (const e of events) {
      const x = e.x, y = e.y != null ? sy(e.y) : 300;
      const dir = e.dir || 1;
      switch (e.type) {
        case 'hit': {
          if (e.category === 'wave') { burst(x, y, COLORS.wave, 34, 10, 6); burst(x, y, '#ffffff', 14, 7, 4); flash(COLORS.wave, 0.25); }
          if (e.category === 'shot') { burst(x, y, '#ffd166', 18, 8, 4); streaks(x, y, dir, '#ffffff', 10, 16); }
          if (e.crush) {
            hitSpark(x, y, COLORS.crush, 80, 12, 14, dir);
            burst(x, y, COLORS.crush, 26, 9, 5);
            streaks(x, y, dir, '#ffffff', 10, 14);
            floatText('CRUSH!', x, y - 56, COLORS.crush, 48, 60, true);
            shake(12, dir); flash(COLORS.crush, 0.3); zoom(0.06, x, y);
          } else if (e.heavy) {
            hitSpark(x, y, '#ffe27a', 62, 10, 12, dir);
            burst(x, y, '#ffd27a', 16, 7, 4);
            streaks(x, y, dir, '#ffffff', 8, 12);
            shake(9, dir); flash('#ffffff', 0.16); zoom(0.035, x, y);
          } else {
            hitSpark(x, y, '#ffd27a', 40, 8, 10, dir);
            burst(x, y, '#fff6c2', 10, 6, 3);
            streaks(x, y, dir, '#ffffff', 4, 9);
            shake(e.category === 'skill' ? 8 : 4, dir);
          }
          const big = e.crush || e.heavy;
          floatText(String(e.dmg), x + dir * 16 + (Math.random() * 16 - 8), y - 26, big ? '#ffd60a' : '#ffffff', big ? 36 : 24, 40, true);
          break;
        }
        case 'block':
          hitSpark(x, y, COLORS.guard, 32, 4, 8, -dir);
          burst(x, y, COLORS.guard, 10, 5, 3);
          floatText('GUARD', x, y - 34, COLORS.guard, 24, 30);
          shake(2, dir);
          break;
        case 'armor':
          hitSpark(x, y, COLORS.ult, 44, 8, 10);
          burst(x, y, COLORS.ult, 14, 6, 4);
          floatText('ARMOR ' + e.dmg, x, y - 34, COLORS.ult, 24, 40, true);
          shake(4);
          break;
        case 'grab':
          floatText('GRAB', x, y - 40, COLORS.grab, 24, 30);
          break;
        case 'throw':
          hitSpark(x, sy(20), COLORS.grab, 70, 10, 12);
          burst(x, sy(20), COLORS.grab, 24, 8, 4);
          floatText('THROW! ' + e.dmg, x, sy(150), COLORS.grab, 36, 55, true);
          shake(12); flash('#fff6c2', 0.1); zoom(0.04, x, sy(40));
          break;
        case 'whiff':
          floatText('MISS', x, y, COLORS.dim, 24, 35);
          break;
        case 'clash':
          hitSpark(x, y, '#ffffff', 56, 8, 10);
          burst(x, y, '#ffffff', 18, 7, 4);
          floatText('CLASH!', x, y - 40, '#ffffff', 36, 45, true);
          shake(6); flash('#ffffff', 0.2);
          break;
        case 'ult': {
          const col = (lastState && CHARACTERS[lastState.fighters[e.who].charId].ult.fxColor) || COLORS.ult; // 궁 발동 이펙트 색 (ult.fxColor, 없으면 기본 빨강)
          if (e.small) { // 자주 쓰는 기술형 궁 (YO): 외침만 작게, 화면 흔들림·번쩍임·컷인 없음
            floatText(e.text + '!', x, y - 40, col, 30, 40, true);
            burst(x, y, col, 10, 5, 3);
            break;
          }
          hitSpark(x, y, col, 110, 14, 18);
          burst(x, y, col, 40, 10, 6);
          if (!(lastState && CHARACTERS[lastState.fighters[e.who].charId].ult.noShout)) floatText(e.text + '!', x, y - 60, col, 48, 80, true);
          shake(12); flash(col, 0.35); zoom(0.05, x, y);
          if (lastState) startCutin(lastState.fighters[e.who]);
          break;
        }
        case 'daggerStrike': streaks(x, y, dir, '#ff3b4d', 14, 18); streaks(x, y, dir, '#ffffff', 8, 22); break; // 뚫고 지나간 자국
        case 'snap': { // LEE 줄 끊김: 머리 위 그 칸에서 튄다
          const f = lastState && lastState.fighters[e.who];
          if (!f) break;
          const x = f.x + (e.left - 2.5) * (PIP.w + PIP.gap);
          const y = sy(f.y + CHARACTERS[f.charId].sprite.height * (isCrouching(f) ? 0.68 : 1)) - 53;
          burst(x, y, '#ffe9a8', 7, 4, 3);
          break;
        }
        case 'restring': burst(e.x, sy(e.y), '#ff5a3c', 18, 7, 4); burst(e.x, sy(e.y), '#ffe9a8', 12, 5, 3); break;
        case 'sealBurst': { // DONG 인장 폭발: 위에 그림이 나타나고 그 아래로 빛줄기
          if (lastState) {
            const S = CHARACTERS[lastState.fighters[e.who].charId].ult.seal;
            judgements.push({ x, life: 1, J: S.judge });
            shatterSeals(lastState.fighters[e.target], S);
          }
          hitSpark(x, y, '#ffe9a8', 110, 12, 18);
          burst(x, y, '#e8c568', 34, 10, 6);
          burst(x, sy(6), '#fff6d8', 18, 8, 4);
          floatText(String(e.dmg), x, y - 20, '#ffd60a', 36, 40, true); // 다른 타격처럼 피해 숫자만
          shake(14); flash('#fff3c4', 0.4); zoom(0.06, x, y);
          break;
        }
        case 'shot': // 총구 불꽃 (GYU 궁 발사)
          hitSpark(x, y, '#ffd166', 46, 8, 7, dir);
          burst(x, y, '#fff3c4', 10, 6, 3);
          streaks(x, y, dir, '#ffd166', 6, 12);
          shake(6, -dir); flash('#ffd166', 0.12);
          break;
        case 'execute': // 처형 시작
          floatText('GYUVERICK', x, y - 60, '#ff3b3b', 44, 70, true);
          flash('#000000', 0.25);
          break;
        case 'execFire': { // 신호탄을 하늘로 (총구: 몸 중심 앞 42, 발 위 218)
          const f = lastState && lastState.fighters[e.who], fc = f ? f.facing : 1;
          const gx = x + fc * 42, gy = sy(218);
          hitSpark(gx, gy, '#ff5a3c', 50, 8, 8);
          for (let i = 0; i < 18; i++) fx.particles.push({ x: gx + (Math.random() - 0.5) * 8, y: gy, vx: (Math.random() - 0.5) * 2, vy: -8 - Math.random() * 10, life: 1, decay: 0.025 + Math.random() * 0.02, color: i % 3 ? '#ff3b2f' : '#ffd0a0', size: 4 });
          shake(5); flash('#ff3b2f', 0.18);
          break;
        }
        case 'execBlast': // 밝아지며 붉게 터짐
          flash('#ffffff', 0.5); zoom(0.06, x, y); // 진동은 execRumble 이 rumble 동안 이어서
          burst(x, y, '#ff2a2a', 40, 12, 6);
          break;
        case 'aiRead': // 학습 AI(OMEN)가 버릇을 읽고 맞받아칠 때 (sim 이벤트가 아니라 main.js 가 넘겨줌)
          floatText('READ', x, y - 40, '#c084fc', 26, 45, true);
          break;
        case 'escape': // 탈출 궁: 맞던·잡히던 자리에서 튕겨 나감
          burst(x, y, '#ffffff', 16, 7, 4);
          floatText('ESCAPE!', x, y - 70, '#ffd166', 30, 40, true);
          break;
        case 'waveCall': // 바닥을 내리친 순간 (파도 출발)
          burst(x, sy(4), COLORS.wave, 30, 9, 5);
          shake(10); flash(COLORS.wave, 0.22);
          break;
        case 'ultEnd':
          untransform[e.who] = { start: -1 };
          break;
        case 'omen': { // OMEN 해킹 시작: 화면이 한 번 반전되고 지지직 (계속되는 지지직은 drawGlitch)
          const col = '#a855f7';
          burst(x, y, col, 30, 10, 5);
          streaks(x, y, 1, '#22d3ee', 12, 20); streaks(x, y, -1, '#f0abfc', 12, 20);
          shake(12); flash('#ffffff', 0.25);
          glitchFx.invert = 6; // 몇 프레임 화면 색 반전
          break;
        }
        case 'glitchEnd':
          burst(x, y, '#a855f7', 16, 6, 4);
          glitchFx.invert = 3;
          break;
        case 'heal':
          floatText('+' + e.amount, x, y - 20, COLORS.hp, 26, 45, true);
          burst(x, y + 40, COLORS.hp, 8, 4, 3);
          break;
        case 'refill':
          floatText('HP 회복', x, y, COLORS.hp, 24, 45);
          break;
        case 'ko':
          fx.shake = 18;
          flash('#ffffff', 0.7);
          zoom(0.08, x != null ? x : W / 2, y);
          fx.slow = 70; // KO 슬로모션 (화면 프레임 기준, 시뮬레이션 결과는 같음)
          break;
      }
    }
  }

  function updateFx(k) {
    const decay = (base) => Math.pow(base, k);
    for (const p of fx.particles) {
      p.x += p.vx * k; p.y += p.vy * k;
      p.vy += (p.streak ? 0.12 : 0.25) * k;
      p.vx *= decay(p.streak ? 0.9 : 0.94);
      p.life -= p.decay * k;
    }
    fx.particles = fx.particles.filter((p) => p.life > 0);
    for (const t of fx.texts) { t.y -= 0.8 * k; t.life -= k; t.age += k; }
    fx.texts = fx.texts.filter((t) => t.life > 0);
    for (const sp of fx.sparks) sp.life += k;
    fx.sparks = fx.sparks.filter((sp) => sp.life < sp.max);
    fx.shake *= decay(0.85); if (fx.shake < 0.3) fx.shake = 0;
    fx.kickX *= decay(0.72); if (Math.abs(fx.kickX) < 0.2) fx.kickX = 0;
    fx.zoom.amt *= decay(0.86); if (fx.zoom.amt < 0.001) fx.zoom.amt = 0;
    fx.flash.a = Math.max(0, fx.flash.a - 0.05 * k);
    fx.slow = Math.max(0, fx.slow - k);
    for (let i = 0; i < 2; i++) fx.comboPop[i] = Math.max(0, fx.comboPop[i] - 0.12 * k);
  }

  // 스파크는 1/3 해상도 캔버스에 그린 뒤 픽셀 그대로 3배 확대 → 글꼴과 같은 도트 느낌
  const SPARK_PX = 3, SPARK_N = 112;
  const sparkCanvas = document.createElement('canvas');
  sparkCanvas.width = sparkCanvas.height = SPARK_N;
  const sc = sparkCanvas.getContext('2d');

  function star(cx, cy, rays, rot, rOut, rIn, thick, fill) {
    sc.fillStyle = fill;
    for (let i = 0; i < rays; i++) {
      const a = rot + (i / rays) * Math.PI * 2;
      const len = i % 2 ? rOut * 0.55 : rOut;
      const c = Math.cos(a), s = Math.sin(a);
      sc.beginPath();
      sc.moveTo(cx + c * rIn - s * thick, cy + s * rIn + c * thick);
      sc.lineTo(cx + c * len, cy + s * len);
      sc.lineTo(cx + c * rIn + s * thick, cy + s * rIn - c * thick);
      sc.fill();
    }
  }
  function ring(cx, cy, r, w, color) {
    sc.strokeStyle = color; sc.lineWidth = w;
    sc.beginPath(); sc.arc(cx, cy, r, 0, Math.PI * 2); sc.stroke();
  }

  function drawSparks() {
    for (const sp of fx.sparks) {
      const t = sp.life / sp.max; // 0 → 1
      const grow = Math.min(1, t / 0.2);
      const R = sp.size / SPARK_PX; // 저해상도 기준 반지름
      const r = R * (0.45 + 0.55 * grow);
      const c = SPARK_N / 2;
      sc.clearRect(0, 0, SPARK_N, SPARK_N);
      sc.globalAlpha = 1;

      if (sp.life < 2) {
        // 임팩트 프레임: 큰 흰 원판 + 색 테두리
        sc.fillStyle = sp.color;
        sc.beginPath(); sc.arc(c, c, r * 0.8, 0, Math.PI * 2); sc.fill();
        sc.fillStyle = '#ffffff';
        sc.beginPath(); sc.arc(c, c, r * 0.62, 0, Math.PI * 2); sc.fill();
      }

      // 바깥 충격파 고리 두 겹 (뒤 고리는 늦게, 얇게)
      const fade = 1 - t;
      ring(c, c, r * (0.55 + 0.9 * t), Math.max(1, 3 * fade), sp.color);
      if (t > 0.15) ring(c, c, r * (0.4 + 0.7 * (t - 0.15)), 1, sp.deep);

      // 별: 진한색 테두리 → 본색 → 흰 심 (세 겹)
      const thick = Math.max(1.2, R * 0.2 * fade);
      const inner = r * 0.2 * t;
      const len = r * (0.65 + 0.45 * grow);
      star(c, c, sp.rays, sp.rot, len + 1.5, inner, thick + 1.2, sp.deep);
      star(c, c, sp.rays, sp.rot, len, inner, thick, sp.color);
      if (t < 0.7) star(c, c, sp.rays, sp.rot, len * 0.55, inner, thick * 0.55, '#ffffff');

      // 맞은 방향으로 꿰뚫는 섬광 (마름모)
      if (t < 0.6) {
        const k = 1 - t / 0.6, d = sp.dir;
        const back = -r * 0.5, front = r * (1.2 + 0.5 * grow), w = Math.max(1, R * 0.14 * k);
        sc.fillStyle = sp.color;
        sc.beginPath();
        sc.moveTo(c + d * back, c); sc.lineTo(c, c - w - 1); sc.lineTo(c + d * front, c); sc.lineTo(c, c + w + 1);
        sc.fill();
        sc.fillStyle = '#ffffff';
        sc.beginPath();
        sc.moveTo(c + d * back * 0.6, c); sc.lineTo(c, c - w * 0.5); sc.lineTo(c + d * front * 0.8, c); sc.lineTo(c, c + w * 0.5);
        sc.fill();
      }

      // 반짝이: 주변에 십자 모양 별이 하나씩 켜졌다 꺼짐
      for (const tw of sp.twinkles) {
        const lt = (t - tw.delay) / (1 - tw.delay);
        if (lt <= 0 || lt >= 1) continue;
        const sz = Math.max(1, Math.round(R * 0.22 * tw.s * Math.sin(lt * Math.PI)));
        const x = Math.round(c + Math.cos(tw.a) * r * tw.d), y = Math.round(c + Math.sin(tw.a) * r * tw.d);
        sc.fillStyle = lt < 0.5 ? '#ffffff' : sp.color;
        sc.fillRect(x - sz, y, sz * 2 + 1, 1);
        sc.fillRect(x, y - sz, 1, sz * 2 + 1);
        if (sz > 1) sc.fillRect(x - 1, y - 1, 3, 3);
      }

      ctx.save();
      ctx.globalAlpha = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
      ctx.imageSmoothingEnabled = false;
      const size = SPARK_N * SPARK_PX;
      ctx.drawImage(sparkCanvas, Math.round(sp.x - size / 2), Math.round(sp.y - size / 2), size, size);
      ctx.restore();
    }
  }

  // ---------- 그리기 ----------

  // ---------- 배경: 픽셀 숲 ----------
  // 1/4 해상도 캔버스에 한 번만 그려 두고 픽셀 그대로 4배 확대. 흔들림 여백 40px 까지 덮는다.
  const BG_PX = 4, BG_PAD = 40;
  const BW = (W + BG_PAD * 2) / BG_PX, BH = (H + BG_PAD * 2) / BG_PX, BGY = (GY + BG_PAD) / BG_PX;
  // 맵 id (src/maps.js) → 배경 만드는 함수. 새 맵은 여기에 builder 를 추가한다.
  const BG_BUILDERS = { forest: buildForest, campus: buildCampus };
  const bgCache = {};
  function bgFor(mapId) {
    const id = BG_BUILDERS[mapId] ? mapId : 'forest';
    return bgCache[id] || (bgCache[id] = BG_BUILDERS[id]());
  }

  function buildForest() {
    const c = document.createElement('canvas');
    c.width = BW; c.height = BH;
    const g = c.getContext('2d');
    let seed = 20261128; // 고정 시드: 매번 같은 숲
    const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const px = (x, y, w, h, color) => { g.fillStyle = color; g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); };
    const disc = (cx, cy, r, color) => { // 안티앨리어싱 없는 픽셀 원
      g.fillStyle = color;
      for (let dy = -r; dy <= r; dy++) { const hw = Math.round(Math.sqrt(r * r - dy * dy)); g.fillRect(Math.round(cx - hw), Math.round(cy + dy), hw * 2 + 1, 1); }
    };

    // 하늘: 색 띠 + 경계마다 바둑판 디더
    const SKY = ['#0d2229', '#123139', '#18414a', '#1f5455', '#2b6a5e', '#3f8268', '#5e9c72', '#86b67c'];
    const band = Math.ceil(BGY / SKY.length);
    SKY.forEach((col, i) => px(0, i * band, BW, band, col));
    for (let i = 1; i < SKY.length; i++) {
      g.fillStyle = SKY[i - 1];
      for (let y = i * band; y < i * band + 2; y++) for (let x = (y % 2); x < BW; x += 2) g.fillRect(x, y, 1, 1);
    }

    // 침엽수 실루엣 (층층이 톱니 모양)
    function pine(cx, base, h, w, body, light) {
      const top = base - h;
      for (let y = top; y < base - h * 0.12; y++) {
        const t = (y - top) / (h * 0.88);
        const tier = ((y - top) % 6) / 6; // 6줄마다 가지 한 단
        const hw = Math.max(0, Math.round((w / 2) * (0.25 + 0.75 * t) * (0.55 + 0.45 * tier)));
        px(cx - hw, y, hw * 2 + 1, 1, body);
        if (light && hw > 1) px(cx - hw, y, Math.max(1, Math.round(hw * 0.5)), 1, light); // 왼쪽 위에서 빛
      }
      px(cx - Math.max(1, w * 0.06), base - h * 0.14, Math.max(2, w * 0.12), h * 0.14 + 1, '#20160f');
    }
    function pineRow(base, count, hMin, hMax, body, light, fillUnder) {
      for (let i = 0; i < count; i++) {
        const cx = (i + rnd() * 0.8) * (BW / count) - 6, h = hMin + rnd() * (hMax - hMin);
        pine(cx, base + rnd() * 3, h, h * (0.45 + rnd() * 0.15), body, light);
      }
      if (fillUnder) px(0, base, BW, BGY - base, body);
    }

    // 먼 산 능선
    let ridge = BGY - 48;
    for (let x = 0; x < BW; x++) {
      ridge += (rnd() - 0.5) * 1.6 + Math.sin(x / 23) * 0.35;
      ridge = Math.max(BGY - 70, Math.min(BGY - 38, ridge));
      px(x, ridge, 1, BGY - ridge, '#4a8571');
    }
    pineRow(BGY - 34, 30, 22, 38, '#3b7563', null, true);   // 먼 숲 (안개 낀 색)
    pineRow(BGY - 20, 22, 30, 52, '#2a5e4e', '#33705b', true); // 중간 숲
    // 빛줄기: 계단식 대각선 띠
    g.globalAlpha = 0.07;
    for (const sx of [70, 130, 215, 260]) {
      for (let y = 0; y < BGY; y++) px(sx + y * 0.45, y, 10 + y * 0.08, 1, '#fff3c4');
    }
    g.globalAlpha = 1;
    pineRow(BGY - 6, 14, 46, 74, '#1b4436', '#245441', true);  // 가까운 숲

    // 땅 바로 뒤 수풀
    for (let x = -4; x < BW; x += 7 + Math.floor(rnd() * 6)) {
      const r = 5 + Math.floor(rnd() * 5);
      disc(x, BGY - 1, r, '#1f5a30');
      disc(x - 1, BGY - 2, r - 2, '#2d7038');
      disc(x - 2, BGY - r + 1, 1, '#4f9442');
    }

    // 양쪽 큰 나무: 줄기 (벽 위치를 감싸 무대를 액자처럼)
    function trunk(x, w) {
      px(x, 0, w, BGY + 2, '#3a2618');
      px(x + 2, 0, Math.max(2, w * 0.25), BGY + 2, '#5a3b23'); // 밝은 면
      px(x + w - 2, 0, 2, BGY + 2, '#24170e');
      for (let y = 6; y < BGY; y += 9 + Math.floor(rnd() * 8)) px(x + 3 + rnd() * (w - 7), y, 3, 1 + Math.floor(rnd() * 2), '#24170e'); // 나무껍질 무늬
      px(x - 4, BGY - 3, w + 8, 5, '#3a2618'); px(x - 2, BGY - 5, w + 4, 2, '#3a2618'); // 뿌리
    }
    trunk(-6, 18); trunk(BW - 13, 18);
    // 위쪽 잎사귀 덮개 (HUD 뒤를 어둡게 받쳐 줌)
    const CANOPY = [['#0b2015', 0], ['#123020', -2], ['#1b4429', -4]];
    for (const [col, off] of CANOPY) {
      for (let x = -10; x < BW + 10; x += 9) {
        const edge = Math.min(x, BW - x); // 가장자리일수록 아래로 늘어짐
        const r = 9 + Math.floor(rnd() * 6) + (edge < 40 ? Math.round((40 - edge) * 0.35) : 0);
        disc(x + rnd() * 5, 2 + off + (edge < 40 ? (40 - edge) * 0.5 : rnd() * 4), r + off, col);
      }
    }
    for (let i = 0; i < 70; i++) px(rnd() * BW, rnd() * 18, 2, 1, '#2b5c35'); // 잎 반짝임

    // 바닥: 잔디 띠 + 흙
    px(0, BGY, BW, BH - BGY, '#4a3220');
    px(0, BGY, BW, 4, '#3f8f3a');
    px(0, BGY, BW, 1, '#7cc254');
    px(0, BGY + 4, BW, 1, '#2b5e2a');
    for (let x = 0; x < BW; x += 1 + Math.floor(rnd() * 3)) { // 풀잎이 위로 삐죽
      const h = 1 + Math.floor(rnd() * 3);
      px(x, BGY - h, 1, h, rnd() < 0.4 ? '#7cc254' : '#4fa244');
    }
    for (let y = BGY + 8; y < BH; y += 5) px(0, y, BW, 1, 'rgba(0,0,0,0.12)'); // 흙 결
    for (let i = 0; i < 90; i++) { // 돌멩이
      const x = rnd() * BW, y = BGY + 6 + rnd() * (BH - BGY - 6);
      px(x, y, 2, 1, '#6b4c33'); px(x, y + 1, 2, 1, '#2e1f14');
    }
    for (let i = 0; i < 12; i++) { // 작은 꽃
      const x = 20 + rnd() * (BW - 40);
      px(x, BGY - 2, 1, 2, '#2b5e2a'); px(x, BGY - 3, 1, 1, rnd() < 0.5 ? '#ffd66b' : '#ff8fb0');
    }
    return c;
  }

  // ---------- 배경: 서울신대 본관 앞 ----------
  // 건물의 선이 많아서 숲보다 고운 1/2 해상도(도트 한 칸 = 2px)로 그린다. 낮의 파란 하늘 · 위층의 좁은 아치 회랑 ·
  // 아래층의 큰 아치창 11칸과 가운데 유리 현관 · 지붕의 봉 두 개 · 계단 · 바둑판 타일 광장
  function buildCampus() {
    const P = 2, CW = (W + BG_PAD * 2) / P, CH = (H + BG_PAD * 2) / P, MID = CW / 2;
    const ROOF = 112, LEDGE = 160, HALL = 170, STEPS = 262, PLAZA = 284; // 위에서부터 경계 높이 (캔버스 px)
    const c = document.createElement('canvas');
    c.width = CW; c.height = CH;
    const g = c.getContext('2d');
    let seed = 20261129; // 고정 시드: 매번 같은 그림
    const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const px = (x, y, w, h, color) => { g.fillStyle = color; g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); };

    // 하늘: 위는 진한 파랑, 지평선 쪽으로 밝게 (색 띠 + 바둑판 디더)
    const SKY = ['#0a37c4', '#0a40d2', '#0c4adc', '#1157e4', '#1a68ea', '#2a7cee', '#4592f0', '#66a8f2'];
    const band = Math.ceil(HALL / SKY.length);
    SKY.forEach((col, i) => px(0, i * band, CW, band, col));
    for (let i = 1; i < SKY.length; i++) {
      g.fillStyle = SKY[i - 1];
      for (let y = i * band; y < i * band + 3; y++) for (let x = (y % 2); x < CW; x += 2) g.fillRect(x, y, 1, 1);
    }

    // 뭉게구름: 원을 겹친 모양을 바닥만 평평하게 자르고, 위는 밝게 아래는 보랏빛 그늘
    function cloud(cx, base, w, h) {
      const puffs = [{ x: cx, y: base, rx: w / 2, ry: h * 0.3 }];
      const n = Math.max(3, Math.round(w / 14));
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n, tall = Math.sin(t * Math.PI);
        const r = (h * 0.22 + h * 0.32 * tall) * (0.75 + rnd() * 0.5);
        puffs.push({ x: cx - w / 2 + t * w + (rnd() - 0.5) * 6, y: base - r * 0.55 - tall * h * 0.25 * rnd(), rx: r * 1.15, ry: r });
      }
      const inside = (x, y) => y <= base + 2 && puffs.some((p) => ((x - p.x) / p.rx) ** 2 + ((y - p.y) / p.ry) ** 2 <= 1);
      for (let y = Math.floor(base - h * 1.4); y <= base + 2; y++) {
        for (let x = Math.floor(cx - w * 0.75); x <= cx + w * 0.75; x++) {
          if (!inside(x, y)) continue;
          let col = '#f1dcee';
          if (!inside(x - 1, y - 3)) col = '#fff4ea';
          else if (!inside(x + 2, y + 4) || y > base - 2) col = '#a9a6ea';
          else if (!inside(x + 3, y + 8) && (x + y) % 2) col = '#c9bcec';
          else if (!inside(x - 3, y - 7)) col = '#fde6e4';
          px(x, y, 1, 1, col);
        }
      }
    }
    [[44, 46, 62, 22], [104, 82, 112, 42], [14, 100, 30, 9], [168, 112, 64, 20], [226, 74, 44, 14], [262, 88, 30, 9],
     [150, 66, 18, 6], [408, 104, 28, 8], [452, 92, 26, 9], [436, 112, 24, 7], [540, 74, 80, 30], [604, 98, 136, 40],
     [648, 52, 66, 30], [508, 58, 20, 6], [666, 112, 34, 9]].forEach((a) => cloud(...a));

    // 지붕의 봉 두 개
    for (const x of [MID - 11, MID + 8]) {
      px(x, 84, 3, ROOF - 84, '#cfc4e0'); px(x, 84, 1, ROOF - 84, '#fff4ea');
      px(x - 1, 81, 5, 4, '#e9dcea'); px(x - 1, 84, 5, 1, '#6f6296');
    }

    // 양옆으로 이어지는 낮은 벽
    for (const [x, w] of [[0, 30], [CW - 30, 30]]) {
      px(x, 184, w, STEPS - 184, '#b9a9d4'); px(x, 184, w, 2, '#e9d9e6');
      for (let y = 198; y < STEPS; y += 14) px(x, y, w, 1, '#9d8cc4');
    }

    // ----- 위층: 좁은 아치 회랑 -----
    const TL = 25, TR = CW - 25;
    px(TL - 1, ROOF - 1, TR - TL + 2, LEDGE - ROOF + 1, '#6f6296');
    px(TL, ROOF, TR - TL, LEDGE - ROOF, '#f3e2dc');
    px(TL + 3, ROOF, TR - TL - 6, 3, '#fff4ea');  // 지붕 갓돌
    px(TL, ROOF + 5, TR - TL, 1, '#b7a4cc');
    px(TL, ROOF + 7, TR - TL, 2, '#fff1e6');
    const ARCHES = 36, step = (TR - TL - 12) / ARCHES;
    for (let i = 0; i < ARCHES; i++) {
      const x = Math.round(TL + 7 + i * step), w = Math.round(step) - 4, r = w / 2, top = ROOF + 12;
      // 아치 안쪽 (그늘): 반원 + 아래 네모
      for (let dy = 0; dy < r; dy++) {
        const hw = Math.round(Math.sqrt(r * r - (r - dy - 0.5) ** 2));
        px(x + r - hw, top + dy, hw * 2, 1, dy < 2 ? '#8a73a8' : '#a98fb8');
      }
      px(x, top + Math.floor(r), w, LEDGE - top - Math.floor(r), '#b59cc2');
      px(x + w - 2, top + Math.floor(r), 2, LEDGE - top - Math.floor(r) - 2, '#e0b9b4'); // 오른쪽 벽면에 닿는 햇빛
      // 안쪽 창
      px(x + 1, top + 17, w - 3, 16, '#1b3f9e');
      px(x + 2, top + 18, w - 5, 6, '#2c6ad8');
      if (i % 4 === 1) px(x + 3, top + 20, 4, 1, '#8fc0f6');
      px(x + Math.floor(w / 2) - 1, top + 17, 1, 16, '#d9d2ee');
      px(x + 1, top + 24, w - 3, 1, '#d9d2ee');
      // 기둥
      px(x - 4, top + 5, 4, LEDGE - top - 5, '#f6e6df'); px(x - 4, top + 5, 1, LEDGE - top - 5, '#fff6ec');
      px(x - 1, top + 5, 1, LEDGE - top - 5, '#a993bd');
      px(x - 5, top + 4, 6, 2, '#fff4ea');
    }
    px(TL, LEDGE - 5, TR - TL, 1, '#fff4ea'); px(TL, LEDGE - 4, TR - TL, 1, '#a993bd'); // 회랑 난간
    // 위층과 아래층 사이 두꺼운 돌출부
    px(TL - 3, LEDGE, TR - TL + 6, HALL - LEDGE, '#6f6296');
    px(TL - 2, LEDGE, TR - TL + 4, 6, '#f9e9df'); px(TL - 2, LEDGE, TR - TL + 4, 1, '#fff8ee');
    px(TL - 2, LEDGE + 6, TR - TL + 4, 3, '#b29dc6');

    // ----- 아래층: 기둥 12개 사이의 큰 칸 11개 (가운데가 넓음) -----
    const PIL = 9, BAY = 45, CENTER = 66, HL = MID - (BAY * 10 + CENTER + PIL * 12) / 2;
    px(HL, HALL, CW - HL * 2, STEPS - HALL, '#e9d5da');
    px(HL, HALL, CW - HL * 2, 4, '#9d89bc'); // 돌출부 그림자

    // 창유리: 파란 하늘이 비치고 아래로 갈수록 어둡게
    function glass(x, y, w, h, lower) {
      px(x, y, w, h, '#1f55c8');
      px(x, y, w, Math.ceil(h * 0.45), '#2f72e2');
      if (lower) { // 맞은편 건물이 비친 모습
        px(x, y + Math.floor(h * 0.55), w, Math.ceil(h * 0.45), '#1c2f6e');
        for (let i = 2; i < w - 3; i += 6) px(x + i, y + Math.floor(h * 0.62) + (i % 12 ? 2 : 0), 4, 2, '#5668a8');
        px(x, y + h - 4, w, 1, '#8a84b8');
      }
      const cx = x + 4 + Math.floor(rnd() * (w - 20)), cy = y + 5 + Math.floor(rnd() * Math.max(1, h * 0.25));
      px(cx + 3, cy - 2, 7, 2, '#cfe0fb'); px(cx, cy, 13, 2, '#e8ecfc'); px(cx + 2, cy + 2, 14, 1, '#8fb4f2'); // 비친 구름
    }
    let bx = HL + PIL;
    for (let i = 0; i < 11; i++) {
      const w = i === 5 ? CENTER : BAY, x = bx + 1, gw = w - 2;
      // 위 아치창: 납작한 반원
      const base = 210, rise = i === 5 ? 33 : 30, half = gw / 2;
      const widthAt = (dy, h2, r2) => Math.round(h2 * Math.sqrt(Math.max(0, 1 - ((r2 - dy - 0.5) / r2) ** 2))); // dy: 꼭대기부터
      const arch = (grow, color) => {
        const r2 = rise + grow, h2 = half + grow * 0.6;
        for (let dy = 0; dy < r2; dy++) { const hw = widthAt(dy, h2, r2); px(x + half - hw, base - r2 + dy, hw * 2, 1, color); }
      };
      arch(4, '#d59a86'); arch(3, '#fbe7d8'); arch(1, '#7d6aa6');
      g.save();
      g.beginPath();
      for (let dy = 0; dy < rise; dy++) { const hw = widthAt(dy, half - 1, rise); g.rect(Math.round(x + half - hw), base - rise + dy, hw * 2, 1); }
      g.clip();
      glass(x, base - rise, gw, rise, false);
      for (let mx = x + 9; mx < x + gw - 4; mx += 10) px(mx, base - rise, 1, rise, '#e6e0f6');
      px(x, base - 16, gw, 1, '#e6e0f6'); px(x, base - 5, gw, 1, '#e6e0f6');
      g.restore();
      px(x - 1, base, gw + 2, 2, '#fff2e8'); px(x - 1, base + 2, gw + 2, 1, '#a791bc');

      // 사이 벽판: 왼쪽 위에서 내려오는 비스듬한 그림자
      px(x, 213, gw, 16, '#eed9dc'); px(x, 213, gw, 1, '#fbece4');
      for (let dy = 0; dy < 16; dy++) px(x, 213 + dy, Math.min(gw, 3 + dy), 1, '#c2add0');
      px(x + Math.floor(gw / 2), 214, 1, 15, '#c9b4cc');

      if (i === 5) { // 가운데 유리 현관
        const y = 229, h = STEPS - y;
        px(x - 1, y - 1, gw + 2, h + 1, '#6f6296');
        px(x, y, gw, h, '#16307a');
        px(x, y, gw, 5, '#23428f');
        for (let lx = x + 6; lx < x + gw - 6; lx += 9) px(lx, y + 2, 4, 1, '#ffe7a8'); // 안쪽 천장 불빛
        for (let k = 0; k < 3; k++) { px(x + 18 + k * 4, y + 9 + k * 3, 3, 1, '#ffe0a0'); px(x + gw - 21 - k * 4, y + 9 + k * 3, 3, 1, '#ffe0a0'); }
        px(x + 12, y + 20, gw - 24, 1, '#3f64b8'); px(x + 4, y + 26, gw - 8, 5, '#2b55b4'); // 복도 바닥
        px(x + 8, y + 12, 5, h - 12, '#7a5a78'); px(x + gw - 13, y + 12, 5, h - 12, '#7a5a78'); // 안쪽 기둥
        for (const mx of [0, 13, 31, 32, 50, 63]) px(x + mx, y, 1, h, '#ddd6f0');
        px(x, y + 8, gw, 1, '#ddd6f0'); px(x, y, gw, 1, '#f6eefc');
        px(x + 28, y + 16, 2, 11, '#fff4ea'); px(x + 34, y + 16, 2, 11, '#fff4ea'); // 문 손잡이
      } else {
        const y = 230, h = 28;
        px(x - 1, y - 1, gw + 2, h + 2, '#7d6aa6');
        glass(x, y, gw, h, true);
        for (let mx = x + 7; mx < x + gw - 3; mx += 8) px(mx, y, 1, h, '#ded8f2');
        px(x, y + 10, gw, 1, '#ded8f2'); px(x, y + 19, gw, 1, '#ded8f2');
        px(x - 1, y + h + 1, gw + 2, 1, '#fff2e8');
        px(x, y + h + 2, gw, STEPS - y - h - 2, '#cdb8d2');
      }
      bx += w + PIL;
    }
    // 기둥 (위는 까치발 모양으로 넓어짐)
    let col = HL;
    for (let i = 0; i <= 11; i++) {
      px(col - 1, HALL + 4, PIL + 2, STEPS - HALL - 4, '#8a76ac');
      px(col, HALL + 4, PIL, STEPS - HALL - 4, '#f5e3dc');
      px(col, HALL + 4, 2, STEPS - HALL - 4, '#fff6ec');
      px(col + PIL - 2, HALL + 4, 2, STEPS - HALL - 4, '#bfa8c8');
      for (let k = 0; k < 4; k++) px(col - 4 + k, HALL + 1 + k * 2, PIL + 8 - k * 2, 2, k < 2 ? '#fbe9de' : '#dcc4d0');
      px(col - 1, STEPS - 4, PIL + 2, 4, '#c8b2cc');
      col += (i === 5 ? CENTER : BAY) + PIL;
    }

    // ----- 계단 -----
    px(0, STEPS, CW, PLAZA - STEPS, '#c9b6d6');
    for (let i = 0, y = STEPS; y < PLAZA; i++, y += 4) {
      px(0, y, CW, 1, '#f1e0e4'); px(0, y + 1, CW, 1, '#cab8da');
      px(0, y + 2, CW, 2, i % 2 ? '#9486c0' : '#9e90c6');
      for (let x = (i * 7) % 12; x < CW; x += 12) px(x, y + 2, 1, 2, '#7d70ac'); // 돌 이음매
    }
    for (let dy = 0; dy < PLAZA - STEPS; dy++) px(0, STEPS + dy, 34 + dy * 3, 1, 'rgba(108,92,170,0.35)'); // 왼쪽 끝 그늘

    // ----- 광장: 원근감 있는 바둑판 타일 + 왼쪽 아래의 큰 그림자 -----
    const HORIZON = 196;
    const cell = (x, y) => [Math.floor(((x - MID) / (y - HORIZON)) * 4.6), Math.floor(2300 / (y - HORIZON))];
    const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
    const TILE = ['#f3d3cc', '#c4b0d8', '#efc9c6', '#bba8d4'].map(hex), GROUT = hex('#8f80b4');
    const img = g.createImageData(CW, CH - PLAZA);
    for (let y = PLAZA; y < CH; y++) for (let x = 0; x < CW; x++) {
      const [u, v] = cell(x, y);
      const edge = cell(x - 1, y)[0] !== u || cell(x, y - 1)[1] !== v;
      const speck = hash01(x >> 1, y);
      let rgb = edge ? GROUT : TILE[(((u + v) % 2) + 2) % 2 + (hash01(u, v) < 0.35 ? 2 : 0)];
      let k = edge ? 1 : speck < 0.08 ? 0.95 : speck > 0.93 ? 1.04 : 1;
      const shadow = x < (y - 296) * 2.1 + Math.floor(hash01(y >> 2, 7) * 7); // 가장자리는 들쭉날쭉
      const o = ((y - PLAZA) * CW + x) * 4;
      img.data[o] = Math.min(255, rgb[0] * k * (shadow ? 0.7 : 1));
      img.data[o + 1] = Math.min(255, rgb[1] * k * (shadow ? 0.68 : 1));
      img.data[o + 2] = Math.min(255, rgb[2] * k * (shadow ? 0.88 : 1));
      img.data[o + 3] = 255;
    }
    g.putImageData(img, 0, PLAZA);
    px(0, PLAZA, CW, 1, '#7d70ac');
    return c;
  }

  // 반딧불: 그림판 위에서 4px 격자에 맞춰 천천히 떠다님
  const FIREFLIES = Array.from({ length: 14 }, (_, i) => ({ x: 120 + ((i * 457) % 1040), y: 260 + ((i * 193) % 300), p: i * 1.7 }));

  function drawStage(state) {
    drawBackdrop(state.map, state.frame);
  }

  // 무대 배경만 (메뉴 화면 뒤에도 쓴다). frame: 반딧불 같은 움직임용
  function drawBackdrop(mapId, frame) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bgFor(mapId), -BG_PAD, -BG_PAD, BW * BG_PX, BH * BG_PX);
    if (BG_BUILDERS[mapId] && mapId !== 'forest') { ctx.imageSmoothingEnabled = true; return; }
    const t = frame / 60;
    for (const ff of FIREFLIES) {
      const a = 0.5 + 0.5 * Math.sin(t * 2.1 + ff.p);
      if (a < 0.25) continue;
      const x = Math.round((ff.x + Math.sin(t * 0.5 + ff.p) * 30) / BG_PX) * BG_PX;
      const y = Math.round((ff.y + Math.cos(t * 0.7 + ff.p) * 18) / BG_PX) * BG_PX;
      ctx.globalAlpha = a * 0.35; ctx.fillStyle = '#fff3a0';
      ctx.fillRect(x - BG_PX, y, BG_PX * 3, BG_PX); ctx.fillRect(x, y - BG_PX, BG_PX, BG_PX * 3);
      ctx.globalAlpha = a; ctx.fillStyle = '#fffbd6';
      ctx.fillRect(x, y, BG_PX, BG_PX);
    }
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = true;
  }

  // ---------- 궁 컷인: 궁 쓴 캐릭터 머리 뒤에 은은하게 떴다가 스르륵 사라진다 (렌더 전용) ----------
  // 길이: 들어옴 14 + 머묾 20 + 사라짐 30 = 64프레임 ≈ 1.07초
  // w: 그림 너비(px), headY: 얼굴을 놓을 높이(땅에서, 머리 바로 위), face: 그림 안 얼굴 위치(0~1)
  const CUTIN = { in: 14, hold: 20, out: 30, peak: 0.6, cell: 6, w: 400, headY: 235, face: [0.5, 0.36] };
  const CUTIN_H = Math.round(CUTIN.w * 9 / 16);
  const cutinBases = {}; // 경로 → 가장자리를 흐리게 처리한 캔버스 (불러오는 중이면 null)
  const cutinImages = {}; // 경로 → 원본 이미지
  function cutinBase(src) {
    if (src in cutinBases) return cutinBases[src];
    cutinBases[src] = null;
    const img = new Image();
    img.onerror = () => { delete cutinBases[src]; }; // 다음에 다시 시도
    cutinImages[src] = img;
    img.onload = () => {
      const cw = CUTIN.w, ch = CUTIN_H;
      const c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      const x = c.getContext('2d');
      const s = Math.max(cw / img.naturalWidth, ch / img.naturalHeight);
      const iw = img.naturalWidth * s, ih = img.naturalHeight * s;
      x.drawImage(img, (cw - iw) / 2, (ch - ih) / 2, iw, ih);
      // 타원형으로 가장자리를 투명하게: 얼굴 쪽은 남고 바깥은 배경에 녹아든다
      x.globalCompositeOperation = 'destination-in';
      x.translate(cw * CUTIN.face[0], ch * CUTIN.face[1]); x.scale(1, ch / cw);
      const g = x.createRadialGradient(0, 0, cw * 0.12, 0, 0, cw * 0.5);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(0.45, 'rgba(0,0,0,0.65)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.fillRect(-cw, -cw, cw * 2, cw * 2);
      cutinBases[src] = c;
    };
    img.src = src + (window.ASSET_VERSION ? '?v=' + window.ASSET_VERSION : '');
    return null;
  }
  const cutins = [null, null]; // 플레이어별 { layer, t, order, erased, motes }
  function startCutin(f) {
    const src = f && CHARACTERS[f.charId].sprite && CHARACTERS[f.charId].sprite.cutin;
    const base = src && cutinBase(src);
    if (!base) return;
    const layer = document.createElement('canvas');
    layer.width = base.width; layer.height = base.height;
    layer.getContext('2d').drawImage(base, 0, 0);
    // 사라지는 순서: 칸마다 무작위 + 위쪽·바깥쪽이 먼저
    const C = CUTIN.cell, cols = Math.ceil(base.width / C), rows = Math.ceil(base.height / C), order = [];
    for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
      const dx = (q + 0.5) / cols - CUTIN.face[0], dy = ((r + 0.5) / rows - CUTIN.face[1]) * 0.56;
      const edge = Math.min(1, Math.hypot(dx, dy) * 2);
      order.push({ x: q * C, y: r * C, w: Math.max(0, 1 - edge * 1.3), k: Math.random() * 0.6 + (1 - r / rows) * 0.2 + edge * 0.2 });
    }
    order.sort((a, b) => a.k - b.k);
    cutins[f.index] = { layer, t: 0, order, erased: 0, motes: [] };
  }
  function drawCutin(state, k) {
    for (let i = 0; i < 2; i++) {
      const c = cutins[i], f = state.fighters[i];
      if (!c || !f) continue;
      const T = CUTIN.in + CUTIN.hold + CUTIN.out;
      c.t += k;
      let a = CUTIN.peak, rise = 0;
      const ox = Math.round(f.x - CUTIN.w * CUTIN.face[0]), oy = Math.round(sy(CHARACTERS[f.charId].sprite.cutinY || CUTIN.headY) - CUTIN_H * CUTIN.face[1]);
      if (c.t < CUTIN.in) a *= c.t / CUTIN.in;
      else if (c.t > CUTIN.in + CUTIN.hold) {
        const p = Math.min(1, (c.t - CUTIN.in - CUTIN.hold) / CUTIN.out);
        a *= 1 - p * 0.7; rise = p * 10;
        // 잘게 흩어지며 지워지고, 그 자리에서 분홍 입자가 피어오른다
        const lx = c.layer.getContext('2d'), goal = Math.floor(p * c.order.length);
        for (; c.erased < goal; c.erased++) {
          const o = c.order[c.erased];
          lx.clearRect(o.x, o.y, CUTIN.cell, CUTIN.cell);
          if (Math.random() < o.w * 0.12) c.motes.push({
            x: ox + o.x + CUTIN.cell / 2, y: oy + o.y + CUTIN.cell / 2 - rise,
            vx: (Math.random() - 0.5) * 0.5, vy: -0.6 - Math.random() * 1.1,
            size: 4, life: 1, decay: 0.03 + Math.random() * 0.025,
            color: Math.random() < 0.7 ? '#ffb8d6' : '#fff0f6',
          });
        }
      }
      if (c.t < T) {
        ctx.globalAlpha = a;
        ctx.drawImage(c.layer, ox, oy - rise);
      }
      for (const m of c.motes) {
        m.x += m.vx * k; m.y += m.vy * k; m.vy -= 0.02 * k; m.life -= m.decay * k;
        if (m.life <= 0) continue;
        ctx.globalAlpha = m.life * 0.6;
        ctx.fillStyle = m.color;
        ctx.fillRect(Math.round(m.x / 2) * 2, Math.round(m.y / 2) * 2, m.size, m.size);
      }
      ctx.globalAlpha = 1;
      c.motes = c.motes.filter((m) => m.life > 0);
      if (c.t >= T && !c.motes.length) cutins[i] = null;
    }
  }

  // ---------- DONG 인장: 상대 머리 위 칸과 폭발 연출 (렌더 전용) ----------
  const judgements = []; // { x, life, J: ult.seal.judge }
  const judgeAlpha = (p) => Math.min(1, p.life * 2); // 피해가 들어가는 프레임에 바로 나타나고, 천천히 녹아 없어짐
  // 그림: 화면 가운데에 크게, 캐릭터보다 뒤 (싸움은 그대로 보인다)
  function drawJudgeImage(k) {
    for (const p of judgements) {
      p.life -= 0.01 * k; // 약 1.7초
      if (p.life <= 0) continue;
      const J = p.J, img = blastImage(J.src);
      if (!img.complete || !img.naturalWidth) continue;
      ctx.globalAlpha = judgeAlpha(p) * J.alpha;
      ctx.drawImage(img, Math.round((W - J.w) / 2), Math.round((H - J.h) / 2), J.w, J.h);
    }
    ctx.globalAlpha = 1;
    for (let i = judgements.length - 1; i >= 0; i--) if (judgements[i].life <= 0) judgements.splice(i, 1);
  }
  // 빛줄기: 맞은 상대 위에서 수직으로 은은하게 (캐릭터 앞)
  function drawBeams() {
    const ground = sy(0);
    for (const p of judgements) {
      for (const [top, bottom, alpha, color] of [[34, 130, 0.08, '#e8c568'], [20, 80, 0.12, '#ffe9a8'], [8, 30, 0.2, '#ffffff']]) {
        ctx.globalAlpha = alpha * judgeAlpha(p);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(p.x - top / 2, 0); ctx.lineTo(p.x + top / 2, 0);
        ctx.lineTo(p.x + bottom / 2, ground); ctx.lineTo(p.x - bottom / 2, ground);
        ctx.closePath(); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }
  const SEAL = { size: 42, gap: 8 };
  // 대상 머리 위에 인장 n 개를 가운데 정렬했을 때의 왼쪽 위 좌표
  function sealLayout(d, n) {
    const c = CHARACTERS[d.charId], hb = getHurtbox(d);
    const spriteH = (c.sprite ? c.sprite.height : TUNING.body.standHeight) * bodyScale(d);
    const top = isDownish(d) ? hb.y + hb.h : d.y + spriteH * (isCrouching(d) ? 0.68 : 1);
    const left = Math.round(d.x - (n * SEAL.size + (n - 1) * SEAL.gap) / 2), y = Math.round(sy(top) - 90 - (d.strings != null && maxStrings(d.charId) ? 14 : 0));
    return [...Array(n).keys()].map((i) => ({ x: left + i * (SEAL.size + SEAL.gap), y }));
  }
  function drawSealBack(x, y, s) {
    ctx.fillStyle = 'rgba(20,14,4,0.85)';
    ctx.beginPath(); ctx.arc(x + s / 2, y + s / 2, s / 2 + 2, 0, Math.PI * 2); ctx.fill();
  }
  // 깨진 조각: 인장 하나를 3×3 으로 잘라 바깥으로 흩뿌린다
  const shards = []; // { img, u, v, x, y, vx, vy, rot, vr, life }
  function shatterSeals(d, S) {
    const img = blastImage(S.src);
    if (!img.complete || !img.naturalWidth) return;
    const cell = SEAL.size / 3;
    for (const p of sealLayout(d, S.count)) {
      for (let u = 0; u < 3; u++) for (let v = 0; v < 3; v++) {
        shards.push({ img, u, v, x: p.x + (u + 0.5) * cell, y: p.y + (v + 0.5) * cell,
          vx: (u - 1) * 2.4 + (Math.random() - 0.5) * 2.5, vy: (v - 1) * 2 - 2 - Math.random() * 2,
          rot: 0, vr: (Math.random() - 0.5) * 0.3, life: 1 });
      }
      burst(p.x + SEAL.size / 2, p.y + SEAL.size / 2, '#ffe9a8', 6, 5, 3);
    }
  }
  // 상대 머리 위 인장: 맞힐 때마다 하나씩 생긴다 (빈 칸은 그리지 않음). 터지면 조각이 흩어진다
  function drawSeals(state, k) {
    for (const f of state.fighters) {
      const S = CHARACTERS[f.charId].ult.seal;
      if (!S || !f.seals) continue;
      const img = blastImage(S.src);
      if (!img.complete || !img.naturalWidth) continue;
      for (const p of sealLayout(state.fighters[1 - f.index], f.seals)) {
        drawSealBack(p.x, p.y, SEAL.size);
        ctx.drawImage(img, p.x, p.y, SEAL.size, SEAL.size);
      }
    }
    const cell = SEAL.size / 3;
    for (const s of shards) {
      s.x += s.vx * k; s.y += s.vy * k; s.vy += 0.25 * k; s.rot += s.vr * k; s.life -= 0.022 * k;
      if (s.life <= 0) continue;
      const sw = s.img.naturalWidth / 3, sh = s.img.naturalHeight / 3;
      ctx.save();
      ctx.globalAlpha = Math.min(1, s.life * 1.6);
      ctx.translate(s.x, s.y); ctx.rotate(s.rot);
      ctx.drawImage(s.img, s.u * sw, s.v * sh, sw, sh, -cell / 2, -cell / 2, cell, cell);
      ctx.restore();
    }
    for (let i = shards.length - 1; i >= 0; i--) if (shards[i].life <= 0) shards.splice(i, 1);
  }

  // 머리 위 1P / 2P 화살표. 색은 내 캐릭터 파랑, 상대 빨강 (opts.me = 내 자리, 2026-11-29). 글자 1P/2P 는 자리 그대로
  function drawMarker(state, f, opts) {
    const c = CHARACTERS[f.charId];
    // 그림 속 머리 끝: 서 있으면 스프라이트 키, 앉으면 그 68% (앉은 그림에서 잰 값 0.62~0.69), 누워 있으면 피격 판정 위
    const spriteH = (c.sprite ? c.sprite.height : TUNING.body.standHeight) * bodyScale(f);
    const hb = getHurtbox(f);
    const top = isDownish(f) ? hb.y + hb.h : f.y + spriteH * (isCrouching(f) ? 0.68 : 1);
    const color = f.index === ((opts && opts.me) || 0) ? c.colors.p1 : c.colors.p2;
    const x = Math.round(f.x), y = Math.round(sy(top) - 18 - Math.abs(Math.sin(state.frame / 12)) * 5);
    const P = 3; // 픽셀 한 칸
    ctx.fillStyle = '#000'; // 아래를 향한 계단식 삼각형 (검은 테두리)
    for (let r = 0; r < 6; r++) ctx.fillRect(x - (6 - r) * P - P, y + r * P - P, (6 - r) * 2 * P + 2 * P, P * 2);
    ctx.fillStyle = color;
    for (let r = 0; r < 5; r++) ctx.fillRect(x - (5 - r) * P, y + r * P, (5 - r) * 2 * P, P);
    ctx.font = font(15, 'big');
    ctx.textAlign = 'center';
    pixelText(f.index === 0 ? '1P' : '2P', x, y - 8, color, 2);
    drawStrings(f, x, Math.round(sy(top) - 58));
  }

  // LEE: 남은 기타 줄. 머리 위(1P/2P 글자 위)에 작은 칸 6개, 남은 만큼 밝게. 0줄이면 빨간 테두리
  const PIP = { w: 6, h: 10, gap: 3 };
  function drawStrings(f, x, y) {
    const max = maxStrings(f.charId);
    if (!max) return;
    const left = Math.round(x - (max * PIP.w + (max - 1) * PIP.gap) / 2);
    for (let i = 0; i < max; i++) {
      const px = left + i * (PIP.w + PIP.gap);
      ctx.fillStyle = f.strings ? '#000' : '#ff3b3b';
      ctx.fillRect(px - 2, y - 2, PIP.w + 4, PIP.h + 4);
      ctx.fillStyle = i < f.strings ? '#ffe9a8' : '#3a3f4e';
      ctx.fillRect(px, y, PIP.w, PIP.h);
    }
  }

  function rect(x, y, w, h) { ctx.fillRect(x, sy(y + h), w, h); }

  function drawFighter(state, f) {
    const c = CHARACTERS[f.charId];
    const ult = f.ultTimer > 0;
    const base = ult ? c.colors.ult : f.index === 0 ? c.colors.p1 : c.colors.p2;
    const hb = getHurtbox(f);
    const blink = f.invuln > 0 && f.st !== 'ultStart' && (state.frame >> 2) % 2 === 0; // 궁 변신 중엔 깜빡이지 않음 (모션이 가려짐)

    ctx.save();
    ctx.globalAlpha = blink ? 0.4 : 1;

    // 그림자
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(f.x, GY + 4, (hb.w / 2 + 10) * Math.max(0.4, 1 - f.y / 300), 6, 0, 0, Math.PI * 2);
    ctx.fill();

    if (drawSprite(state, f)) { ctx.restore(); return; }

    let bodyColor = base;
    if (f.st === 'hitstun' && f.sf < 4) bodyColor = '#ffffff';
    if (f.st === 'ultStart') bodyColor = (state.frame >> 1) % 2 ? '#ffd0a0' : COLORS.ult;

    if (f.st === 'thrown') {
      // 들려 있는 모습
      ctx.fillStyle = bodyColor;
      const lift = 40 + Math.sin(Math.min(1, f.sf / 30) * Math.PI) * 50;
      ctx.fillRect(f.x - 75, sy(lift + 50), 150, 50);
      ctx.restore();
      return;
    }

    if (isDownish(f)) {
      ctx.fillStyle = shade(bodyColor, -0.25);
      rect(hb.x, 0, hb.w, hb.h);
      ctx.fillStyle = shade(bodyColor, -0.1);
      rect(f.x + (f.facing > 0 ? -hb.w / 2 : hb.w / 2 - 34), 0, 34, hb.h); // 머리 쪽
      ctx.restore();
      return;
    }

    if (f.st === 'knockdown') {
      ctx.translate(f.x, sy(f.y + hb.h / 2));
      ctx.rotate(-f.facing * Math.min(1.3, f.sf * 0.08));
      ctx.fillStyle = bodyColor;
      ctx.fillRect(-hb.w / 2, -hb.h / 2, hb.w, hb.h);
      ctx.restore();
      return;
    }

    // 몸통 + 머리
    const head = Math.min(36, hb.h * 0.25);
    ctx.fillStyle = shade(bodyColor, -0.15);
    rect(hb.x, hb.y, hb.w, hb.h - head);
    ctx.fillStyle = bodyColor;
    rect(hb.x + hb.w * 0.15, hb.y + hb.h - head, hb.w * 0.7, head);
    ctx.shadowBlur = 0;
    // 눈 (바라보는 방향)
    ctx.fillStyle = '#ffffff';
    rect(f.x + f.facing * hb.w * 0.18 - 4, hb.y + hb.h - head * 0.45, 8, 6);

    drawLimbs(state, f, hb);

    // 가드 막
    if (f.st === 'guard' || f.st === 'blockstun') {
      const gx = f.x + f.facing * (hb.w / 2 + 8);
      ctx.fillStyle = f.st === 'blockstun' ? 'rgba(160,250,255,0.85)' : 'rgba(94,231,255,0.55)';
      rect(gx - 4, hb.y + 10, 8, hb.h - 20);
    }
    ctx.restore();
  }

  function drawLimbs(state, f, hb) {
    if (f.st === 'throw') {
      ctx.fillStyle = COLORS.grab;
      rect(f.facing > 0 ? f.x : f.x - 60, 100, 60, 14);
      return;
    }
    if (f.st !== 'attack' && f.st !== 'airAttack') return;
    const m = getMove(f, f.move);
    const end = m.startup + m.active;
    let k; // 팔/다리가 얼마나 뻗었는지 0~1
    if (f.sf < m.startup) k = 0.25 + 0.35 * (f.sf / m.startup);
    else if (f.sf < end) k = 1;
    else k = Math.max(0.2, 1 - (f.sf - end) / 12);
    const active = f.sf >= m.startup && f.sf < end;
    const len = m.reach * k;
    const x0 = f.facing > 0 ? f.x : f.x - len;
    const midY = f.y + (m.hitY[0] + m.hitY[1]) / 2;

    if (m.category === 'grab') {
      ctx.fillStyle = active ? COLORS.grab : 'rgba(255,214,10,0.55)';
      rect(x0, f.y + 95, len, 10);
      rect(x0, f.y + 120, len, 10);
    } else if (m.category === 'skill') {
      ctx.fillStyle = active ? '#ffffff' : 'rgba(255,255,255,0.4)';
      const sx = f.x + f.facing * (hb.w / 2 - 6);
      rect(sx - 10, f.y + 90, 20, 50);
      if (active && !f.moveHit) {
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        for (let i = 1; i <= 3; i++) rect(f.x - f.facing * (hb.w / 2 + i * 14) - 5, f.y + 40 + i * 20, 10, 60);
      }
    } else {
      const thick = m.category === 'kick' ? 18 : 14;
      ctx.fillStyle = active ? '#ffe2a8' : shade(f.ultTimer > 0 ? '#e5484d' : '#cfd6e6', -0.1);
      rect(x0, midY - thick / 2, len, thick);
      if (active) {
        ctx.fillStyle = '#ffffff';
        rect(f.facing > 0 ? f.x + len - 12 : f.x - len, midY - thick / 2 - 2, 12, thick + 4);
      }
    }
  }

  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const f = amt < 0 ? 0 : 255, t = Math.abs(amt);
    r = Math.round(r + (f - r) * t); g = Math.round(g + (f - g) * t); b = Math.round(b + (f - b) * t);
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  // 처형 가능 표시 (롤처럼): 상대가 처형 궁(GYU)을 가졌으면 내 체력바의 처형선(threshold) 위치에 금을 긋고,
  // 체력이 그 아래로 내려가면(sim.js canExecute 와 같은 조건) 남은 체력이 붉게 깜빡이고 처형선 위에 해골이 뜬다.
  // 상대 궁이 찼으면 해골이 깜빡여 "지금 처형당할 수 있음"을 알린다
  const SKULL = ['.XXXXX.', 'XXXXXXX', 'X..X..X', 'XXXXXXX', '.XX.XX.', '.X.X.X.'];
  function drawExecuteMark(state, f, x, top, barW, barH, left) {
    const opp = state.fighters[1 - f.index];
    const E = CHARACTERS[opp.charId].ult.execute;
    if (!E) return;
    const lx = left ? x + barW - Math.round(barW * E.threshold) : x + Math.round(barW * E.threshold);
    const inRange = canExecute(opp, f);
    if (inRange) { // 남은 체력 붉게 깜빡임
      const w = Math.round(barW * Math.max(0, f.hp) / f.maxHp);
      ctx.fillStyle = 'rgba(255,40,40,' + (0.25 + 0.25 * Math.sin(state.frame * 0.25)) + ')';
      ctx.fillRect(left ? x + barW - w : x, top, w, barH);
    }
    ctx.fillStyle = '#000'; ctx.fillRect(lx - 3, top - 4, 6, barH + 8); // 처형선
    ctx.fillStyle = inRange ? '#ff3b30' : '#e8e8f0'; ctx.fillRect(lx - 1, top - 2, 2, barH + 4);
    if (!inRange) return;
    const ready = canUseUlt(opp), P = 3, sw = 7 * P, sh = 6 * P;
    if (ready && (state.frame >> 3) % 2) return; // 상대 궁이 찼으면 깜빡임
    const sx = Math.round(lx - sw / 2), sy = top - sh - 6;
    ctx.fillStyle = '#000';
    SKULL.forEach((row, r) => { for (let c = 0; c < 7; c++) if (row[c] === 'X') ctx.fillRect(sx + c * P - 2, sy + r * P - 2, P + 4, P + 4); });
    ctx.fillStyle = ready ? '#ff3b30' : '#f4f4f8';
    SKULL.forEach((row, r) => { for (let c = 0; c < 7; c++) if (row[c] === 'X') ctx.fillRect(sx + c * P, sy + r * P, P, P); });
  }

  const HUD_LIFT = 170, HUD_DROP = 70; // 처형 시네마 바가 내려올 때 위 HUD 는 위로, 아래 도움말은 아래로 걷힘 (px)
  function drawHud(state, opts) {
    const fs = state.fighters;
    const lift = execBar(state);
    ctx.save();
    if (lift) ctx.translate(0, -HUD_LIFT * lift);
    const barW = 500, barH = 26, top = 30;
    ctx.font = font(24);
    for (const f of fs) {
      const c = CHARACTERS[f.charId];
      const left = f.index === 0;
      const x = left ? 40 : W - 40 - barW;
      const ratio = Math.max(0, f.hp) / f.maxHp;
      fx.lagHp[f.index] += (f.hp - fx.lagHp[f.index]) * 0.08;
      if (fx.lagHp[f.index] < f.hp) fx.lagHp[f.index] = f.hp;
      const lag = Math.max(0, fx.lagHp[f.index]) / f.maxHp;

      pixelFrame(x, top, barW, barH, 3);
      const fill = (r, color) => {
        const w = Math.round(barW * r);
        const fx0 = left ? x + barW - w : x;
        ctx.fillStyle = color; ctx.fillRect(fx0, top, w, barH);
        return [fx0, w];
      };
      fill(lag, COLORS.hpLag);
      const [hx, hw] = fill(ratio, ratio < 0.25 ? COLORS.hpLow : COLORS.hp);
      if (hw > 0) { // 오락실 바 광택: 위 밝은 줄, 아래 어두운 줄
        ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(hx, top + 3, hw, 3);
        ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.fillRect(hx, top + barH - 6, hw, 6);
        // 비스듬한 광택 줄무늬 (살짝, 2026-11-29)
        ctx.save(); ctx.beginPath(); ctx.rect(hx, top, hw, barH); ctx.clip();
        ctx.fillStyle = 'rgba(255,255,255,0.09)';
        for (let sx = x - barH; sx < x + barW; sx += 22) { ctx.beginPath(); ctx.moveTo(sx, top + barH); ctx.lineTo(sx + 8, top + barH); ctx.lineTo(sx + 8 + barH, top); ctx.lineTo(sx + barH, top); ctx.fill(); }
        ctx.restore();
        // 줄어드는 쪽 끝 밝은 테두리
        ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.fillRect(left ? hx : hx + hw - 3, top, 3, barH);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.3)'; // 눈금
      for (let i = 1; i < 10; i++) ctx.fillRect(x + Math.round((barW * i) / 10) - 1, top + barH - 9, 3, 9);
      drawExecuteMark(state, f, x, top, barW, barH, left);
      // 타이머 쪽 끝 금색 마름모 장식 (테 위에 걸침)
      { const ex = left ? x + barW + 9 : x - 9, ey = top + barH / 2, P = 3;
        ctx.fillStyle = '#000'; for (let r = -4; r <= 4; r++) ctx.fillRect(ex - (5 - Math.abs(r)) * P, ey + r * P - 1, (5 - Math.abs(r)) * 2 * P, P + 2);
        for (let r = -3; r <= 3; r++) { ctx.fillStyle = r < 0 ? '#ffe680' : '#ffd60a'; ctx.fillRect(ex - (4 - Math.abs(r)) * P, ey + r * P, (4 - Math.abs(r)) * 2 * P, P); }
        ctx.fillStyle = '#c0392b'; ctx.fillRect(ex - P, ey - P, 2 * P, 2 * P); }

      ctx.font = font(24);
      ctx.textAlign = left ? 'left' : 'right';
      pixelText(nameOf(opts, f.index) === c.name ? c.name : nameOf(opts, f.index) + '  ' + c.name, left ? x : x + barW, top + barH + 36, COLORS.text, 2);

      // 궁 게이지 (궁 중에는 남은 시간)
      const pipY = top + barH + 50, gW = 180, gH = 14;
      const gx = left ? x : x + barW - gW;
      if (c.ult.type === 'none') { // 궁 없음 (KWON): 빈 게이지 칸 대신 표시만
        ctx.textAlign = left ? 'left' : 'right';
        ctx.font = font(15, 'big');
        pixelText('NO ULT', left ? x : x + barW, pipY + 13, COLORS.dim, 2);
      } else if (c.ult.type === 'cleanse') { // 정화형 (OMEN): 게이지 대신 상태 글자
        ctx.textAlign = left ? 'left' : 'right';
        ctx.font = font(15, 'big');
        const tx = left ? x : x + barW;
        if (f.ultUsed) pixelText(c.ult.name + ' 사용함', tx, pipY + 13, COLORS.dim, 2);
        else if (canUseUlt(f)) pixelText(c.ult.name + ' READY', tx, pipY + 13, (state.frame >> 3) % 2 ? c.ult.fxColor : '#e9d5ff', 2);
        else pixelText(c.ult.name + ' · 체력 ' + Math.round(c.ult.threshold * 100) + '% 이하', tx, pipY + 13, COLORS.dim, 2);
      } else {
      const ultOn = f.ultTimer > 0;
      const gRatio = ultOn ? f.ultTimer / c.ult.duration : f.gauge / TUNING.ultGauge.max;
      const full = !ultOn && canUseUlt(f);
      pixelFrame(gx, pipY, gW, gH, 2);
      ctx.fillStyle = ultOn ? COLORS.ult : full ? ((state.frame >> 3) % 2 ? COLORS.ult : '#ffd0a0') : COLORS.gauge;
      ctx.fillRect(left ? gx : gx + gW * (1 - gRatio), pipY, gW * gRatio, gH);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      for (let i = 1; i < 10; i++) ctx.fillRect(Math.round(gx + (gW * i) / 10) - 1, pipY, 2, gH);
      // 궁 상태
      ctx.textAlign = left ? 'left' : 'right';
      const infoX = left ? gx + gW + 14 : gx - 14;
      ctx.font = font(15, 'big');
      if (f.ultTimer > 0) {
        const locked = state.mode === 'practice' && state.ultLock && state.ultLock[f.index];
        pixelText(c.ult.name + ' ' + (locked ? '고정' : (f.ultTimer / 60).toFixed(1) + 's'), infoX, pipY + 13, COLORS.ult, 2);
      } else if (canUseUlt(f)) {
        pixelText('ULT READY (' + c.ult.key + ')', infoX, pipY + 13, (state.frame >> 3) % 2 ? COLORS.ult : '#ffd0a0', 2);
      }
      }
      if (c.skill) {
        const cd = f.skillCd ? ' ' + Math.ceil(f.skillCd / 60) + 's' : ' OK';
        pixelText(c.skill.key + ' ' + c.skill.name + cd, left ? x : x + barW, pipY + 40, f.skillCd ? COLORS.dim : COLORS.skill, 2);
      }

      // 라운드 승리 표시
      if (state.mode === 'match') {
        for (let i = 0; i < TUNING.roundsToWin; i++) {
          const cx = left ? x + barW - 14 - i * 24 : x + 14 + i * 24;
          ctx.fillStyle = '#000'; ctx.fillRect(cx - 9, top + barH + 16, 18, 18);
          ctx.fillStyle = state.wins[f.index] > i ? '#ffd60a' : '#2a2f40'; ctx.fillRect(cx - 6, top + barH + 19, 12, 12);
        }
      }

      // 콤보 카운터 (상대가 받은 연속타)
      const opp = fs[1 - f.index];
      if (opp.comboTaken > fx.comboSeen[f.index]) fx.comboPop[f.index] = 1;
      fx.comboSeen[f.index] = opp.comboTaken;
      if (opp.comboTaken >= 2) {
        const ax = left ? 40 : W - 40, sc = 1 + 0.5 * fx.comboPop[f.index];
        ctx.save();
        ctx.translate(ax, 370); ctx.scale(sc, sc);
        ctx.textAlign = left ? 'left' : 'right';
        ctx.font = font(75, 'big');
        const num = String(opp.comboTaken);
        const nw = ctx.measureText(num).width + 5;
        heavyText(num, left ? 0 : -5, 0, '#ffd60a', '#c0392b', 5, 6);
        ctx.font = font(36, 'bold');
        heavyText('HIT', left ? nw + 12 : -nw - 12 - 3, 0, '#ffffff', '#8b93a8', 3, 4);
        ctx.restore();
      }
      ctx.font = font(24);
    }

    // 타이머
    ctx.textAlign = 'center';
    ctx.fillStyle = COLORS.text;
    ctx.font = font(45, 'big');
    heavyText(state.mode === 'match' ? String(Math.ceil(state.timer / 60)) : '∞', W / 2 - 2, 68, COLORS.text, '#4a5578', 4, 4);
    ctx.font = font(15, 'big');
    ctx.fillStyle = COLORS.dim;
    pixelText(state.mode === 'match' ? 'MATCH · ROUND ' + state.round : 'PRACTICE', W / 2, 90, '#cfe8c8', 2);

    ctx.restore();
    ctx.save();
    if (lift) ctx.translate(0, HUD_DROP * lift);
    // 아래 도움말
    ctx.font = font(12, 'body');
    ctx.fillStyle = COLORS.dim;
    pixelText('A/D 이동  W·Space 점프  S 앉기  J 펀치  K 가드  L 대시(뒤+L 백대시)  I 궁  J+K 잡기  S→J 발차기', W / 2, H - 42, '#d9c9a8', 1);
    if (opts.dummy) pixelText('더미 [' + opts.dummy.mode + '] ' + DUMMY_MODES[opts.dummy.mode] + '   ·   1~5 더미 모드   U 궁 고정(Shift+U 더미)   R 리셋   M 연습/매치 전환   ` 디버그   Esc 메뉴', W / 2, H - 20, '#d9c9a8', 1);
    else if (opts.hint) pixelText(opts.hint, W / 2, H - 20, '#d9c9a8', 1);
    ctx.restore();
  }

  const nameOf = (opts, i) => (opts.names ? opts.names[i] : i === 0 ? 'P1' : 'DUMMY');

  function drawBanner(state, opts) {
    let text = null, sub = null, color = '#ffffff', deep = '#c0392b'; // deep: 아래쪽 입체감 색
    if (state.mode === 'match') {
      if (state.phase === 'intro') text = state.phaseTimer > 35 ? 'ROUND ' + state.round : 'FIGHT!';
      else if (state.phase === 'fight' && state.timer > TUNING.roundTime * 60 - 30) text = 'FIGHT!';
      else {
        const r = resultBanner(state, opts.me || 0);
        if (r) ({ text, sub, color, deep } = r);
        if (state.phase === 'matchEnd') sub = opts.matchEndHint || 'R: 다시 시작   M: 연습 모드';
      }
    }
    if (!text) return;
    ctx.textAlign = 'center';
    ctx.font = font(90, 'big');
    heavyText(text, W / 2 - 3, 330, color, deep, 6, 8); // 굵게: 가로로 겹쳐 찍은 만큼 가운데 맞춤
    if (sub) {
      ctx.font = font(30, 'big');
      pixelText(sub, W / 2, 384, '#ffffff', 3);
    }
  }

  function drawDebug(state, opts) {
    ctx.save();
    ctx.lineWidth = 2;
    for (const f of state.fighters) {
      const hb = getHurtbox(f);
      ctx.strokeStyle = COLORS.hurt; ctx.fillStyle = 'rgba(61,139,253,0.18)';
      ctx.fillRect(hb.x, sy(hb.y + hb.h), hb.w, hb.h);
      ctx.strokeRect(hb.x, sy(hb.y + hb.h), hb.w, hb.h);
      const a = getActiveHitbox(f);
      if (a) {
        const isGrab = a.move.category === 'grab';
        ctx.strokeStyle = isGrab ? COLORS.grab : COLORS.hit;
        ctx.fillStyle = isGrab ? 'rgba(255,214,10,0.25)' : 'rgba(255,59,59,0.3)';
        const r = a.rect;
        ctx.fillRect(r.x, sy(r.y + r.h), r.w, r.h);
        ctx.strokeRect(r.x, sy(r.y + r.h), r.w, r.h);
      }
      ctx.strokeStyle = '#ffffff';
      ctx.beginPath(); ctx.moveTo(f.x, sy(f.y) - 6); ctx.lineTo(f.x, sy(f.y) + 6); ctx.stroke();
    }

    // 기준선: 상단(100~150) / 하단(0~50)
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = 'rgba(255,59,59,0.25)';
    for (const y of [50, 100, 150]) { ctx.beginPath(); ctx.moveTo(0, sy(y)); ctx.lineTo(W, sy(y)); ctx.stroke(); }
    ctx.setLineDash([]);

    ctx.font = '12px ui-monospace, Menlo, monospace';
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(10, 130, 330, 190); ctx.fillRect(W - 340, 130, 330, 190);
    for (const f of state.fighters) {
      const x = f.index === 0 ? 20 : W - 330;
      const p = f.prev;
      const keys = [['←', p.left], ['→', p.right], ['W', p.jump], ['S', p.crouch], ['J', p.attack], ['K', p.guard], ['L', p.ult]]
        .map(([k, v]) => (v ? k : '·')).join(' ');
      const lines = [
        (f.index === 0 ? 'P1' : 'P2') + ' ' + f.charId,
        'state  ' + f.st + (f.move ? ' / ' + f.move : '') + '  f' + f.sf,
        'stun ' + f.stun + '  invuln ' + f.invuln + '  hitstop ' + state.hitstop,
        'pos ' + f.x.toFixed(1) + ', ' + f.y.toFixed(1) + '  face ' + (f.facing > 0 ? '→' : '←'),
        'input  ' + keys,
        'gauge ' + f.gauge + '/' + TUNING.ultGauge.max + '  scale ' + bodyScale(f).toFixed(2) + '  dmgTaken ×' + defenseMul(f).toFixed(2),
        'ult ' + (f.ultTimer > 0 ? 'ON ' + f.ultTimer : canUseUlt(f) ? 'READY' : 'no'),
        'combo taken ' + f.comboTaken + '  dashCd ' + f.dashCd,
      ];
      lines.forEach((l, i) => { ctx.fillStyle = i === 0 ? '#ffd60a' : '#d8deea'; ctx.textAlign = 'left'; ctx.fillText(l, x, 150 + i * 20); });
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = '#7CFC9A';
    ctx.fillText('FPS ' + opts.fps + '  frame ' + state.frame, 10, H - 70);
    ctx.restore();
  }

  let lastDraw = 0, lastState = null; // lastState: consume 에서 이벤트 주인(캐릭터)을 찾을 때 쓴다
  function draw(state, opts) {
    lastState = state;
    const now = performance.now();
    const k = lastDraw ? Math.min(3, (now - lastDraw) / (1000 / 60)) : 1;
    lastDraw = now;
    updateFx(k);
    recordTrails(state);
    ctx.save();
    execRumble(state);
    if (fx.shake || fx.kickX) ctx.translate((Math.random() - 0.5) * fx.shake + fx.kickX, (Math.random() - 0.5) * fx.shake);
    if (fx.zoom.amt) { // 강타 순간 맞은 지점으로 살짝 줌
      const z = 1 + fx.zoom.amt;
      ctx.translate(fx.zoom.x, fx.zoom.y); ctx.scale(z, z); ctx.translate(-fx.zoom.x, -fx.zoom.y);
    }
    drawStage(state);
    drawCutin(state, k);
    drawJudgeImage(k);
    // 던져지는 쪽은 맨 위 (던지기 그림에서 상대를 지운 자리를 덮는다), 공격 중인 쪽은 그 아래
    // 예외: LEE 가 던질 때는 던져지는 쪽이 아래 (휘두르는 기타가 상대 몸 위로 보이게, 인수인계 문서)
    const layer = (f) => (f.st === 'thrown' ? (maxStrings(state.fighters[1 - f.index].charId) ? -1 : 2) : f.st === 'attack' || f.st === 'airAttack' ? 1 : 0);
    const order = [...state.fighters].sort((a, b) => layer(a) - layer(b));
    // 처형 폭발은 당한 쪽 위, 처형한 쪽 아래 (폭발이 커도 이긴 쪽은 보이게)
    const victim = state.execution && state.fighters[1 - state.execution.who];
    if (victim) order.sort((a, b) => (b === victim) - (a === victim));
    for (const f of order) { drawFighter(state, f); if (f === victim) drawExecBlast(state); }
    drawExecWorld(state);
    drawWaves(state, opts);
    drawShots(state, opts);
    drawBolts(state);
    drawBeams();
    for (const f of state.fighters) drawMarker(state, f, opts);
    drawSeals(state, k);
    for (const p of fx.particles) {
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      if (p.streak) { // 진행 방향으로 늘어난 줄기
        ctx.save();
        ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(p.vy, p.vx));
        ctx.fillRect(-Math.hypot(p.vx, p.vy) * 1.6, -p.size / 2, Math.hypot(p.vx, p.vy) * 1.6, p.size);
        ctx.restore();
      } else ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;
    drawSparks();
    ctx.globalAlpha = 1;
    if (opts.debug) drawDebug(state, opts);

    ctx.textAlign = 'center';
    for (const t of fx.texts) {
      const px = Math.max(12, Math.round(t.size / 12) * 12);
      const sc = t.pop ? 1 + 0.8 * Math.max(0, 1 - t.age / 6) : 1;
      ctx.globalAlpha = Math.min(1, t.life / (t.max * 0.4));
      ctx.font = font(px);
      ctx.save();
      ctx.translate(t.x, t.y); ctx.scale(sc, sc);
      pixelText(t.text, 0, 0, t.color, Math.max(2, Math.round(px / 12)));
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    if (fx.flash.a > 0) {
      ctx.globalAlpha = fx.flash.a;
      ctx.fillStyle = fx.flash.color;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
    if (opts.noHud) return; // 조작법 예시 창: 무대 위 동작만
    drawHud(state, opts);
    drawBanner(state, opts);
    drawExecOverlay(state);
    drawHackBanner(state); // OMEN 해킹: 승패 결과처럼 큰 글자 (지지직 효과가 이것까지 찢도록 먼저 그림)
    drawGlitch(state); // OMEN 해킹: HUD 까지 포함한 화면 전체가 지지직
  }

  // 조작법 예시: 무대의 view 구역 {x, y, w} (게임 좌표, 화면 y) 을 화면의 rect 창에 잘라 확대해 그린다
  function drawDemo(state, rect, view) {
    const k = rect.w / view.w;
    ctx.save();
    ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.w, rect.h); ctx.clip();
    ctx.translate(rect.x, rect.y); ctx.scale(k, k); ctx.translate(-view.x, -view.y);
    draw(state, { noHud: true, me: 0 });
    ctx.restore();
  }

  // 해킹 중 가운데 큰 글자: 'HACKED' 한 단어. 가로로 찢어진 조각이 제각각 밀리고, 색이 갈라지고, 가끔 글자가 깨진다
  const HACK_WORD = 'HACKED', HACK_BROKEN = ['#', '4', '?', '0', '%', '/'];
  function drawHackBanner(state) {
    const g = state.fighters.find((f) => f.st === 'glitch');
    if (!g) return;
    const R = Math.random;
    let word = HACK_WORD;
    if (R() < 0.18) { const k = Math.floor(R() * word.length); word = word.slice(0, k) + HACK_BROKEN[Math.floor(R() * HACK_BROKEN.length)] + word.slice(k + 1); }
    const cx = W / 2 - 3, base = 340, top = base - 92, bottom = base + 14, strips = 7, sh = (bottom - top) / strips;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = font(120, 'big');
    for (let k = 0; k < strips; k++) {
      const torn = R() < 0.45;
      const dx = torn ? (R() - 0.5) * 70 : (R() - 0.5) * 4;
      ctx.save();
      ctx.beginPath(); ctx.rect(0, top + k * sh, W, sh + 0.5); ctx.clip();
      ctx.globalAlpha = 0.6;
      heavyText(word, cx + dx - 9, base, '#22d3ee', '#0e7490', 7, 9); // 청록·분홍으로 갈라진 잔상
      heavyText(word, cx + dx + 9, base, '#f0abfc', '#86198f', 7, 9);
      ctx.globalAlpha = R() < 0.08 ? 0.25 : 1;
      heavyText(word, cx + dx, base, '#ff3b5c', '#3b0010', 7, 9);
      ctx.restore();
    }
    ctx.restore();
  }

  // ---------- OMEN 해킹 화면 오류 ----------
  // 해킹(glitch 상태) 동안: 화면 띠가 옆으로 찢어지고, 색 블록·주사선·깨진 글자가 튀고, 가끔 화면 색이 반전된다.
  // 시작과 끝이 가장 세고 가운데는 조금 약함. 그리는 쪽 연출이라 Math.random 을 써도 된다 (sim 과 무관)
  const glitchFx = { invert: 0 };
  function drawGlitch(state) {
    const g = state.fighters.find((f) => f.st === 'glitch');
    if (!g && glitchFx.invert <= 0) return;
    const R = Math.random, cw = canvas.width, ch = canvas.height, k = cw / W;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (g) {
      const L = CHARACTERS[g.charId].ult.glitchFrames || 60, t = Math.min(1, g.sf / L);
      const I = 0.55 + 0.45 * Math.abs(Math.cos(Math.PI * t)) + (R() < 0.12 ? 0.6 : 0); // 처음·끝이 세고, 가끔 확 튐
      // 1) 가로 띠가 옆으로 찢어짐 (HUD 쪽도 일부러 섞음)
      const n = 3 + Math.floor(R() * 9 * I);
      for (let i = 0; i < n; i++) {
        const y = R() < 0.3 ? R() * ch * 0.2 : R() * ch, h = 2 + R() * ch * 0.05 * I;
        const dx = (R() - 0.5) * cw * 0.08 * I;
        ctx.drawImage(canvas, 0, y, cw, h, dx, y, cw, h);
      }
      // 2) 색 블록
      ctx.globalCompositeOperation = 'screen';
      const cols = ['#a855f7', '#22d3ee', '#f0abfc', '#4ade80'];
      for (let i = 0; i < Math.floor(4 * I); i++) {
        ctx.globalAlpha = 0.2 + R() * 0.3;
        ctx.fillStyle = cols[Math.floor(R() * cols.length)];
        ctx.fillRect(R() * cw, R() * ch, (20 + R() * 160) * k, (3 + R() * 14) * k);
      }
      ctx.globalCompositeOperation = 'source-over';
      // 3) 주사선
      ctx.globalAlpha = 0.16 * I;
      ctx.fillStyle = '#000';
      const step = Math.max(2, Math.round(3 * k));
      for (let y = (state.frame % 2) * step / 2; y < ch; y += step * 2) ctx.fillRect(0, y, cw, Math.max(1, step / 2));
      ctx.globalAlpha = 1;
      if (R() < 0.06 * I) glitchFx.invert = Math.max(glitchFx.invert, 1);
    }
    // 4) 화면 색 반전 (시작·끝·가끔)
    if (glitchFx.invert > 0) {
      glitchFx.invert--;
      ctx.globalCompositeOperation = 'difference';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cw, ch);
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.restore();
  }

  // 화면 전환의 검은 화면 동안: 이 캐릭터들의 그림·영상 중 아직 안 받은 것(실패한 것 포함)을 받기 시작하고,
  // 다 끝났는지 알려 주는 함수를 돌려준다 (또 실패해도 '끝남').
  // menu: true 면 메뉴에 쓰는 대기 컷만 (컷인·처형 영상·나머지 동작은 대전에 들어갈 때)
  function preload(charIds, { menu = false } = {}) {
    const waits = [];
    for (const id of charIds) {
      const c = CHARACTERS[id], set = sprites[c.sprite.set] || {};
      if (menu) { if (set.idle) waits.push(wantSprite(set.idle)); continue; }
      for (const s of Object.values(set)) waits.push(wantSprite(s));
      const cutin = c.sprite.cutin;
      if (cutin) { cutinBase(cutin); waits.push(() => !!cutinBases[cutin] || !cutinImages[cutin] || cutinImages[cutin].complete); }
      const v = c.ult && c.ult.execute && execVideos[c.ult.execute.videoSrc];
      if (v) { wantVideo(v); waits.push(() => v.readyState >= 2 || !!v.error); }
      const seal = c.ult && c.ult.seal;
      if (seal) for (const src of [seal.src, seal.judge.src]) { const img = blastImage(src); waits.push(() => img.complete); }
      const ex = c.ult && c.ult.execute && c.ult.execute.explosion;
      if (ex) { const img = blastImage(ex.src); waits.push(() => img.complete); }
    }
    return () => waits.every((done) => done());
  }

  // 새 대전을 시작할 때 이전 판의 연출(파티클·체력 잔상·잔상 등)을 지운다
  function reset() {
    stopExecVideo(); // 처형 영상 도중에 나가도 소리가 남지 않게
    fx.particles = []; fx.texts = []; fx.sparks = [];
    fx.shake = 0; fx.kickX = 0; fx.slow = 0;
    fx.flash = { a: 0, color: '#fff' }; fx.zoom = { amt: 0, x: 0, y: 0 };
    fx.lagHp = [TUNING.maxHp, TUNING.maxHp]; fx.comboSeen = [0, 0]; fx.comboPop = [0, 0];
    trails[0].length = 0; trails[1].length = 0;
    judgements.length = 0; shards.length = 0;
  }

  // KO 슬로모션 동안 시뮬레이션 진행 속도 배율
  function timeScale() { return fx.slow > 0 ? 0.3 : 1; }

  // 메뉴 화면(src/ui.js)이 같은 픽셀 스타일로 그리도록 도구를 빌려준다
    const kit = { ctx, W, H, GY, font, pixelText, heavyText, pixelFrame, sprites, spriteImage, drawBackdrop,
    byDelays, transformCut, drawDemo, untransform: { cuts: UNTRANSFORM_CUTS, frames: UNTRANSFORM_FRAMES } };

  return { draw, consume, timeScale, reset, kit, stopVideo: stopExecVideo, execBar, preload, setMuted };
}
