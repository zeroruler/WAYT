'use strict';
// 키보드 입력원. e.code(물리 키)를 써서 한글 자판/IME 상태와 무관하게 동작한다.
// 게임 로직은 이 파일을 모른다: main 이 매 프레임 sample() 결과를 step 에 넘긴다.

const KEYMAP_P1 = {
  left: 'KeyA', right: 'KeyD', jump: ['KeyW', 'Space'], crouch: 'KeyS',
  attack: 'KeyJ', guard: 'KeyK', dash: 'KeyL', ult: 'KeyI', // skill: 스킬 있는 캐릭터용 (JIN 은 없음)
};

function createKeyboard(target, keymap = KEYMAP_P1, onMeta = () => {}) {
  const held = new Set();
  const tapped = new Set(); // 두 샘플 사이에 눌렸다 떼진 키도 놓치지 않기 위해
  const codesOf = (v) => (Array.isArray(v) ? v : [v]); // 버튼 하나에 키 여러 개 가능
  const gameCodes = new Set(Object.values(keymap).flatMap(codesOf));

  target.addEventListener('keydown', (e) => {
    if (gameCodes.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    held.add(e.code);
    tapped.add(e.code);
    onMeta(e.code, e);
  });
  target.addEventListener('keyup', (e) => { held.delete(e.code); });
  target.addEventListener('blur', () => { held.clear(); tapped.clear(); });

  return {
    // 메뉴에서 누른 키(예: 결정에 쓴 J)가 대전 첫 프레임 입력으로 새지 않게 비운다. 누르고 있는 키도 한 번 뗀 것으로 친다
    reset() { held.clear(); tapped.clear(); },
    sample() {
      const inp = {};
      for (const [btn, codes] of Object.entries(keymap)) inp[btn] = codesOf(codes).some((c) => held.has(c) || tapped.has(c));
      tapped.clear();
      return inp;
    },
  };
}
