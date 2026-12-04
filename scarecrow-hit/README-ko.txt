허수아비 피격·기상 모션 4종

high-hit.png       서서 상단 피격. 펀치에 맞아 머리와 상체가 젖혀집니다. 4프레임.
low-hit.png        서서 하단 피격. 발차기나 앉아서 펀치를 맞아 말뚝이 휩니다. 4프레임.
grab-fall.png      잡혀 넘어짐. 뒤로 기울다 누운 자세로 끝납니다. 7프레임.
blink-get-up.png   제자리에서 누운 채 세 번 깜빡인 뒤 바로 대기 자세로 전환합니다. 7프레임.

animations.json의 frames 순서대로 atlasX, atlasY, width, height 영역을
읽어 가상 캔버스의 canvasX, canvasY에 그리고 durationMs 동안 표시하세요.
visible이 false인 프레임은 그리지 않고 지정 시간만 기다립니다.
각 모션은 한 번 재생합니다. anchorX와 groundY가 배치 기준입니다.

grab-fall 마지막 프레임과 blink-get-up 첫 프레임은 같은 위치의 같은 자세입니다.
기상을 시작할 때 좌표를 바꿀 필요가 없습니다. 기상 마지막 프레임이 끝나면
기존 대기 루프로 전환하세요. 재생 시간은 허수아비 모션에 맞춰 정했습니다.
