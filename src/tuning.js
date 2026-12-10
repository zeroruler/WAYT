'use strict';
// 모든 밸런스/조작 수치는 여기에. 프레임 단위는 60fps 기준.
// 프레임 규칙: 기술 시작 프레임을 0으로 두고, sf >= startup 부터 active 프레임 동안 판정이 있다.
const TUNING = {
  fps: 60,
  stage: { width: 1280, height: 720, left: 40, right: 1240, groundY: 640, startGap: 300 },

  // 기본 스탯 (캐릭터가 stats 로 따로 정하지 않으면 이 값). 모든 데미지 = 기본공격력 × 기술 배수(power)
  maxHp: 1000,
  baseAttack: 40,         // 기본공격력: 펀치 1타 한 방의 데미지
  roundTime: 120,         // 초 (60→120, 2026-11-29)
  roundsToWin: 2,

  simulWindow: 8,         // 동시 입력 허용 (잡기 J+K, 발차기 S→J). 5→8 조작 편의 (2026-11-28)
  inputBuffer: 10,        // 행동 불가 중 눌린 버튼을 기억하는 프레임. 6→10 조작 편의
  comboWindow: 20,        // 펀치가 맞거나 막힌 뒤 다음 타 입력 유예. 14→20 조작 편의
  wakeupInvuln: 20,

  walkSpeed: 4,
  backWalkSpeed: 3.5,
  crouchWalkSpeed: 2.2,
  attackSlide: 1,         // 걷다가 공격하면 걷던 속도의 이 비율로 시작해서 (2026-11-28)
  attackSlideDecay: 0.8,  // 매 프레임 이만큼 줄어든다 → 앞걸음 기준 약 16px 미끄러짐
  crouchBackWalkSpeed: 1.8,
  jumpVelocity: 13.5,     // 15→13.5 (2026-11-28): 최고 높이 150→121.5. 꼭대기에서도 점프 킥(발 기준 25~)이 서 있는 상대(160)에 닿게
  jumpVx: 4.5,
  airControl: 0.3,        // 공중에서 방향키로 조금씩 조절 (프레임당 가속, 최대 jumpVx)
  crouchEnterFrames: 6,   // 서 있다가 앉는 동작 길이 (앉은 기술 뒤에는 건너뜀)
  gravity: 0.75,

  body: { width: 60, standHeight: 160, crouchHeight: 90, pushHeight: 90, downWidth: 150, downHeight: 30 },

  pushFriction: 0.8,      // 넉백 속도 감쇠 (총 이동 ≈ push × 5). 펀치 1·2타는 콤보가 이어지도록 작게
  hitstop: { hit: 6, heavy: 9, block: 5, crush: 10, throw: 10 }, // heavy: 막타·발차기·다운 공격 (타격감, 2026-11-28)
  knockdown: { vx: 5, vy: 9 },
  downTime: 40,
  // 항상 뒤로 던짐(모션 기준, 방향키 무시). 상대는 바로 누운 상태로 떨어진다.
  throw: { duration: 30, holdDistance: 55, landDistance: 120, downExtra: 18 },
  grabClashPush: 8,
  ultStartFrames: 48,     // 24→48: 변신 모션(8컷)이 보이도록 (2026-11-28). 이 동안 무적

  // 궁 게이지 — 모든 캐릭터 공통 (2026-11-28). 때려서 맞히면 차고, 맞으면 안 차고, 가드로 막으면 더 찬다.
  // max: 기본 필요량 (캐릭터가 ult.gauge 로 더 적게 정할 수 있음). 가득 차면 궁 사용 가능, 쓰면 0. 궁이 켜져 있는 동안은 차지 않는다.
  ultGauge: { max: 100, onHit: 10, onBlock: 15, onBlocked: 5 },

  // 대시 (L, 뒤 방향 + L). 이동은 처음 빠르고 끝에 느려짐. 앞 대시만 cancelFrom~frames-1 에 공격·잡기로 캔슬
  dash: {
    forward: { distance: 180, frames: 12, cancelFrom: 6, recovery: 6 }, // 140→180 (플레이 피드백)
    back:    { distance: 140, frames: 12, recovery: 8 },                  // 110→140
    cooldown: 60, // 대시 시작부터 다음 대시까지 (앞·뒤 공유, 1초)
    carry: 0.5, // 캔슬할 때 남는 대시 속도 비율 (미끄러지며 공격)
  },

  roundIntro: 90,
  roundEndTime: 120,

  // 기본 기술 (모든 캐릭터 공통)
  // power: 데미지 배수 — 데미지 = 공격자 기본공격력 × power (궁 배율·앉은 상대 보너스 등은 그 위에 곱함)
  // hitY: 공격자 발 기준 판정 높이 [아래, 위]
  // reach: 몸 중심에서 판정 끝까지. 잽(1·2타)·발차기는 그림 끝보다 살짝 길게 (플레이 피드백)
  moves: {
    punch1:      { name: '펀치 1타', category: 'punch', power: 1, startup: 5, active: 3, recovery: 10, reach: 90, hitY: [100, 150], hitstun: 16, blockstun: 8,  push: 2, next: 'punch2', convertible: true },
    punch2:      { name: '펀치 2타', category: 'punch', power: 1, startup: 5, active: 3, recovery: 12, reach: 90, hitY: [100, 150], hitstun: 16, blockstun: 8,  push: 2, next: 'punch3' },
    punch3:      { name: '펀치 3타', category: 'punch', power: 1.75, startup: 7, active: 3, recovery: 18, reach: 95, hitY: [100, 150], hitstun: 22, blockstun: 10, push: 9, heavy: true },
    crouchPunch: { name: '앉아서 펀치', category: 'punch', power: 1, startup: 5, active: 3, recovery: 12, reach: 75, hitY: [55, 90], hitstun: 16, blockstun: 8, push: 3, convertible: true, lowHit: true },
    kick:        { name: '발차기', category: 'kick', power: 1.5, startup: 9, active: 4, recovery: 16, reach: 110, hitY: [0, 50], hitstun: 18, blockstun: 10, push: 7, crouchBonus: 1.4, convertible: true, lowHit: true, heavy: true },
    jumpKick:    { name: '점프 킥', category: 'air', power: 1.5, startup: 5, active: 4, recovery: 8, reach: 140, hitY: [25, 95], hitstun: 16, blockstun: 8, push: 3 },
    grab:        { name: '잡기', category: 'grab', power: 3, startup: 7, active: 2, recovery: 25, reach: 45, hitY: [0, 160] },
  },
};
