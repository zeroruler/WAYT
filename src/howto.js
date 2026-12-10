'use strict';
// 조작법 화면의 예시: 실제 시뮬레이션(sim.js)에 정해 둔 키 입력을 넣어 반복 재생한다. 그리기는 ui.js / render.js.
// script 한 칸 = [프레임 수, 내(JIN) 키, 상대(SOO) 키]. 키 글자: a d w s j k l i (게임 키 그대로)
// foe: 상대가 때려야 하는 예시만 'SOO' (없으면 허수아비), gap: 시작할 때 두 사람 사이 거리, gauge: 내 궁 게이지를 채우고 시작

// how: 누르는 법. [X] 는 화면에서 키캡 모양으로 그린다 (ui.js)
const HOWTO_CHARS = ['JIN', 'SOO', 'DUMMY']; // 나, 때리는 상대, 맞는 상대(허수아비)
const HOWTO_KEY_BUTTONS = { a: 'left', d: 'right', w: 'jump', s: 'crouch', j: 'attack', k: 'guard', l: 'dash', i: 'ult' };

const HOWTO = [
  { id: 'move', name: '이동', how: '[A]  [D]', keys: ['a', 'd'], gap: 420,
    script: [[30, ''], [45, 'd'], [20, ''], [45, 'a'], [30, '']] },
  { id: 'jump', name: '점프 · 점프 킥', how: '[W] → [J]', keys: ['w', 'j'], gap: 150,
    script: [[30, ''], [8, 'w'], [14, ''], [8, 'j'], [80, '']] },
  { id: 'crouch', name: '앉기', how: '[S] 꾹\n[S] + [A] / [D]', keys: ['s', 'a', 'd'], gap: 110, foe: 'SOO',
    script: [[20, 's'], [8, 's', 'j'], [30, 's'], [8, 's', 'j'], [30, 's'], [45, 'sa'], [30, 'sd'], [30, '']] },
  { id: 'punch', name: '펀치 3타', how: '[J]  [J]  [J]', keys: ['j'], gap: 100,
    script: [[30, ''], [6, 'j'], [10, ''], [6, 'j'], [12, ''], [6, 'j'], [70, '']] },
  { id: 'crouchPunch', name: '앉아서 펀치', how: '[S] 꾹 → [J]', keys: ['s', 'j'], gap: 95,
    script: [[20, ''], [30, 's'], [8, 'sj'], [30, 's'], [30, '']] },
  { id: 'kick', name: '발차기', how: '[S] + [J]', keys: ['s', 'j'], gap: 120,
    script: [[20, ''], [3, 's'], [8, 'sj'], [60, ''], [20, '']] },
  { id: 'guard', name: '가드', how: '[K] 꾹', keys: ['k'], gap: 100, foe: 'SOO',
    script: [[25, 'k'], [8, 'k', 'j'], [8, 'k'], [8, 'k', 'j'], [10, 'k'], [8, 'k', 'j'], [60, 'k'], [20, '']] },
  { id: 'grab', name: '잡기', how: '[J] + [K]', keys: ['j', 'k'], gap: 70,
    script: [[40, '', 'k'], [8, 'jk', 'k'], [20, '', 'k'], [100, '']] },
  { id: 'dash', name: '대시 · 백대시', how: '[L]\n뒤 + [L]', keys: ['l', 'a'], gap: 440,
    script: [[30, ''], [8, 'l'], [70, ''], [8, 'al'], [60, '']] },
  { id: 'ult', name: '궁극기', how: '게이지 MAX → [I]', keys: ['i', 'j'], gap: 110, gauge: true,
    script: [[30, ''], [8, 'i'], [70, ''], [6, 'j'], [10, ''], [6, 'j'], [12, ''], [6, 'j'], [90, '']] },
];

function howtoInput(keys = '') {
  const o = {};
  for (const [k, button] of Object.entries(HOWTO_KEY_BUTTONS)) o[button] = keys.includes(k);
  o.skill = false;
  return o;
}

function howtoState(item) {
  const state = createState({ mode: 'practice', p1: HOWTO_CHARS[0], p2: item.foe || 'DUMMY', map: 'forest', seed: 1 });
  const mid = TUNING.stage.width / 2;
  state.fighters[0].x = mid - item.gap / 2;
  state.fighters[1].x = mid + item.gap / 2;
  if (item.gauge) state.fighters[0].gauge = gaugeMax(state.fighters[0].charId);
  return state;
}

// held: 지금 프레임에 눌려 있는 내 키 (화면의 키 표시용), loops: 처음부터 다시 시작한 횟수
function createHowtoDemo(index) {
  return { index, t: 0, held: '', loops: 0, state: howtoState(HOWTO[index]) };
}

// 한 프레임 진행하고 그 프레임의 이벤트를 돌려준다. 예시가 끝났으면 처음 상태로 되돌린다
function stepHowtoDemo(demo) {
  const item = HOWTO[demo.index];
  let rest = demo.t;
  const seg = item.script.find((s) => (rest < s[0] ? true : ((rest -= s[0]), false)));
  if (!seg) {
    demo.t = 0; demo.held = ''; demo.loops++; demo.state = howtoState(item);
    return [];
  }
  demo.t++;
  demo.held = seg[1];
  step(demo.state, howtoInput(seg[1]), howtoInput(seg[2]));
  return demo.state.events;
}
