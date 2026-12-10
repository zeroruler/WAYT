'use strict';
// 캐릭터 정의. 기본 기술은 모두 동일(TUNING.moves), 개성은 skill(선택) / ult / passive(선택) 에만.
// 궁 게이지가 차는 양은 모든 캐릭터 공통 (TUNING.ultGauge, sim.js). 캐릭터마다 다른 것은 필요한 양 ult.gauge (없으면 100)
// JIN 은 스킬·패시브 없음 (2026-11-28 숄더 태클·펌핑 제거). 궁 I, 대시 L.
// 훅(모두 선택):
//   passive.onHit(f), passive.onBlock(f), passive.damageTakenMul(f), passive.scale(f)
//   ult.canUse(f)  (게이지 가득 외에 추가 조건이 있을 때만), ult.onStart(f)
//   ult.reachMul: 궁 중 공격 사거리 배율 (잡기 제외)
//   ult.moves: { 기술: { 바꿀 값 } }  궁 중에만 그 기술의 판정 등을 덮어씀 (궁 외형 그림에 맞출 때, reachMul 보다 우선)
//   moves: { 기술: { 바꿀 값 } }  캐릭터 고유 기술 수치 (항상 적용. 예: SOO 빠른 펀치)
// 훅 안에서 f(파이터 상태)만 바꾸고 난수/시간은 쓰지 않는다 (결정론).
const CHARACTERS = {
  JIN: {
    name: 'JIN',
    title: '브루저',
    // 스탯: attack = 기본공격력 (모든 기술 데미지 = attack × 기술 배수, TUNING.moves 의 power), hp = 체력
    stats: { attack: 40, hp: 1000 },
    colors: { p1: '#3d8bfd', p2: '#ff3b3b', ult: '#e5484d' }, // p1: 머리 위 내 캐릭터 화살표 색, p2: 상대 (파랑 대 빨강)
    // 외형: assets/sprites.js 의 스프라이트 세트. height = 서 있을 때 화면상 키(논리 px)
    sprite: { set: 'jin', height: 185, cutin: 'assets/jin/cutin/ult.jpg' }, // cutin: 궁 쓸 때 무대 뒤에 잠깐 비치는 그림
    // 캐릭터 선택 칸 얼굴: idle 스프라이트 한 컷에서 잘라 낼 정사각형 (GIF px)
    portrait: { anim: 'idle', frame: 0, x: 90, y: 2, size: 66 },

    ult: {
      id: 'fullPump',
      name: 'JIN HWANG',      // 발동할 때 화면에 뜨는 외침
      title: 'JIN-HWANG',      // 캐릭터 선택 화면에 보이는 궁 이름
      desc: 'JIN이 본 모습을 드러냅니다.', // 선택 화면 궁 설명 첫 문장 (수치 문장은 아래 값으로 자동 생성)
      key: 'I',
      duration: 900,          // 15초 (2026-11-28, 8초 → 15초)
      damageMul: 1.5,
      damageTakenMul: 0.7,
      superArmor: true,
      hurtScale: 1.1,
      reachMul: 1.15,         // 궁 중 공격 사거리 +15% (2026-11-28). 3타는 아래 그림 값(134)이 더 길어서 그대로
      // 궁 외형의 3타는 하이킥 (assets/jin/src/ultCombo.gif 8컷): 발끝까지 길고 머리 높이
      // 그림에서 잰 값: 발끝 x 310 / y 15, 정강이 아래 y 100 (GIF px, 몸 중심 113·발 300) × 185×1.1/300
      moves: { punch3: { reach: 134, hitY: [135, 195] } },
    },
  },

  // SOO: 수영 선수. 기본 동작은 수영윤-motion-pack (node tools/import-motion-pack.js → assets/soo, assets/sprites-packs.js)
  // 궁은 스킬형 (버프 시간 없음): 파도 두 번
  SOO: {
    name: 'SOO',
    title: '스위머',
    stats: { attack: 45, hp: 800 }, // 세게 때리지만 잘 죽는 쪽 (2026-11-29)
    // 딜러: 펀치 콤보가 더 빠름 (2026-11-29). 기본 5/3/10 · 5/3/12 · 7/3/18 (준비/판정/회복) → 3타 콤보 전체 66 → 54프레임
    moves: {
      punch1: { startup: 4, recovery: 8 },
      punch2: { startup: 4, recovery: 9 },
      punch3: { startup: 6, recovery: 14 },
    },
    colors: { p1: '#3d8bfd', p2: '#ff3b3b', ult: '#e5484d' },
    // 공격 컷 구성(점프킥 5컷, 잡기 7컷 등)은 모션 팩의 contactFrame 으로 자동 (render.js attackMap)
    sprite: { set: 'soo', height: 180 },
    portrait: { anim: 'idle', frame: 0, x: 46, y: 4, size: 44 },

    ult: {
      id: 'tidalWave',
      type: 'skill',          // 스킬형: ultTimer 없이 궁 시작 모션 중 한 번 발동 (sim.js spawnWaves)
      name: 'SUUUU',          // 발동 외침 (화면에는 'SUUUU!')
      fxColor: '#4fd3ff',     // 발동 외침·이펙트 색 (물빛)
      title: 'SWIM-YUN',
      desc: 'SOO가 바닥을 내리쳐 파도를 부릅니다.',
      key: 'I',
      // 파도 부르기 모션 (assets/soo/src/ultCall.gif 9컷, 1.12초) 을 이 프레임 동안 재생. 이 동안 무적
      startFrames: 66,
      releaseFrame: 34,       // 5번 컷(바닥 내리치기) 시작 = 앞 4컷 570ms → 34프레임째에 파도 출발
      wave: {
        count: 2,             // 두 번 지나감
        gap: 85,              // 두 파도 사이 간격 (프레임, 약 1.4초). 50→85 (2026-11-29). 첫 파도를 넘고 착지한 뒤 다시 뛰어야 함 (점프 36프레임)
        speed: 14,            // px/프레임 → 화면을 약 1.5초에 가로지름
        hitWidth: 140,        // 판정 폭
        hitHeight: 70,        // 판정 높이 (바닥부터). 점프 중 발이 70 위에 있는 시간 23프레임 > 파도가 지나가는 14프레임
        power: 3.5,           // 데미지 = 공격력 × 3.5 (45 → 158). 맞으면 다운
        drawHeight: 100,      // 물마루 높이 (논리 px). 코드로 그림 (render.js drawWaveShape). sprite: 'wave' 를 주면 assets/soo/wave.png 로
      },
    },
  },

  // YO: 궁을 일반 기술처럼 자주 쓰며 맞힐 때마다 체력을 조금씩 회복해 버티는 캐릭터.
  // 공격력은 낮고 체력은 JIN 과 같음. 궁 게이지가 3배로 빨리 참 (펀치 3타 콤보 + 1대 정도면 가득).
  // 그림·모션은 아직 없음 → 게임에선 임시 블록 몸으로 그려진다.
  // 모션 팩(YO-motion-pack)을 받으면 node tools/import-motion-pack.js 한 번이면 적용된다 (sprite.set 'yo').
  YO: {
    hidden: true, // 임시 숨김 (2026-11-29): 선택 목록에서만 빠짐. 되살리려면 이 줄 삭제
    name: 'YO',
    title: '드레인',
    stats: { attack: 34, hp: 1000 },
    colors: { p1: '#3d8bfd', p2: '#ff3b3b', ult: '#e5484d' },
    sprite: { set: 'yo', height: 185 },
    portrait: { anim: 'idle', frame: 0, x: 46, y: 4, size: 44 }, // 그림이 오면 머리 위치에 맞춰 조정

    ult: {
      id: 'drainBolt',
      type: 'move',           // 기술형: 궁 시작 모션 없이 아래 move 를 바로 씀 (sim.js getMove 'ult')
      name: 'ZAP',            // 쓸 때 작게 뜨는 외침 (화면에는 'ZAP!')
      title: 'DRAIN BOLT',
      desc: '앞으로 전격을 쏩니다. 맞히면 체력을 회복합니다.',
      key: 'I',
      fxColor: '#b98cff',     // 전격·외침 색
      gauge: 33,              // 궁에 필요한 게이지 (4번 맞히면 가득)
      // 전격: 길게 뻗는 중단. 가드 가능, 앉아도 맞음. 맞히면 공격자 체력 +heal (막히면 회복 없음)
      move: {
        name: '전격', category: 'bolt', power: 1.25, startup: 10, active: 5, recovery: 16,
        reach: 240, hitY: [70, 140], hitstun: 18, blockstun: 12, push: 8,
        heal: 50,             // 맞히면 회복 (최대 체력 5%)
        noGauge: true,        // 궁 기술로는 게이지가 차지 않음 (무한 반복 방지)
      },
    },
  },

  // KWON: 체격 큰 탱커형 딜러 (정장). 궁이 없는 대신 깡 스탯(공격력·체력 모두 최고)으로 싸운다.
  // 기본 동작은 'KWON 모션팩' 폴더 (node tools/import-motion-pack.js → assets/kwon, assets/sprites-packs.js)
  KWON: {
    name: 'KWON',
    title: '탱커',
    stats: { attack: 50, hp: 1200 }, // 궁이 없는 대신 공격력·체력이 가장 높다 (2026-11-29, 체력 1100→1200)
    colors: { p1: '#3d8bfd', p2: '#ff3b3b', ult: '#e5484d' },
    sprite: { set: 'kwon', height: 205 }, // 체격이 큼 (JIN 185)
    portrait: { anim: 'idle', frame: 0, x: 300, y: 89, size: 43 },

    ult: {
      id: 'backToBasics',
      type: 'none',           // 궁 없음: 게이지가 차지 않고 I 를 눌러도 아무 일 없음 (sim.js canUseUlt)
      name: '',
      title: '기본으로 돌아가기',
      desc: '피해량, 체력이 증가하지만, 궁극기를 사용할 수 없습니다.',
      key: '-',
    },
  },

  // GYU: 비행복 차림. GIF (assets/gyu/src → node tools/build-sprites.js) — JIN 과 같은 구성의 대기·펀치 3타·걷기·대시·점프·앉기·앉아 걷기·앉아서 펀치·카프킥·공중발차기·잡기·가드·던지기·잡혀서 넘어가기·피격(서서·하단·앉아서)·다운·기상 (2026-11-29)
  // 기본 동작 그림은 다 있음 (앉아 가드는 JIN 도 따로 없음)
  // 궁은 탈출기: 어떤 상태(피격·넉백·다운·잡힘·공격 중)에서든 I 로 뒤로 구르며 빠져나가 총을 한 발 쏜다. 게이지가 4배로 빨리 참
  GYU: {
    name: 'GYU',
    title: '파일럿',
    stats: { attack: 40, hp: 850 }, // 약한 몸 + 자주 쓰는 탈출 궁 (2026-11-29), 공격력 35→40 (2026-12-04)
    colors: { p1: '#3d8bfd', p2: '#ff3b3b', ult: '#e5484d' },
    sprite: {
      set: 'gyu', height: 185,
      // JIN 과 컷 수가 다른 공격 (render.js ATTACK_FRAMES 대신)
      attackFrames: {
        grab: { anim: 'grab', startup: [0, 1], active: [2], recovery: [1, 0] },         // 3컷뿐이라 헛잡기는 뻗기를 거꾸로
        jumpKick: { anim: 'jumpKick', startup: [0, 1], active: [2], recovery: [3, 4] }, // 5컷: 0 웅크림 → 2 쭉 뻗음 → 4 접기
      },
    },
    portrait: { anim: 'idle', frame: 0, x: 58, y: 1, size: 62 },

    ult: {
      id: 'bailOut',
      type: 'skill',          // 스킬형: ultTimer 없이 궁 시작 모션(ultCall) 중 한 번 발동 (SOO 와 같은 틀)
      escape: true,           // 탈출기: 서 있을 때뿐 아니라 피격·막힘·넉백·다운·잡힘·공격 중에도 쓸 수 있다 (sim.js canEscape)
      name: 'GYUVERICK',      // 발동 외침 (화면에는 'GYUVERICK!')
      fxColor: '#ffd166',     // 외침·총구 불꽃·총알 색
      title: 'GYUVERICK',
      desc: 'GYU가 뒤로 굴러 거리를 벌리고 총을 쏴 공격력의 150%에 해당하는 피해를 입힙니다. 적의 체력이 10% 이하라면 처형합니다', // 선택 화면 설명 전문 (ui.js 는 수치 문장을 덧붙이지 않음)
      key: 'I',
      gauge: 25,              // 궁에 필요한 게이지 (3번 맞히면 가득). YO(33)보다도 적음
      // 모션: assets/gyu/src/ultCall.gif 에서 서서 준비하는 첫 컷(240ms)을 빼고 10컷 1.16초 → 60프레임. 누르자마자 구르기 시작 (2026-11-29)
      startFrames: 60,
      releaseFrame: 39,       // 발사 컷 시작 = 740/1160 × 60 → 이 프레임에 총알이 나감. 그때까지 무적, 그 뒤 마무리 동작은 맞을 수 있음
      // 구르기: 컷 시작 시각(ms) 마다 뒤로 간 거리(논리 px). 그림 속 몸 중심 이동(GIF px) × 185/157.
      // 사이는 직선으로 이어서 게임 위치를 옮긴다 (그림은 컷마다 몸 중심에 고정 — build-sprites.js fxList)
      roll: { totalMs: 1160, ms: [0, 90, 170, 220, 280, 340, 460], dist: [0, 49, 78, 106, 121, 142, 142] },
      shot: {
        power: 1.5,           // 데미지 = 공격력 × 1.5 (40 → 60)
        speed: 30,            // px/프레임
        y: 112,               // 발 기준 높이 (앉아 겨눈 총구, GIF 95px × 185/157). 앉은 몸(90)보다 높아서 앉으면 피함
        offsetX: 82,          // 몸 중심에서 총구까지
        hitWidth: 24, hitHeight: 10,
        hitstun: 20, blockstun: 12, push: 8, // 가드 가능
      },
      // 처형: 상대 체력이 threshold(10%) 이하일 때 궁을 쓰면 구르기 대신 처형. 둘 다 멈춘 채로 (2026-11-29 전환 다듬음)
      //   시네마 바가 내려옴 → 처형 모션(execute.gif 2.4초, 신호탄을 하늘로) → 신호탄 빛이 솟으며 화면이 하얗게 번짐 (카메라 줌 없음)
      //   → 흰 화면에서 처형 영상(videoSrc)이 나타남 → 영상 끝(햇빛)이 하얗게 번짐 → 게임으로 돌아와 잠깐(drop)
      //   → 상대 몸에서 폭발이 터지고 진동·시네마 바 걷힘(HUD 도 돌아옴) → 연기가 흩어짐 → 승리(KO)
      // 시네마 바가 내려와 있는 동안 위 HUD 는 위로, 아래 도움말은 아래로 걷혀 있음. 영상은 보이기 0.2초 전부터 미리 재생 (render.js)
      // 단위는 프레임 (60fps). 상대는 붉게 터지는 순간(impact) 쓰러지고 체력 0 (sim.js stepExecution)
      execute: {
        threshold: 0.1,
        motion: 144,          // 모션 2.4초 (컷 길이 비율대로 재생, 끝나면 마지막 컷 유지)
        fire: 104,            // 4번 컷(신호탄 발사) 시작 = 1730/2400 × 144
        fadeOut: 24,          // 모션 뒤 하얗게 번지는 시간 (그 뒤 영상)
        video: 450,           // 영상 7.5초 전체 (잘라서 새로 만든 영상, 2026-11-29). 영상을 바꾸면 이 값도 맞출 것. 이 동안 render.js 가 영상을 화면 전체에 재생
        videoSrc: 'assets/gyu/gyuverick.mp4', // 1280×720 24fps, 소리 있음 (2026-11-30 새 영상, 오디오 2트랙 섞음)
        drop: 24,             // 영상이 끝나고 게임으로 돌아와 붉게 터지기까지 (0.4초. 폭탄 그림·카메라 줌은 뺌 2026-11-29)
        blast: 60,            // 터진 뒤 폭발이 다 흩어지기까지 (폭발 7컷 0.8초 = 48프레임)
        redHold: 30,          // 터지고 0.5초 뒤 사라지는 소리(gyu_fade, cues.js)
        // 상대 몸에서 터지는 도트 폭발 (2026-11-29 붉은 화면 대신). 원본 explosion.gif(1920×540)를 4배 줄여 세로로 이어 붙인 그림 (5번째 컷은 위가 잘려 뺌).
        // ms: 컷마다 길이(원본 그대로), cx·ground: 그림에서 상대 발 위치에 맞출 점(가운데, 이 줄이 땅), scale: 그릴 배율
        explosion: { src: 'assets/gyu/explosion.png', w: 480, h: 135, ms: [90, 60, 70, 90, 130, 140, 220], cx: 240, ground: 128, scale: 2 },
        rumble: 45,           // 붉게 터질 때 화면 진동 길이 (0.75초 동안 점점 약해짐)
      },
    },
  },

  // DONG: 셔츠에 넥타이. 기본 동작은 dong/ 모션 팩 (node tools/import-motion-pack.js → assets/dong, assets/sprites-packs.js) (2026-12-03)
  // 궁은 버프형: 지속 중 맞힐 때마다 인장이 쌓이고, 3개가 되면 터지면서 궁이 끝난다 (sim.js addSeal)
  DONG: {
    name: 'DONG',
    title: '가호',
    stats: { attack: 40, hp: 1000 }, // 1100→1000 (2026-12-03, 궁 피해 방식을 바꾸며)
    colors: { p1: '#3d8bfd', p2: '#ff3b3b', ult: '#e8c568' },
    sprite: { set: 'dong', height: 185, cutin: 'assets/dong/cutin.jpg', cutinY: 325 }, // cutinY: 컷인 얼굴 높이 (없으면 235)
    portrait: { anim: 'idle', frame: 0, x: 43, y: 4, size: 44 },

    ult: {
      id: 'leeBlessing',
      name: 'SEAL of LEE',
      title: 'SEAL of LEE',
      desc: '다음 10초 동안 공격을 맞힐 때마다 인장이 쌓입니다. 3개가 되면 폭발해 인장을 쌓으며 입힌 피해를 한 번 더 입힙니다.', // 선택 화면 설명 전문 (ui.js 는 수치 문장을 덧붙이지 않음)
      key: 'I',
      duration: 600,          // 10초
      gauge: 70,              // 궁에 필요한 게이지
      fxColor: '#e8c568',
      noTint: true,           // 궁을 써도 몸 색이 바뀌지 않음 (없으면 빨강)
      noShout: true,          // 발동할 때 외침 글자를 띄우지 않음
      // 인장: 맞혀야 쌓임 (막히면 없음). count 개가 되면 fuse 뒤 인장을 새긴 타격들의 피해만큼 다시 (가드·피해 감소 무시) + 다운, 궁 종료
      seal: {
        count: 3, src: 'assets/dong/seal.png',
        fuse: 36,             // count 개가 쌓인 뒤 터지기까지 (0.6초). 그동안 인장 3개가 보인다
        // 터질 때 배경에 잠깐 나타나는 그림 (render.js drawJudgeImage). w×h: 그리는 크기
        judge: { src: 'assets/dong/judgement.jpg', w: 1280, h: 720, alpha: 0.5 }, // 화면 전체, 캐릭터 뒤. alpha: 그림 진하기
      },
    },
  },

  // LEE: 기타를 휘두르는 딜러. 기본 동작은 LEE-Guitar-Handoff/ 모션 팩 (node tools/import-motion-pack.js → assets/lee) (2026-12-03)
  // 줄 6개: 기타 공격이 맞거나 막히면 1줄 끊기고, 남은 줄이 적을수록 약해진다. 0줄 + 궁 게이지 가득이면 줄 갈기
  LEE: {
    name: 'LEE',
    title: '기타리스트',
    stats: { attack: 43, hp: 950 }, // 40/850 → 43/950 (2026-12-03, AI 대전에서 너무 약해서)
    // 기타가 주먹보다 길어서 리치만 늘림 (프레임·판정 높이는 공통)
    moves: {
      punch1: { reach: 110 }, punch2: { reach: 110 }, punch3: { reach: 115 },
      crouchPunch: { reach: 105 }, kick: { reach: 125 }, jumpKick: { reach: 145 },
    },
    colors: { p1: '#3d8bfd', p2: '#ff3b3b', ult: '#ff5a3c' },
    sprite: { set: 'lee', height: 185 },
    portrait: { anim: 'idle', frame: 0, x: 57, y: 3, size: 46 },

    ult: {
      id: 'restring',
      type: 'restring',       // 줄 갈기: 0줄 + 게이지 가득에서만. 무적·아머 없음 (sim.js startRestring)
      name: 'RESTRING',
      title: 'RESTRING',
      desc: 'LEE의 기본 공격은 기타 줄 갯수에 따라 공격력이 변합니다(150~90%). 궁극기를 사용하면 줄을 리필합니다.', // 선택 화면 설명 전문
      key: 'I',
      gauge: 60,              // 궁에 필요한 게이지. 6번 맞히면 줄이 다 끊길 때 가득
      frames: 56,             // guitar-restring 0.94초
      restoreAt: 27,          // 5번째 컷에 들어가는 프레임: 줄 회복, 게이지 0
      fxColor: '#ff5a3c',
      noTint: true,
      // mul[남은 줄]: 데미지 배율 (끊기기 전 줄 수 기준)
      strings: { max: 6, mul: [0.9, 1.0, 1.1, 1.2, 1.3, 1.4, 1.5] },
    },
  },

  // YOO: 기본 동작은 YOO/ 모션 팩 (node tools/import-motion-pack.js → assets/yoo) (2026-12-05)
  // 궁은 단검 돌진: 몸이 단검이 되어 상대를 뚫고 바로 뒤로 이동 (sim.js startDagger·updateDaggers, 그림은 YOO/hound-dagger.gif)
  YOO: {
    name: 'YOO',
    title: '파이터',
    stats: { attack: 45, hp: 1050 }, // 40/1000 → 45/1050 (AI 대전에서 약해서, 평균 승률 약 50%)
    colors: { p1: '#3d8bfd', p2: '#ff3b3b', ult: '#e5484d' },
    sprite: { set: 'yoo', height: 185 },
    portrait: { anim: 'idle', frame: 0, x: 45, y: 3, size: 40 },

    ult: {
      id: 'yoofiri',
      type: 'dagger',         // 단검 돌진: ultTimer 없음. 단검인 동안(모으기 + 비행) 완전 무적, 돌아온 뒤 빈틈은 맞을 수 있음
      name: 'YOOFIRI',
      title: 'YOOFIRI',
      desc: 'YOO가 단검이 되어 적을 빠르게 관통합니다.', // 선택 화면 설명 전문
      key: 'I',
      fxColor: '#ff3b4d',
      gauge: 70,              // 궁에 필요한 게이지 (JIN 의 70%)
      dagger: {
        windup: 10,           // 단검으로 변해 겨누는 시간 (프레임)
        speed: 55,            // px/프레임
        y: 88, hitHeight: 30,  // 날아가는 높이(발 기준)와 판정 두께
        gap: 10,              // 상대 몸 뒤로 더 띄우는 거리
        recovery: 24,         // 돌아온 뒤 빈틈
        power: 3.5,           // 데미지 = 공격력 × 3.5 (45 → 158), 맞으면 그 자리에서 다운
        blockstun: 12,        // 가드 가능. recovery 보다 짧아서 막으면 반격할 수 있다
      },
    },
  },

  // M.E.K.K.A. (내부 id 는 OMEN 그대로: 저장된 AI 기억·해금, 테스트가 이 id 를 씀): vs AI 최상위 보스 전용 (hidden: 선택 화면·랜덤에 안 나옴).
  // 외형은 'M.E.K.K.A./' 모션 팩 (node tools/import-motion-pack.js → assets/omen, assets/sprites-packs.js) (2026-12-03)
  // 궁은 순간 발동 (해킹 동안 팩의 'ult' 6컷을 재생): 체력 50% 이하에서 라운드당 한 번, 어떤 상태에서든 즉시 풀려나며 회복 + 주변 밀쳐내기 + 잠깐 무적 (sim.js omenCleanse)
  OMEN: {
    name: 'M.E.K.K.A.',
    title: '징조',
    hidden: true,
    stats: { attack: 40, hp: 1000 }, // JIN 과 같은 무난한 스탯 (강함은 AI 쪽에서)
    colors: { p1: '#3d8bfd', p2: '#a855f7', ult: '#a855f7' },
    sprite: { set: 'omen', height: 185 }, // JIN 기준표에 맞춘 그림이라 키도 JIN 과 같게
    portrait: { anim: 'idle', frame: 0, x: 25, y: 4, size: 42 },

    ult: {
      id: 'omenRebirth',
      type: 'cleanse',        // 정화형: 게이지 없이 조건(체력 threshold 이하, 라운드당 1번)이면 어떤 상태에서든 I 로 즉시 발동 (sim.js canUseUlt)
      name: 'M.E.K.K.A.',     // 발동 외침
      fxColor: '#a855f7',
      title: '예정된 귀환',
      desc: '체력이 50% 이하일 때 라운드마다 한 번, 어떤 상태에서든 게임을 해킹합니다. 화면이 지지직거리는 동안 모든 공격에 면역이 되고 최대 체력의 25%가 차오르며, 주변의 적은 밀려납니다.',
      key: 'I',
      threshold: 0.5,         // 체력 비율이 이 이하일 때
      heal: 0.25,             // 최대 체력 대비 회복량
      glitchFrames: 75,       // 해킹(지지직) 시간: 이 동안 면역이고 그 자리에 멈춰 체력이 차오름
      invuln: 12,             // 해킹이 끝난 뒤 잠깐 무적 (프레임)
      pushback: 16,           // 가까운 상대를 밀쳐내는 힘 (push, 총 이동 ≈ ×5)
      pushRange: 260,         // 이 거리 안의 상대만 밀림
    },
  },
};

// 이 캐릭터가 궁을 쓰는 데 필요한 게이지
const gaugeMax = (charId) => CHARACTERS[charId].ult.gauge || TUNING.ultGauge.max;

// 허수아비: 연습 모드(더미 모드 1)·조작법에서 맞는 상대. 선택 목록에 안 나옴.
// 그림은 scarecrow-hit/ (node tools/import-motion-pack.js → assets/dummy). 공격·가드·점프·앉기 그림이 없어 그 동작은 시키지 않는다
CHARACTERS.DUMMY = {
  hidden: true,
  name: 'DUMMY',
  title: '허수아비',
  stats: { attack: 40, hp: 1000 },
  colors: { p1: '#3d8bfd', p2: '#ff3b3b', ult: '#e5484d' },
  sprite: { set: 'dummy', height: 185, dummy: true }, // dummy: render.js 가 전용 상태 → 컷 표(dummySprite)를 씀
  ult: { id: 'none', type: 'none', name: '', title: '', desc: '', key: '-' },
};

// M.E.K.K.A. EXTRA-HIGH: 같은 캐릭터에 스탯만 상향 (vs AI 최상위 숨은 단계 전용)
CHARACTERS.OMEN_XH = Object.assign({}, CHARACTERS.OMEN, { stats: { attack: 50, hp: 1200 } });

// 선택 화면에 나오는 캐릭터 (hidden 제외). 온라인에서는 이 목록의 순번을 주고받는다
const rosterIds = () => Object.keys(CHARACTERS).filter((id) => !CHARACTERS[id].hidden);
