# 허수아비 더미 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. 사용자가 "제안대로 해줘"라고 했으므로 이 세션에서 바로 구현한다.

**Goal:** 연습 모드·조작법의 맞는 상대를 허수아비로 바꾼다.

**Architecture:** 숨김 캐릭터 `DUMMY` + 스프라이트 세트 `dummy`. 그림은 import-motion-pack.js 가 만들고, render.js 는 `sprite.dummy` 인 캐릭터만 다른 상태→컷 표를 쓴다.

**Spec:** docs/superpowers/specs/2026-12-04-scarecrow-dummy-design.md

## Global Constraints
- 경직·다운 시간, 피격 판정, 밸런스 수치는 그대로.
- 다른 캐릭터의 생성 그림(assets/*)은 바뀌지 않아야 한다.

## Review Focus
- 더미 모드 1↔2~5 를 오갈 때: 위치 유지, 캐릭터만 교체, 궁 고정 해제.
- 온라인·vs AI 선택 목록과 랜덤에 DUMMY 가 나오지 않는다.
- 던지기: 착지 위치로 순간이동처럼 보이지 않는다.
- M 으로 매치 모드 전환 후 KO: 누운 채로 남는다.
- GYU 처형·DONG 인장·SOO 파도가 허수아비에게도 오류 없이 동작.

### Task 1: 캐릭터·시뮬레이션·조작법
- Modify: `src/characters.js` (`DUMMY`: hidden, hp 1000, attack 40, ult type 'none', sprite `{set:'dummy', height:185, dummy:true}`)
- Modify: `src/sim.js` (`setFighterChar(state, index, charId)`: 위치·방향 유지, 새 파이터)
- Modify: `src/howto.js` (항목별 `foe`, 기본 'DUMMY', 앉기·가드만 'SOO', 발차기의 상대 앉기 제거)
- Modify: `src/main.js` (연습 선택 → `[id,'DUMMY']`, 숫자 키에서 1=DUMMY, 2~5=P1 캐릭터)
- Test: `test/howto.test.js` (상대 캐릭터, 발차기 60·crush 없음), `test/sim.test.js` (`setFighterChar`, 선택 목록 제외)

### Task 2: 그림
- Move: 첨부 컷 → `scarecrow-hit/idle.png`
- Modify: `tools/import-motion-pack.js` (atlas 팩: animations.json + idle.png → `assets/dummy/{idle,hitHigh,hitLow,fall,getup}.png`)
- Modify: `src/render.js` (`dummySprite(state, f)`: 상태 → 컷, 흔들림, 던져지는 궤적)

### Task 3: 검증
- `for t in test/*.test.js; do node $t; done` 전부 통과, `node tools/build.js`, 브라우저에서 연습·조작법 확인.
