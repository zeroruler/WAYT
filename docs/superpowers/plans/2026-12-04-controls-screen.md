# 조작법 화면 Implementation Plan

> 실행: 이 세션에서 직접(native). 사용자가 "이대로 만들어줘"로 구현을 지시했고, 커밋은 요청 전까지 하지 않는다.

**Goal:** 시작 화면 제목을 `WAY CMBT` 로 줄여 바꾸고, 실제 게임 로직으로 예시를 반복 재생하는 조작법 화면을 만든다.

**Spec:** docs/superpowers/specs/2026-12-04-controls-screen-design.md

## Review Focus
- 그림을 아직 안 받은 상태로 들어옴 → 네모 대신 '불러오는 중'.
- 항목을 빠르게 넘김 → 이전 예시의 이펙트·컷인이 남지 않음.
- 조작법에서 나가 대전 시작 → 대전 HUD·이펙트가 평소대로.
- 예시는 소리를 내지 않음.
- 탭을 숨겼다 돌아옴 → 예시가 한꺼번에 빨리 감기지 않음.

## Task 1: 예시 데이터와 재생기
- Create `src/howto.js`, `test/howto.test.js`; Modify `index.html`(ai.js 뒤에 추가), `package.json`(test 에 추가)
- Produces: `HOWTO` = `[{ id, name, how, desc, keys, gap, gauge?, script: [[frames, p1Keys, p2Keys?]] }]`,
  `createHowtoDemo(index) -> { index, t, state, held, loops }`, `stepHowtoDemo(demo) -> events[]` (끝나면 처음부터, `loops` 증가)
- 테스트: 항목마다 예시가 설명대로 되는지(피해량, 가드, 잡기, 대시 방향, 궁 발동) 확인. 실패 → 구현 → 통과.

## Task 2: 렌더러 예시 창
- Modify `src/render.js`: `draw(state, { noHud: true })` 는 HUD·배너·해킹 화면을 건너뜀. `kit.drawDemo(state, {x,y,w,h})` 는 창에 잘라 확대해 그림.

## Task 3: 화면·메뉴·제목
- Modify `src/ui.js`(`ui.howto`, 제목, 메뉴 5개), `src/main.js`(scene `howto`, 입력, 60fps 재생)
- 확인: `npm test`, 브라우저에서 시작 화면과 10개 항목, 이후 연습 모드 HUD.
