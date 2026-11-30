'use strict';
// 대전에 들어가고 나올 때의 픽셀 페이드: 어두워짐(out) → 검은 화면(hold) → 밝아짐(in).
// 검은 화면이 되면 load() 로 아직 안 받은 파일을 받기 시작하고, 최소 holdMs 동안 + 다 받을 때까지 기다린다.
// 여기는 시간과 덮개 모양만 정한다. 그리기는 ui.js, 언제 시작할지는 main.js.
const TRANSITION = { outMs: 350, holdMs: 500, inMs: 350, maxHoldMs: 8000, maxStepMs: 50 };

function createTransition(cfg = TRANSITION) {
  let phase = 'idle', t = 0, load = null, ready = null;
  const tr = {
    get phase() { return phase; },
    get active() { return phase !== 'idle'; },
    // 화면이 덮인 정도 0~1
    get cover() {
      if (phase === 'out') return Math.min(1, t / cfg.outMs);
      if (phase === 'hold') return 1;
      if (phase === 'in') return Math.max(0, 1 - t / cfg.inMs);
      return 0;
    },
    // 최소 대기 시간이 지났는데 아직 받는 중
    get loading() { return phase === 'hold' && t >= cfg.holdMs; },

    // loader(): 검은 화면이 됐을 때 부른다. 다 받았는지 알려 주는 함수를 돌려줘야 한다
    start(loader) {
      load = loader;
      if (phase === 'out') return;
      t = tr.cover * cfg.outMs; // 밝아지던 중이면 지금 어둡기에서 이어서
      phase = 'out';
    },

    update(dt) {
      if (phase === 'idle') return;
      t += Math.min(dt, cfg.maxStepMs); // 멈칫한 긴 프레임에 검은 화면을 건너뛰지 않게
      if (phase === 'out' && t >= cfg.outMs) { phase = 'hold'; t = 0; ready = load(); }
      else if (phase === 'hold' && t >= cfg.holdMs && (ready() || t >= cfg.maxHoldMs)) { phase = 'in'; t = 0; }
      else if (phase === 'in' && t >= cfg.inMs) { phase = 'idle'; t = 0; }
    },
  };
  return tr;
}

// 픽셀 덮개: 칸 (x, y) 가 덮였는지. 왼쪽 위에서 오른쪽 아래로 번지면서 4×4 디더 무늬로 흩어진다
const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
function pixelCovered(x, y, cols, rows, cover) {
  const sweep = (x + y) / (cols + rows - 2);
  const dither = (BAYER4[(y % 4) * 4 + (x % 4)] + 0.5) / 16;
  return cover >= 1 || cover > sweep * 0.55 + dither * 0.45;
}
