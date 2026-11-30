'use strict';
// 맵 목록. 대전을 시작할 때 이 중 하나가 랜덤으로 고른다 (PvP 는 방장이 골라 상대에게 알려 준다).
// 새 맵 추가: 여기에 항목을 넣고, src/render.js 의 BG_BUILDERS 에 같은 id 로 배경 그리는 함수를 넣는다.
const MAPS = {
  forest: { name: '성주산 입구', en: 'SEONGJUSAN ENTRANCE' },
  campus: { name: '서울신대 본관 앞', en: 'STU MAIN HALL' },
};

// rand: 0~1 난수 함수. 시뮬레이션 밖(메뉴)에서 고르므로 Math.random 써도 된다
function pickMap(rand = Math.random) {
  const ids = Object.keys(MAPS);
  return ids[Math.floor(rand() * ids.length) % ids.length];
}
