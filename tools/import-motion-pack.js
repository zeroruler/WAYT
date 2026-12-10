'use strict';
// 모션 팩(투명 PNG 가로 스트립 + animations.json) → 게임 스프라이트 세트.
// 사용: node tools/import-motion-pack.js   (ffmpeg 필요 — 잡기 시트 이어 붙이기)
// 입력:  <pack>/animations.json, <pack>/sprites/*.png
// 출력:  assets/<set>/<anim>.png, assets/sprites-<set>.js  (SPRITE_DATA.<set> = {...})
//
// build-sprites.js(GIF → 시트)와 같은 메타 형식을 만든다: src, frames, fw, fh, delays, standHeight, anchor, ax, ay, boxes, (fx)
// 팩은 모든 시트가 같은 배율(1배)이라 standHeight 는 idle 첫 컷의 키 하나를 공통으로 쓴다.

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { probe, frames, bbox, encodePng } = require('./build-sprites');

// 배경 지우기 (도트 GIF 용): 테두리에서 flood fill + 다리 사이처럼 갇힌 배경은 큰 덩어리(minTrapped px 이상)만.
// build-sprites.js 의 keyOut 은 배경과 같은 색을 전부 지우는데, 수영복의 2×2 디더 점이 배경색과 같아서 구멍이 난다.
function keyOutBlobs(buf, w, h, minTrapped = 40) {
  const bg = [buf[0], buf[1], buf[2]];
  const d = (p) => Math.abs(buf[p * 4] - bg[0]) + Math.abs(buf[p * 4 + 1] - bg[1]) + Math.abs(buf[p * 4 + 2] - bg[2]);
  const seen = new Uint8Array(w * h);
  const fill = (starts, tol) => {
    const st = [], got = [];
    for (const p of starts) if (!seen[p] && d(p) <= tol) { seen[p] = 1; st.push(p); }
    while (st.length) {
      const p = st.pop(), x = p % w, y = (p / w) | 0; got.push(p);
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1])
        if (q >= 0 && !seen[q] && d(q) <= tol) { seen[q] = 1; st.push(q); }
    }
    return got;
  };
  const border = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) border.push(y * w, y * w + w - 1);
  for (const p of fill(border, 3)) buf[p * 4 + 3] = 0; // 수영복 가장자리 색이 배경과 11~16 차이라 거의 같은 색만
  for (let p = 0; p < w * h; p++) {
    if (seen[p] || d(p) > 3) continue;
    const blob = fill([p], 3);
    if (blob.length >= minTrapped) for (const q of blob) buf[q * 4 + 3] = 0;
  }
}

// 팩 애니 이름 → 게임 애니 이름. 기준점은 팩의 pivot 을 그대로 쓰되, 아래 예외만 따로 정한다.
//   anchor 'feet' : 프레임마다 bbox 아래(발)에 맞춤 — 시트에 수직 이동이 그려져 있고 게임이 y 를 움직이는 동작
//   fxPivot       : feet 이면서 x 는 pivot 고정 (점프: 제자리 수직 이동)
//   ayFromFrame   : 이 프레임 bbox 아래를 발 위치로 (공중 발차기: 점프 정점 높이에서 그린 그림)
//   ay            : 발 y 를 직접 지정 (던지기: 공통 캔버스의 바닥선)
// 모션 팩 표준 클립 이름 → 게임 애니 이름 (수영윤 팩 기준. 같은 도구로 만든 팩이면 그대로 맞는다)
const STANDARD_ANIMS = {
  idle: { from: 'idle' },
  walkForward: { from: 'walk-forward' },
  walkBack: { from: 'walk-backward' },
  crouch: { from: 'crouch' },
  standUp: { from: 'stand-up' },
  guard: { from: 'guard-up' },
  guardDown: { from: 'guard-down' },
  crouchWalkForward: { from: 'crouch-walk-forward' },
  crouchWalkBack: { from: 'crouch-walk-backward' },
  jump: { from: 'jump', anchor: 'feet', fxPivot: true },
  punch1: { from: 'single-1' },
  punch2: { from: 'single-2' },
  punch3: { from: 'single-3' },
  kick: { from: 'calf-kick' },
  crouchPunch: { from: 'crouch-jab' },
  jumpKick: { from: 'air-kick-v3', ayFromFrame: 0 },
  // 잡기 = 시도 3컷 + 헛잡기 4컷 (게임은 잡기 한 애니로 시작~회복을 그린다. 성공하면 throw 로 넘어감)
  grab: { from: ['grab-attempt', 'grab-whiff'] },
  throw: { from: 'grab-success-thrower', ayFromFrame: 0 },   // 공통 캔버스의 바닥선 = 첫 컷 발
  thrown: { from: 'grab-success-receiver', ayFromFrame: 0 },
  hit: { from: 'standing-hit' },
  hitLow: { from: 'low-hit' },
  crouchHit: { from: 'crouch-hit' },
  // 대시: 시트는 제자리 (referencePreviewOffsetX 는 미리보기용) → pivot 고정, 뒤 대시 홉은 그림대로
  dashForward: { from: 'dash-forward' },
  dashBack: { from: 'dash-backward' },
  // 다운·기상: JIN 과 같이 feet (게임이 날아가는 궤적을 그린다). 두 시트의 누운 컷 bbox 가 같아서 이어짐
  knockdown: { from: 'air-knockdown', anchor: 'feet' },
  wakeup: { from: 'knockdown-get-up', anchor: 'feet' },
};

// LEE: LEE-Guitar-Handoff (2026-12-03). 레이어(body → guitar → hands → effects)를 한 장으로 합치고,
// 따로 <anim>Fade 시트를 만든다: 화면에 보이는 기타 붉은 도장(tintMask)만 회색. 게임이 (1 - 남은 줄/6) 투명도로 겹쳐 색을 뺀다.
// bounds(발 위치 맞추기)는 body 만 잰다 (기타가 발 아래로 나가는 컷이 있어서). 3타 콤보는 한 장(14컷)을 나눔
const LEE_ANIMS = Object.assign({}, STANDARD_ANIMS, {
  punch1: { from: 'combo-1' }, punch2: { from: 'combo-2' }, punch3: { from: 'combo-3' },
  kick: { from: 'guitar-ground' }, crouchPunch: { from: 'guitar-crouch' }, jumpKick: { from: 'guitar-air', ayFromFrame: 0 },
  grab: { from: ['guitar-grab-attempt', 'guitar-grab-whiff'] },
  throw: { from: 'guitar-grab-thrower' }, thrown: { from: 'lee-thrown' },
  restring: { from: 'guitar-restring' },
});
const LEE_SLICES = { 'combo-1': ['guitar-combo', 0, 5, 4], 'combo-2': ['guitar-combo', 4, 5, 4], 'combo-3': ['guitar-combo', 8, 6, 4] };
// 게임은 grab 애니의 첫 판정 컷 하나만 쓴다
const LEE_CONTACT = { 'guitar-ground': 4, 'guitar-crouch': 4, 'guitar-air': 3, 'guitar-grab-attempt': 3 };
const SHELL = [0.28, 0.61, 0.11]; // 붉은 도장 → 회색 명도 가중치 (인수인계 문서)

function readLayered(packDir) {
  const M = JSON.parse(fs.readFileSync(path.join(packDir, 'motions.json'), 'utf8')).motions;
  const tmpDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'wayt-pack-'));
  const used = new Set(Object.values(LEE_ANIMS).flatMap((c) => [].concat(c.from)));
  const A = {};
  for (const name of used) {
    const [src, from, count, contact] = LEE_SLICES[name] || [name, 0, null, LEE_CONTACT[name]];
    const m = M[src];
    if (!m) continue;
    const [fw, fh] = m.frameSize, total = m.frameCount, n = count || total - from;
    const layers = {};
    for (const [k, f] of Object.entries(m.sheets)) layers[k] = readPng(path.join(packDir, f)).raw;
    const mask = m.tintMask ? readPng(path.join(packDir, m.tintMask)).raw : null;
    const W = fw * n, full = Buffer.alloc(W * fh * 4), fade = Buffer.alloc(W * fh * 4), body = Buffer.alloc(W * fh * 4);
    for (let y = 0; y < fh; y++) for (let x = 0; x < W; x++) {
      const p = (y * fw * total + from * fw + x) * 4, q = (y * W + x) * 4;
      for (const k of m.layerOrder) {
        const L = layers[k], a = L ? L[p + 3] / 255 : 0;
        if (!a) continue;
        const under = full[q + 3] / 255, out = a + under * (1 - a);
        for (let c = 0; c < 3; c++) full[q + c] = Math.round((L[p + c] * a + full[q + c] * under * (1 - a)) / out);
        full[q + 3] = Math.round(out * 255);
        if (k === 'body') layers.body.copy(body, q, p, p + 4);
        if (k === 'guitar' && mask && mask[p + 3]) {
          const g = Math.round(L[p] * SHELL[0] + L[p + 1] * SHELL[1] + L[p + 2] * SHELL[2]);
          fade.fill(g, q, q + 3); fade[q + 3] = Math.round(a * mask[p + 3]);
        } else if (a > 0.5) fade[q + 3] = 0; // 위 레이어(손·이펙트)에 가려진 곳은 칠하지 않음
      }
    }
    const image = path.join(tmpDir, name + '.png'), fadeImage = path.join(tmpDir, name + '-fade.png');
    fs.writeFileSync(image, encodePng(full, W, fh));
    fs.writeFileSync(fadeImage, encodePng(fade, W, fh));
    const bounds = [];
    for (let i = 0; i < n; i++) {
      const b = Buffer.alloc(fw * fh * 4);
      for (let y = 0; y < fh; y++) body.copy(b, y * fw * 4, (y * W + i * fw) * 4, (y * W + (i + 1) * fw) * 4);
      const bb = bbox(b, fw, fh); bounds.push([bb.x, bb.y, bb.w, bb.h]);
    }
    A[name] = { image, fadeImage, frameWidth: fw, frameHeight: fh, durationsMs: m.frameDurationsMs.slice(from, from + n), pivot: m.renderOrigin, bounds };
    if (contact) A[name].contactFrame = contact;
  }
  return A;
}

const PACKS = {
  dummy: { dir: 'scarecrow-hit', atlas: true },
  lee: { dir: 'LEE-Guitar-Handoff', layered: true, anims: LEE_ANIMS },
  // DONG: dong/ 폴더 (2026-12-03). 일어서기 시트와 헛잡기 시트는 없다 (잡기 시도 6컷이 대기 자세로 돌아옴)
  get dong() {
    const anims = Object.assign({}, STANDARD_ANIMS, { grab: { from: 'grab-attempt' } });
    delete anims.standUp;
    return { dir: 'dong', manifest: DONG_MANIFEST, prefix: 'DONGHOLEE-', anims };
  },
  soo: {
    dir: '수영윤-motion-pack',
    anims: STANDARD_ANIMS,
    // 팩 밖에서 따로 받은 그림 (assets/<set>/src/)
    //   gif:   배경색 GIF → 배경 지우고 시트로. 배율은 첫 컷의 키, 기준점은 첫 컷의 발 가운데
    //   strip: 이미 투명한 가로 스트립 PNG (frames 컷, 컷마다 delay ms)
    extra: {
      ultCall: { gif: 'ultCall.gif' },               // 궁: 파도 부르기 9컷 (5번 컷에서 바닥을 내리침)
      wave: { strip: 'wave.png', frames: 8, delay: 90 }, // 궁: 파도 (오른쪽으로 진행하는 그림, 루프)
    },
  },
  // YO: 팩을 받으면 프로젝트 폴더에 YO-motion-pack 으로 두고 이 스크립트를 실행 (없으면 건너뜀 → 게임은 임시 블록 몸)
  // 표준 클립 + 궁 'ult' (앞으로 전격을 쏘는 동작, contactFrame = 전격이 나가는 컷)
  yo: {
    dir: 'YO-motion-pack',
    anims: Object.assign({}, STANDARD_ANIMS, { ult: { from: 'ult' } }),
  },
  // KWON: 'KWON 모션팩' 폴더 (2026-12-03 교체. 파일 이름은 JIN-*.png 지만 KWON 그림. 3열 격자 시트 → readPack 이 가로 스트립으로 풂). 궁이 없어서 표준 클립만
  // 'thrown' 은 던지는 사람 기준으로 그리므로 팩의 단독용 JIN-thrown 이 아니라 grab-success-receiver 를 쓴다
  kwon: {
    dir: 'KWON 모션팩',
    anims: STANDARD_ANIMS,
  },
  // OMEN 세트 = M.E.K.K.A. 의 외형 (2026-12-03 교체). 'M.E.K.K.A./' 폴더의 MORU-*.png (JIN 기준표 레이아웃, json 없음)
  // 표준 클립 + 'ult' (해킹 동안 재생하는 상태 복원 6컷). 미리보기 GIF 는 안 씀
  get omen() {
    return { dir: 'M.E.K.K.A.', manifest: MEKKA_MANIFEST, prefix: 'MORU-', anims: Object.assign({}, STANDARD_ANIMS, { ult: { from: 'ultimate' } }) };
  },
  // YOO: 'YOO/' 폴더 (2026-12-05). hound-<이름>-sheet.png (가로 스트립, json 없음) + 같은 이름 GIF (컷 시간만 읽음). 일어서기 시트 없음
  get yoo() {
    const anims = Object.assign({}, STANDARD_ANIMS);
    delete anims.standUp;
    Object.assign(anims, { daggerStart: { from: 'dagger-start' }, daggerFly: { from: 'dagger-fly' }, daggerEnd: { from: 'dagger-end' } });
    return { dir: 'YOO', manifest: yooManifest(), prefix: 'hound-', anims };
  },
};

// YOO 팩: 셀 크기는 JIN 기준표와 같지만 시트마다 몸 위치가 달라서, 기준점은 대기 자세 컷의 bbox 에서 잰 값 (대기 bbox 왼쪽 + 50 = 몸 중심).
// 컷 시간은 같은 이름 GIF 의 delay. 3타 콤보는 한 장(9컷: 대기·준비·잽·가드 / 스트레이트 / 숙임·어퍼·회수·대기)을 나눔
// [게임이 찾는 이름]: [파일, 셀, 기준점, 접촉 컷(1부터), slice]
// idle 은 2026-12-05 교체: hound-idle-new.gif (2배 크기) → 반으로 줄인 hound-idle-new-sheet.png. 머리는 옛 대기와 같은 자리, 뒷발이 앞으로 들어옴
const YOO_CLIPS = {
  idle: ['idle-new', [120, 168], [62, 164]], 'walk-forward': ['walk-forward', [120, 168], [60, 164]], 'walk-backward': ['walk-backward', [120, 168], [60, 164]],
  crouch: ['crouch', [120, 168], [60, 164]], 'guard-up': ['guard-up', [120, 168], [60, 164]], 'guard-down': ['guard-down', [120, 168], [60, 164]],
  'crouch-walk-forward': ['crouch-walk-forward', [120, 168], [60, 164]], 'crouch-walk-backward': ['crouch-walk-backward', [120, 168], [60, 164]],
  jump: ['jump', [120, 256], [60, 252]],
  'single-1': ['combo-3-hit', [208, 168], [98, 164], 3, [0, 4]],
  'single-2': ['combo-3-hit', [208, 168], [98, 164], 2, [3, 3]],
  'single-3': ['combo-3-hit', [208, 168], [98, 164], 2, [5, 4]],
  'calf-kick': ['kick-ground', [208, 168], [92, 164], 4],
  'crouch-jab': ['crouch-jab', [208, 168], [104, 164], 3],
  'air-kick-v3': ['kick-air', [208, 256], [99, 252], 3], // 점프 정점 컷과 같은 그림 위치(+39)
  'grab-attempt': ['grab-attempt', [208, 168], [79, 164], 3], 'grab-whiff': ['grab-whiff', [208, 168], [79, 164]],
  'grab-success-thrower': ['throw-back-thrower', [480, 224], [231, 216]], // 마지막 컷(서 있는 자세) 기준
  'grab-success-receiver': ['throw-back-receiver', [480, 224], [231, 216]],
  'standing-hit': ['standing-hit', [208, 168], [79, 164]], 'low-hit': ['low-hit', [208, 168], [79, 164]], 'crouch-hit': ['crouch-hit', [208, 168], [79, 164]],
  'dash-forward': ['dash-forward', [208, 192], [106, 188]], 'dash-backward': ['dash-backward', [208, 192], [106, 188]],
  'air-knockdown': ['air-knockdown', [384, 256], [164, 252]], 'knockdown-get-up': ['knockdown-get-up', [384, 256], [164, 252]], // 기상 마지막 컷 기준, 누운 컷이 두 시트에서 같음
  // 궁: hound-dagger.gif (2배 크기, 12컷: 대기·웅크림·변신 | 단검 비행 4 | 다시 사람 5) → 반으로 줄인 sheet. 8~12컷은 상대를 돌아본 그림이라
  // 좌우를 뒤집어 둠 (게임이 도착하면 facing 을 뒤집으므로 화면에는 GIF 그대로). 비행 컷의 x 기준점은 단검 가운데
  'dagger-start': ['dagger', [384, 192], [86, 188], 0, [1, 2]],
  'dagger-fly': ['dagger', [384, 192], [100, 188], 0, [3, 1]],
  'dagger-end': ['dagger', [384, 192], [127, 188], 0, [7, 5]],
};
function yooManifest() {
  const M = {};
  for (const [name, [file, cell, pivot, contact, slice]] of Object.entries(YOO_CLIPS)) {
    const ms = probe(path.join(ROOT, 'YOO', 'hound-' + file + '.gif')).delays;
    M[name] = { file: file + '-sheet', cell, pivot, ms, contact, slice };
  }
  return M;
}

// DONG 팩: json 없이 PNG + 기준표 txt (dong/). 셀 크기·컷 시간은 기준표 값을 그대로 적고, 그림 영역은 잰다.
// 208 폭 셀은 대기 자세의 몸 중심이 x=104, 던지기 캔버스는 마지막 컷(서 있는 자세) 중심이 x=227.
// 3타 콤보는 한 장(14컷)이라 slice [첫 컷, 컷 수] 로 나눈다. contact: 판정 컷 (1부터, 나눈 뒤 기준)
const S = [60, 164], W = [104, 164], D = [104, 188], T = [227, 216], L = [192, 252];
const COMBO_MS = [140, 50, 70, 40, 50, 40, 70, 40, 70, 40, 110, 60, 60, 250];
const combo = (from, n) => ({ file: 'combo-three', cell: [208, 168], pivot: W, ms: COMBO_MS, slice: [from, n], contact: 3 });
const clip = (cell, pivot, ms, contact) => ({ cell, pivot, ms, contact });
const DONG_MANIFEST = {
  idle: clip([120, 168], S, [120, 120, 120, 120, 120, 120]),
  'walk-forward': clip([120, 168], S, [120, 120, 120, 120]),
  'walk-backward': clip([120, 168], S, [120, 120, 120, 120]),
  crouch: clip([120, 168], S, [220, 90, 90, 350]),
  'guard-up': clip([120, 168], S, [150, 70, 70, 250]),
  'guard-down': clip([120, 168], S, [150, 70, 70, 250]),
  'crouch-walk-forward': clip([120, 168], S, [130, 130, 130, 130]),
  'crouch-walk-backward': clip([120, 168], S, [130, 130, 130, 130]),
  jump: clip([120, 256], [60, 252], [140, 80, 40, 50, 50, 80, 50, 50, 40, 80, 350]),
  'single-1': combo(0, 5),
  'single-2': combo(4, 4),
  'single-3': combo(8, 6),
  'calf-kick': clip([208, 168], W, [170, 60, 70, 100, 70, 240], 4),
  'crouch-jab': Object.assign(clip([208, 168], W, [170, 60, 90, 70, 240], 3), { file: 'crouch-punch' }),
  'air-kick-v3': Object.assign(clip([208, 256], [104, 252], [90, 70, 110, 80, 150], 3), { file: 'air-kick' }),
  'grab-attempt': clip([208, 168], W, [220, 80, 100, 130, 100, 330], 4),
  'grab-success-thrower': Object.assign(clip([480, 224], T, [90, 110, 100, 80, 80, 80, 100, 520]), { file: 'throw-back' }),
  'grab-success-receiver': Object.assign(clip([480, 224], T, [90, 110, 100, 80, 80, 80, 100, 520]), { file: 'thrown-back' }),
  'standing-hit': clip([208, 168], W, [260, 100, 70, 340]),
  'low-hit': clip([208, 168], W, [240, 110, 90, 350]),
  'crouch-hit': clip([208, 168], W, [260, 100, 70, 340]),
  'dash-forward': clip([208, 192], D, [250, 60, 40, 60, 70, 350]),
  'dash-backward': clip([208, 192], D, [250, 60, 40, 60, 70, 350]),
  'air-knockdown': clip([384, 256], L, [160, 60, 40, 50, 50, 50, 60, 50, 650]),
  'knockdown-get-up': clip([384, 256], L, [340, 110, 100, 130, 90, 450]),
};

// M.E.K.K.A. 팩: PNG + 기준표 txt. 셀 크기는 기준표, 기준점(pivot)·접촉 컷은 STANDARD_LAYOUT 과 같고, 컷 시간은 게임 표준 값.
// [게임이 찾는 이름]: [셀, 컷 수, ms, 파일 이름(다를 때)]
const MEKKA_CLIPS = {
  idle: [[120, 168], 6, 120], 'walk-forward': [[120, 168], 4, 120], 'walk-backward': [[120, 168], 4, 120],
  crouch: [[120, 168], 4, 70], 'stand-up': [[120, 168], 4, 70], 'guard-up': [[120, 168], 4, 60], 'guard-down': [[120, 168], 4, 60],
  'crouch-walk-forward': [[120, 168], 4, 130], 'crouch-walk-backward': [[120, 168], 4, 130], jump: [[120, 256], 11, 100],
  'single-1': [[208, 168], 5, 60], 'single-2': [[208, 168], 5, 60], 'single-3': [[208, 168], 5, 70],
  'calf-kick': [[208, 168], 6, 70], 'crouch-jab': [[208, 168], 5, 60], 'air-kick-v3': [[208, 256], 5, 70, 'air-kick'],
  'grab-attempt': [[208, 168], 3, 70], 'grab-whiff': [[208, 168], 4, 70],
  'grab-success-thrower': [[480, 224], 8, 90], 'grab-success-receiver': [[480, 224], 8, 90],
  'standing-hit': [[208, 168], 4, 80], 'low-hit': [[208, 168], 4, 80], 'crouch-hit': [[208, 168], 4, 80],
  'dash-forward': [[208, 192], 6, 80], 'dash-backward': [[208, 192], 6, 80],
  'air-knockdown': [[384, 256], 9, 90], 'knockdown-get-up': [[384, 256], 6, 100],
  ultimate: [[224, 192], 6, 160],
};
// STANDARD_LAYOUT 은 아래에서 정의되므로 팩을 만들 때(PACKS 를 돌 때) 읽는다
const MEKKA_MANIFEST = {};
function fillMekkaManifest() {
  for (const [name, [cell, n, ms, file]] of Object.entries(MEKKA_CLIPS)) {
    const L = name === 'ultimate' ? [112, 188] : STANDARD_LAYOUT[name]; // 궁: 1컷(대기 자세)의 몸 위치에 맞춤
    MEKKA_MANIFEST[name] = { cell, pivot: [L[0], L[1]], ms: Array(n).fill(ms), file: file || name, contact: L[2] };
  }
}

function readManifest(packDir, cfg) {
  const tmpDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'wayt-pack-'));
  const A = {};
  for (const [name, m] of Object.entries(cfg.manifest)) {
    let image = cfg.prefix + (m.file || name) + '.png';
    const [fw, fh] = m.cell;
    let cuts = cutStrip(path.join(packDir, image), fw, fh, m.ms.length);
    let ms = m.ms;
    if (m.slice) {
      const [from, n] = m.slice;
      cuts = cuts.slice(from, from + n); ms = ms.slice(from, from + n);
      const sheet = Buffer.alloc(fw * n * fh * 4);
      cuts.forEach((c, i) => { for (let y = 0; y < fh; y++) c.b.copy(sheet, (y * fw * n + i * fw) * 4, y * fw * 4, (y + 1) * fw * 4); });
      image = path.join(tmpDir, name + '.png');
      fs.writeFileSync(image, encodePng(sheet, fw * n, fh));
    }
    A[name] = { image, frameWidth: fw, frameHeight: fh, durationsMs: ms, pivot: m.pivot, bounds: cuts.map((c) => [c.bb.x, c.bb.y, c.bb.w, c.bb.h]) };
    if (m.contact) A[name].contactFrame = m.contact;
  }
  return A;
}

// 가로 스트립 PNG → RGBA 버퍼
function readPng(file) {
  const { w, h } = probe(file);
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 });
  return { w, h, raw };
}

function buildExtra(set, name, c) {
  const srcDir = path.join(ROOT, 'assets', set, 'src');
  const out = path.join(ROOT, 'assets', set, name + '.png');
  if (c.strip) {
    const file = path.join(srcDir, c.strip);
    const { w, h, raw } = readPng(file);
    const fw = w / c.frames;
    if (fw !== Math.round(fw)) throw new Error(name + ': 폭이 컷 수로 나눠지지 않음');
    const boxes = [];
    for (let i = 0; i < c.frames; i++) {
      const b = Buffer.alloc(fw * h * 4);
      for (let y = 0; y < h; y++) raw.copy(b, y * fw * 4, (y * w + i * fw) * 4, (y * w + (i + 1) * fw) * 4);
      const bb = bbox(b, fw, h);
      boxes.push([bb.x, bb.y, bb.w, bb.h]);
    }
    fs.copyFileSync(file, out);
    const bottom = Math.max(...boxes.map((b) => b[1] + b[3]));
    return { src: 'assets/' + set + '/' + name + '.png', frames: c.frames, fw, fh: h, delays: boxes.map(() => c.delay),
      standHeight: bottom, anchor: 'fixed', ax: fw / 2, ay: bottom, boxes };
  }
  const file = path.join(srcDir, c.gif);
  const { w, h, n, delays } = probe(file);
  const fr = frames(file, w, h, n);
  fr.forEach((b) => keyOutBlobs(b, w, h));
  const bx = fr.map((b) => bbox(b, w, h));
  const u = bx.reduce((a, b) => ({ x0: Math.min(a.x0, b.x), y0: Math.min(a.y0, b.y), x1: Math.max(a.x1, b.x + b.w), y1: Math.max(a.y1, b.y + b.h) }),
    { x0: w, y0: h, x1: 0, y1: 0 });
  const cw = u.x1 - u.x0, ch = u.y1 - u.y0;
  const sheet = Buffer.alloc(cw * n * ch * 4);
  for (let i = 0; i < n; i++) for (let y = 0; y < ch; y++)
    fr[i].copy(sheet, (y * cw * n + i * cw) * 4, ((y + u.y0) * w + u.x0) * 4, ((y + u.y0) * w + u.x1) * 4);
  fs.writeFileSync(out, encodePng(sheet, cw * n, ch));
  const r = bx[0];
  return { src: 'assets/' + set + '/' + name + '.png', frames: n, fw: cw, fh: ch, delays, standHeight: r.h, anchor: 'fixed',
    ax: +(r.x + r.w / 2 - u.x0).toFixed(1), ay: r.y + r.h - u.y0, boxes: bx.map((b) => [b.x - u.x0, b.y - u.y0, b.w, b.h]) };
}

// 팩 json 두 형식:
//   animations.json (수영윤 팩): { animations: { 이름: { image, frameWidth, frameHeight, durationsMs, pivot, bounds, contactFrame } } }
//   motions.json    (KWON 팩):   { columns, pivotPxTopLeft, motions: [{ file: '시트/<접두어>-이름.png', frameWidth, frameHeight, frames, previewFrameMs, activeFrame }] }
//     시트는 columns 열 격자. 모든 동작이 같은 셀·기준점이고, bounds 는 그림에서 잰다
const STANDARD_LAYOUT = { // 수영윤 팩 animations.json 의 pivot / contactFrame(1부터)
  idle: [60, 164], 'walk-forward': [60, 164], 'walk-backward': [60, 164], 'crouch-walk-forward': [60, 164], 'crouch-walk-backward': [60, 164],
  'dash-forward': [104, 188], 'dash-backward': [104, 188], 'guard-up': [60, 164], 'guard-down': [60, 164], crouch: [60, 164], 'stand-up': [60, 164],
  jump: [60, 252],
  'single-1': [80, 164, 3], 'single-2': [80, 164, 3], 'single-3': [80, 164, 3], 'crouch-jab': [80, 164, 3], 'calf-kick': [80, 164, 4],
  'air-kick-v3': [80, 252, 3], 'grab-attempt': [80, 164, 3], 'grab-whiff': [80, 164],
  'grab-success-thrower': [220, 188], 'grab-success-receiver': [220, 188], thrown: [220, 188],
  'standing-hit': [80, 164], 'low-hit': [80, 164], 'crouch-hit': [80, 164],
  'air-knockdown': [315, 252], 'knockdown-get-up': [167, 252],
};

function packJson(packDir) {
  for (const f of ['animations.json', 'motions.json']) if (fs.existsSync(path.join(packDir, f))) return f;
  return null;
}

// 스트립 → 컷마다 { b: RGBA, bb: bbox }
function cutStrip(file, fw, fh, n) {
  const { w, h, raw } = readPng(file);
  if (w !== fw * n || h !== fh) throw new Error(path.basename(file) + ': 그림 크기 ' + w + 'x' + h + ' 가 cell×frames 와 다름');
  const cuts = [];
  for (let i = 0; i < n; i++) {
    const b = Buffer.alloc(fw * fh * 4);
    for (let y = 0; y < fh; y++) raw.copy(b, y * fw * 4, (y * w + i * fw) * 4, (y * w + (i + 1) * fw) * 4);
    cuts.push({ b, bb: bbox(b, fw, fh) });
  }
  return cuts;
}

function readPack(packDir, cfg = {}) {
  if (cfg.layered) return readLayered(packDir);
  if (cfg.manifest) return readManifest(packDir, cfg);
  const file = packJson(packDir);
  const pack = JSON.parse(fs.readFileSync(path.join(packDir, file), 'utf8'));
  if (file === 'animations.json') return pack.animations;
  const tmpDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'wayt-pack-'));
  const A = {};
  for (const m of pack.motions) {
    const name = path.basename(m.file, '.png').replace(/^[A-Z]+-/, '');
    const fw = m.frameWidth, fh = m.frameHeight, n = m.frames, cols = pack.columns;
    const grid = readPng(path.join(packDir, m.file));
    if (grid.w !== fw * cols || grid.h !== fh * Math.ceil(n / cols)) throw new Error(m.file + ': 그림 크기 ' + grid.w + 'x' + grid.h + ' 가 격자와 다름');
    const strip = Buffer.alloc(fw * n * fh * 4), bounds = [];
    for (let i = 0; i < n; i++) {
      const cut = Buffer.alloc(fw * fh * 4), x = (i % cols) * fw, y0 = Math.floor(i / cols) * fh;
      for (let y = 0; y < fh; y++) {
        grid.raw.copy(cut, y * fw * 4, ((y0 + y) * grid.w + x) * 4, ((y0 + y) * grid.w + x + fw) * 4);
        cut.copy(strip, (y * fw * n + i * fw) * 4, y * fw * 4, (y + 1) * fw * 4);
      }
      const bb = bbox(cut, fw, fh); bounds.push([bb.x, bb.y, bb.w, bb.h]);
    }
    const image = path.join(tmpDir, name + '.png');
    fs.writeFileSync(image, encodePng(strip, fw * n, fh));
    A[name] = { image, frameWidth: fw, frameHeight: fh, durationsMs: m.previewFrameMs, pivot: pack.pivotPxTopLeft, bounds };
    if (m.activeFrame) A[name].contactFrame = m.activeFrame;
  }
  return A;
}

function writeStrip(srcs, out) {
  if (srcs.length === 1) fs.copyFileSync(srcs[0], out);
  else execFileSync('ffmpeg', ['-v', 'error', '-y', ...srcs.flatMap((s) => ['-i', s]),
    '-filter_complex', 'hstack=inputs=' + srcs.length, '-frames:v', '1', '-pix_fmt', 'rgba', out]);
}

// 허수아비 (scarecrow-hit/, 2026-12-04): animations.json 의 아틀라스 조각을 가상 캔버스 위치대로 같은 크기 칸에 놓고 반으로 줄인다.
// visible:false 컷은 빈 칸. 대기 idle.png (512×768) 는 따로 받은 한 장 — IDLE_AT 은 기상 마지막 컷(서 있는 자세)과 겹치는 위치
const CROP = { x: 170, y: 608, w: 980, h: 736 }; // 모든 컷이 들어가는 캔버스 구역
const IDLE_AT = [643, 595];
const ATLAS_CLIPS = { hitHigh: 'high-hit', hitLow: 'low-hit', fall: 'grab-fall', getup: 'blink-get-up' };
const IDLE_BOX = [671, 618, 453, 719];

function buildAtlas(set, cfg) {
  const packDir = path.join(ROOT, cfg.dir);
  const pack = JSON.parse(fs.readFileSync(path.join(packDir, 'animations.json'), 'utf8'));
  const outDir = path.join(ROOT, 'assets', set);
  fs.mkdirSync(outDir, { recursive: true });
  const fw = CROP.w / 2, fh = CROP.h / 2;
  const standHeight = IDLE_BOX[3] / 2, ax = (pack.clips[0].anchorX - CROP.x) / 2, ay = (pack.groundY - CROP.y) / 2;
  const meta = {};
  const write = (name, source, list) => { // list: [{ sx, sy, w, h, cx, cy, ms, visible }]
    const img = readPng(path.join(packDir, source));
    const sheet = Buffer.alloc(fw * list.length * fh * 4), boxes = [];
    list.forEach((f, i) => {
      const cell = Buffer.alloc(CROP.w * CROP.h * 4);
      if (f.visible) for (let y = 0; y < f.h; y++) {
        const ty = f.cy - CROP.y + y, p = ((f.sy + y) * img.w + f.sx) * 4;
        if (ty >= 0 && ty < CROP.h) img.raw.copy(cell, (ty * CROP.w + f.cx - CROP.x) * 4, p, p + f.w * 4); // 구역 밖의 줄은 투명 여백 (idle.png)
      }
      const half = Buffer.alloc(fw * fh * 4); // 2×2 평균 (투명한 점의 색은 섞이지 않게 알파로 가중)
      for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
        const ps = [0, 4, CROP.w * 4, CROP.w * 4 + 4].map((d) => (y * 2 * CROP.w + x * 2) * 4 + d);
        const a = ps.reduce((s, p) => s + cell[p + 3], 0), q = (y * fw + x) * 4;
        if (!a) continue;
        for (let c = 0; c < 3; c++) half[q + c] = Math.round(ps.reduce((s, p) => s + cell[p + c] * cell[p + 3], 0) / a);
        half[q + 3] = Math.round(a / 4);
      }
      const bb = bbox(half, fw, fh);
      boxes.push(bb ? [bb.x, bb.y, bb.w, bb.h] : [Math.round(ax), Math.round(ay), 1, 1]);
      for (let y = 0; y < fh; y++) half.copy(sheet, (y * fw * list.length + i * fw) * 4, y * fw * 4, (y + 1) * fw * 4);
    });
    fs.writeFileSync(path.join(outDir, name + '.png'), encodePng(sheet, fw * list.length, fh));
    meta[name] = { src: 'assets/' + set + '/' + name + '.png', frames: list.length, fw, fh, delays: list.map((f) => f.ms), standHeight, anchor: 'fixed', ax, ay, boxes };
    console.log(name.padEnd(18), list.length + 'f', fw + 'x' + fh);
  };

  write('idle', 'idle.png', [{ sx: 0, sy: 0, w: 512, h: 768, cx: IDLE_AT[0], cy: IDLE_AT[1], ms: 120, visible: true }]);
  for (const [name, id] of Object.entries(ATLAS_CLIPS)) {
    const clip = pack.clips.find((c) => c.id === id);
    write(name, clip.image, clip.frames.map((f) => ({ sx: f.atlasX, sy: f.atlasY, w: f.width, h: f.height, cx: f.canvasX, cy: f.canvasY, ms: f.durationMs, visible: f.visible })));
  }
  return meta;
}

function buildPack(set, cfg) {
  if (cfg.atlas) return buildAtlas(set, cfg);
  const packDir = path.join(ROOT, cfg.dir);
  const A = readPack(packDir, cfg);
  const outDir = path.join(ROOT, 'assets', set);
  fs.mkdirSync(outDir, { recursive: true });
  const idle = A.idle;
  const standHeight = idle.bounds[0][3]; // 기본: idle 첫 컷의 키
  const meta = {};

  for (const [name, c] of Object.entries(cfg.anims)) {
    const missing = [].concat(c.from).filter((k) => !A[k]);
    if (missing.length) { console.warn('  ! ' + set + ': 팩에 ' + missing.join(', ') + ' 없음 → ' + name + ' 건너뜀 (게임은 그 동작을 임시 몸으로 그림)'); continue; }
    const parts = [].concat(c.from).map((k) => A[k]);
    const a = parts[0];
    for (const p of parts) if (p.frameWidth !== a.frameWidth || p.frameHeight !== a.frameHeight || p.pivot.join() !== a.pivot.join())
      throw new Error(name + ': 이어 붙일 시트의 셀 크기/기준점이 다름');
    const out = path.join(outDir, name + '.png');
    const srcs = parts.map((p) => path.resolve(packDir, p.image)); // resolve: readPack 이 새로 만든 스트립은 절대 경로
    writeStrip(srcs, out);

    const boxes = parts.flatMap((p) => p.bounds);
    const m = {
      src: 'assets/' + set + '/' + name + '.png',
      frames: boxes.length, fw: a.frameWidth, fh: a.frameHeight,
      delays: parts.flatMap((p) => p.durationsMs),
      standHeight,
      anchor: c.anchor || 'fixed',
      ax: a.pivot[0],
      ay: c.ay != null ? c.ay : c.ayFromFrame != null ? boxes[c.ayFromFrame][1] + boxes[c.ayFromFrame][3] : a.pivot[1],
      boxes,
    };
    if (c.fxPivot) m.fx = boxes.map(() => a.pivot[0]);
    if (a.contactFrame) m.contact = a.contactFrame - 1; // 접촉(판정) 컷, 0부터 — render.js 가 이걸로 공격 프레임 맵을 만든다
    meta[name] = m;
    if (a.fadeImage) { // 같은 컷 구성의 겹침 시트
      writeStrip(parts.map((p) => p.fadeImage), path.join(outDir, name + '-fade.png'));
      meta[name + 'Fade'] = Object.assign({}, m, { src: 'assets/' + set + '/' + name + '-fade.png' });
    }
    console.log(name.padEnd(18), m.frames + 'f', m.fw + 'x' + m.fh, m.anchor);
  }

  for (const [name, c] of Object.entries(cfg.extra || {})) {
    const m = meta[name] = buildExtra(set, name, c);
    console.log(name.padEnd(18), m.frames + 'f', m.fw + 'x' + m.fh, 'stand', m.standHeight, m.delays.join(','));
  }

  return meta;
}

fillMekkaManifest();

// 모든 팩 → assets/sprites-packs.js 하나 (index.html 이 불러옴). 폴더가 아직 없는 팩은 건너뜀
let out = "'use strict';\n// 자동 생성: node tools/import-motion-pack.js — 직접 고치지 말 것\n";
for (const [set, cfg] of Object.entries(PACKS)) {
  if (!(cfg.manifest ? fs.existsSync(path.join(ROOT, cfg.dir)) : packJson(path.join(ROOT, cfg.dir)))) { console.log(set + ': ' + cfg.dir + ' 없음 → 건너뜀'); continue; }
  console.log('[' + set + ']');
  out += 'SPRITE_DATA.' + set + ' = ' + JSON.stringify(buildPack(set, cfg), null, 1) + ';\n';
}
fs.writeFileSync(path.join(ROOT, 'assets', 'sprites-packs.js'), out);
console.log('wrote assets/sprites-packs.js');
