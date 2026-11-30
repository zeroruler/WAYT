'use strict';
// 연습 모드 P2 자리의 더미 입력원. 1~5 로 고른 동작 하나만 반복한다 (싸우는 상대는 src/ai.js).
// 게임 로직과 똑같이 "한 프레임 입력 객체"만 만든다. 상태는 읽기만 한다.

const DUMMY_MODES = {
  1: '가만히 서 있기',
  2: '계속 가드',
  3: '주기적으로 펀치',
  4: '계속 점프',
  5: '계속 앉기',
};

function createDummy(mode = 1) {
  return { mode, t: 0 };
}

function setDummyMode(d, mode) {
  d.mode = mode; d.t = 0;
}

function toInput(s) {
  return {
    left: s.includes('a'), right: s.includes('d'), jump: s.includes('w'), crouch: s.includes('s'),
    attack: s.includes('j'), guard: s.includes('k'), dash: s.includes('l'), skill: false, ult: false,
  };
}

function dummyInput(d, state, index) {
  const t = d.t++;
  let s = '';
  switch (d.mode) {
    case 1: s = ''; break;
    case 2: s = 'k'; break;
    case 3: { const c = t % 80; s = c === 0 || c === 10 || c === 20 ? 'j' : ''; break; }
    case 5: s = 's'; break;
    case 4: s = t % 50 === 0 ? 'w' : ''; break;
  }
  return toInput(s);
}
