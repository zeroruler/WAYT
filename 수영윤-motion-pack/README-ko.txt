수영 선수 · 2D 격투 게임 모션
클로드에 ZIP 전체를 첨부하세요. 구현 시 animations.json을 기준으로 sprites/에서 각 PNG를 읽으세요. 압축을 푼 뒤 preview.html을 열면 모든 동작을 확인할 수 있습니다.

가져오기
• 모든 PNG는 투명 RGBA 가로 1줄이며 패딩과 셀 사이 간격은 0입니다. 필터는 nearest, 원본 배율은 1배를 권장합니다.
• 프레임 번호 F는 1부터 시작합니다. 소스 사각형은 ((F−1)×frameWidth, 0, frameWidth, frameHeight)입니다. bounds는 프레임 내부의 [x, y, 너비, 높이]입니다.
• Inference — pivot은 이 패키지의 제안 기준점입니다. 화면상 캐릭터 원점에서 pivot을 빼서 프레임을 그리세요. 왼쪽을 볼 때는 같은 원점을 중심으로 전체 프레임을 좌우 반전하세요.
• durationsMs는 각 프레임의 밀리초입니다. reference-gif는 참고 GIF의 재생값(미리보기용 대기 포함), author는 제작 시 설정한 값입니다. 게임 입력·캔슬·경직 시간은 엔진에서 정하세요. 미리보기는 관찰을 위해 단발 동작도 반복합니다.

상태 연결
• idle과 walk는 반복 재생합니다. crouch와 guard-up은 마지막 프레임을 유지하고 해제 시 stand-up과 guard-down을 재생합니다. 앉은 이동은 crouch-walk 두 방향으로 전환합니다.
• 걷기는 제자리입니다. dash의 referencePreviewOffsetX는 기준 GIF의 연출값입니다. 엔진에서 대시 이동을 적용하는 경우 이 오프셋의 중복 적용을 피하세요.
• jump 시트에는 수직 이동이 포함되어 있습니다. 지면선은 y=252, 정점은 6F입니다. 물리 점프로 구동할 때는 중복된 수직 변위를 보정하세요. air-kick-v3은 점프 정점 높이에서 제작했습니다.
• combo는 single-1 → single-2 → single-3입니다. 각 시트 3F가 접촉 포즈입니다. 3타는 보폭을 늘리고 상체를 낮춘 강펀치입니다. sequences는 클립 재생 순서입니다.
• grab-attempt의 3F에서 판정 결과에 따라 분기합니다. 실패는 grab-whiff, 성공은 grab-success-thrower와 grab-success-receiver를 동시에 재생합니다. 공통 480×224 셀, 동일한 월드 원점·방향·프레임 시계를 사용하세요. 두 역할은 이미 서로 마주 보도록 그려져 있습니다.
• standing-hit, low-hit, crouch-hit은 각각 상단·하단·앉은 피격입니다. 공중 피격 또는 KO는 air-knockdown을 재생합니다. KO는 9F에서 유지하고 회복 시 knockdown-get-up으로 이어 가세요. 이 전환에서 오른쪽 기준 월드 원점을 (−148, 0)px 옮기면 같은 누운 자세가 이어집니다. 좌우 반전 시 x의 부호도 바꾸세요.
• contactFrame은 참고 시트의 접촉 포즈 번호입니다. 공격 및 피격 판정 박스, 데미지, 이동 속도는 게임에서 설정하세요.
