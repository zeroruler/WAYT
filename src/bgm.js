'use strict';
// 배경음악. 어떤 화면에서 어떤 곡을 틀지(sceneTrack)와 재생기(createBgm). 게임 시뮬레이션과는 무관하다.
//   로비(메뉴·캐릭터 선택): lobby 반복
//   1·2라운드: forest / pixel 을 한 번씩 (순서는 대전 seed 로 정함 → 온라인에서 두 사람이 같은 곡). 1라운드 곡은 VS 화면부터
//   3라운드: 항상 final (무승부로 늘어난 라운드도 final 을 이어서)
const BGM = {
  volume: 0.3,       // 전체 음량 (0~1). 크지 않게
  fadeOut: 300,      // ms. 화면 전환의 어두워지는 시간(TRANSITION.outMs)보다 짧아야 검은 화면 전에 조용해짐
  fadeIn: 200,
  // gain: 곡마다 녹음 크기가 달라 맞추는 값 (평균 음량: lobby -20.0 / final -18.3 / forest -17.7 / pixel -17.9 dB)
  tracks: {
    lobby:  { src: 'assets/bgm/lobby.mp3',  gain: 1 },    // Circuit Breaker
    forest: { src: 'assets/bgm/forest.mp3', gain: 0.77 }, // Forest Showdown
    pixel:  { src: 'assets/bgm/pixel.mp3',  gain: 0.79 }, // Pixel Showdown
    final:  { src: 'assets/bgm/final.mp3',  gain: 0.82 }, // Final Showdown
  },
};

function roundTrack(round, seed) {
  if (round >= 3) return 'final';
  const flip = Math.imul(seed | 0, 0x9e3779b1) >>> 31;
  return ['forest', 'pixel'][(round - 1) ^ flip];
}
const matchTracks = (seed) => [1, 2, 3].map((r) => roundTrack(r, seed));
function sceneTrack(scene, round, seed) {
  if (scene === 'versus') return roundTrack(1, seed);
  if (scene === 'game') return roundTrack(round, seed);
  return 'lobby';
}

// 처형 연출 t 프레임째의 음량 배율. E = ult.execute. 영상(소리 있음)은 보이기 12프레임 전부터 재생되고(render.js EXEC_PREROLL),
// 끄는 데 fadeOut(18프레임) 이 걸리므로 그만큼 더 일찍 끄기 시작한다. 영상 밖은 평소 음량
function executionDuck(t, E) {
  const dark = E.motion + E.fadeOut;
  return t >= dark - 30 && t < dark + E.video ? 0 : 1;
}

// audio: HTMLAudioElement 하나를 계속 쓴다 (한 번 재생이 허락되면 곡을 바꿔도 계속 재생됨)
// load(src): 파일을 받아 재생할 주소를 돌려주는 Promise
function createBgm({ audio, load }) {
  const urls = {}, loading = {};
  let current = null, level = 0, duckLevel = 1, hidden = false, held = false;
  audio.loop = true;

  function play() {
    if (hidden || held) return;
    const p = audio.play();
    if (p && p.catch) p.catch(() => {}); // 첫 키·클릭 전에는 브라우저가 막는다 → unlock 에서 다시
  }

  return {
    // 받아 두기 시작하고, 다 끝났는지 알려 주는 함수를 돌려준다. 실패해도 '끝남'(주소로 바로 재생), 다음에 다시 시도
    preload(ids) {
      for (const id of ids) {
        if (urls[id] || loading[id]) continue;
        loading[id] = true;
        load(BGM.tracks[id].src).then((url) => { urls[id] = url; }, () => {}).then(() => { loading[id] = false; });
      }
      return () => ids.every((id) => !loading[id]);
    },

    // 사용자가 키를 누르거나 클릭했을 때마다 부른다
    unlock() { if (current && audio.paused) play(); },

    // 탭이 안 보이게/보이게 될 때. 숨은 탭은 화면 프레임이 멈추므로 여기서 바로 멈춘다. 다시 보이면 이어서
    setHidden(h) {
      hidden = h;
      if (hidden) audio.pause();
      else if (current && audio.paused) play();
    },

    // 잠깐 멈춤 (OMEN 해킹 소리가 대신 나오는 동안). 풀면 멈춘 자리부터 이어서
    setHold(h) {
      if (held === h) return;
      held = h;
      if (held) audio.pause();
      else if (current && audio.paused) play();
    },

    // 매 화면 프레임. want: 틀고 싶은 곡 (null = 조용히). 다른 곡을 원하면 줄여서 멈춘 뒤 처음부터 새로 튼다
    update(dt, want, duck = 1) {
      if (want !== current) {
        level = current ? Math.max(0, level - dt / BGM.fadeOut) : 0;
        if (level === 0) {
          audio.pause();
          current = want;
          if (current) {
            audio.src = urls[current] || BGM.tracks[current].src;
            audio.currentTime = 0;
            audio.volume = 0;
            play();
          }
        }
      } else if (current) level = Math.min(1, level + dt / BGM.fadeIn);
      const d = dt / BGM.fadeOut;
      duckLevel += Math.max(-d, Math.min(d, duck - duckLevel));
      if (current) audio.volume = Math.max(0, Math.min(1, BGM.volume * BGM.tracks[current].gain * level * duckLevel));
    },
  };
}
