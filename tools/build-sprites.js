'use strict';
// GIF 모션 → 배경 제거된 PNG 스프라이트 시트 + 메타데이터(JSON/JS).
// 사용: node tools/build-sprites.js   (ffmpeg / ffprobe 필요)
// 입력:  assets/<char>/src/<anim>.gif
// 출력:  assets/<char>/<anim>.png (프레임 가로 나열), assets/<char>/sprites.js (메타데이터)
//
// GIF마다 그려진 배율이 달라서, 애니메이션마다 "서 있는 키(px)"를 재서 배율을 맞춘다.

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');

// 애니메이션별 기준 설정
//   ref:    서 있는 키/중심을 잴 기준 프레임 (음수는 끝에서부터)
//   anchor: 'fixed'  기준 프레임의 발/중심에 고정 (애니 속 이동이 그대로 보임)
//           'feet'   프레임마다 발(아래 끝)과 중심을 캐릭터 위치에 맞춤 (게임이 위치를 움직이는 동작)
//   alignTo:    [애니, 프레임] 이 애니의 기준 프레임을 그 애니의 그 프레임 자리에 맞춤 (앉은 자세 → 앉아서 펀치)
//   headX:      x 를 프레임마다 머리 위치로 (다리를 뻗거나 그림 속에서 이동해도 몸이 밀려 보이지 않게)
//   anchorX:'tall'   키 큰 기둥(서 있는 사람)의 중심을 x 기준으로 (상대가 같이 그려진 잡기용)
//   heightFrom: 다른 애니의 배율을 빌려 씀 (서 있는 프레임이 없는 경우)
//   subtract:   던지기 GIF에 그려진 상대를 지움 (그 애니를 위에 그려 메운다)
//   shareWith:  다른 애니와 크롭·기준점·배율을 공유 (프레임 단위로 겹쳐 그리기 위해)
//   solo:       투명 배경 가로 스트립 파일 (src/ 안). GIF 대신 이 그림을 프레임으로 쓴다 (컷 수·타이밍·캔버스는 GIF 기준).
//               두 사람이 같이 그려진 던지기 GIF 에서 던지는 사람만 따로 받은 것 → subtract 로 지울 필요가 없어 구멍이 안 생김.
//               스트립은 GIF 캔버스 크기에 맞춰 늘린다 (원본이 GIF 와 같은 크기면 그대로)
//   gif:        다른 이름의 GIF 를 쓴다 (한 GIF 를 여러 애니로 나눌 때)
//   frames:     [처음, 끝] 컷 구간만 쓴다 (양 끝 포함, 0부터)
//   fxList:     컷마다 몸 중심 x (GIF 좌표). 그림 속 이동을 게임 위치 이동으로 대신할 때 (GYU 궁 구르기: 그림은 몸 중심에 고정)
//   pick:       쓸 컷 번호 목록 (같은 컷을 두 번 넣어 짝 애니와 컷 수를 맞출 때)
//   keyTol:     배경 지우기 허용 색 차이 (기본 18). 배경에 잡티가 있는 GIF 용
const CHARS = {
  jin: {
    idle:        { ref: 0, anchor: 'fixed' },
    walkForward: { ref: 0, anchor: 'fixed' },
    walkBack:    { ref: 0, anchor: 'fixed' },
    crouch:      { ref: 0, anchor: 'fixed' },
    guard:       { ref: 0, anchor: 'fixed' },
    jump:        { ref: 0, anchor: 'feet', headX: true },
    punch1:      { ref: 0, anchor: 'fixed' },
    punch2:      { ref: 0, anchor: 'fixed' },
    punch3:      { ref: 0, anchor: 'fixed' },
    kick:        { ref: 0, anchor: 'fixed' },
    grab:        { ref: 0, anchor: 'fixed' },
    throw:       { ref: -1, anchor: 'fixed', anchorX: 'tall', subtract: 'thrown' },
    thrown:      { ref: 0, anchor: 'fixed', shareWith: 'throw' },   // 던져지는 JIN (throw 와 같은 캔버스)
    jumpKick:    { ref: 0, anchor: 'feet', headX: true },
    crouchPunch: { ref: 0, anchor: 'fixed', heightFrom: 'crouch', alignTo: ['crouch', 3] },
    crouchHit:   { ref: 0, anchor: 'fixed', heightFrom: 'crouch', alignTo: ['crouch', 3] },
    crouchWalkForward: { ref: 0, anchor: 'fixed', heightFrom: 'crouch', alignTo: ['crouch', 3] },
    crouchWalkBack:    { ref: 0, anchor: 'fixed', heightFrom: 'crouch', alignTo: ['crouch', 3] },
    hit:         { ref: 0, anchor: 'fixed' },
    hitLow:      { ref: 0, anchor: 'fixed' },   // 하체 피격 (발차기·앉아서 펀치)
    // 대시: 그림 속에서도 앞/뒤로 움직이므로 x 는 프레임마다 머리 기준(게임 이동과 이중으로 움직이지 않게), y 는 바닥 고정(뒤 대시의 홉이 보이게)
    dashForward: { ref: 0, anchor: 'fixed', headX: true },
    dashBack:    { ref: 0, anchor: 'fixed', headX: true },
    knockdown:   { ref: 0, anchor: 'feet', heightFrom: 'wakeup' },
    wakeup:      { ref: -1, anchor: 'feet' },
    // 궁(풀 펌프) 중 외형: 깃털 코트 (render.js ULT_ANIMS 가 idle/걷기를 이것으로 바꿔 그린다)
    ultIdle:        { ref: 0, anchor: 'fixed' },
    ultWalkForward: { ref: 0, anchor: 'fixed' },
    ultWalkBack:    { ref: 0, anchor: 'fixed' },
    ultJump:        { ref: 0, anchor: 'feet', headX: true },
    ultJumpKick:    { ref: 0, anchor: 'feet', headX: true },
    ultCombo:       { ref: 0, anchor: 'fixed' },
    ultKick:        { ref: 0, anchor: 'fixed' },
    ultGuard:       { ref: 0, anchor: 'fixed' },
    ultCrouch:      { ref: 0, anchor: 'fixed' },
    // 앉아 걷기: 기본 JIN 과 같은 방식 — 궁 앉기 GIF 의 배율을 빌리고 앉은 자세(3컷) 자리에 맞춤
    ultCrouchWalkForward: { ref: 0, anchor: 'fixed', heightFrom: 'ultCrouch', alignTo: ['ultCrouch', 3] },
    ultCrouchWalkBack:    { ref: 0, anchor: 'fixed', heightFrom: 'ultCrouch', alignTo: ['ultCrouch', 3] },
    ultCrouchPunch: { ref: 0, anchor: 'fixed', heightFrom: 'ultCrouch', alignTo: ['ultCrouch', 3] },
    ultCrouchHit:   { ref: 0, anchor: 'fixed', heightFrom: 'ultCrouch', alignTo: ['ultCrouch', 3] },
    ultHit:         { ref: 0, anchor: 'fixed' },   // 서서 피격 (머리)
    ultHitLow:      { ref: 0, anchor: 'fixed' },   // 서서 피격 (다리)
    ultGrab:        { ref: 0, anchor: 'fixed' },   // 3컷 (준비 → 뻗기 → 쭉 뻗기). 헛잡기 회복은 render.js 에서 거꾸로 재생
    ultThrow:       { ref: -1, anchor: 'fixed', anchorX: 'tall', solo: 'ultThrowSolo.png' },
    ultThrown:      { ref: 0, anchor: 'fixed', shareWith: 'ultThrow' },   // 던져지는 궁 JIN (ultThrow 와 같은 캔버스)   // 궁 중 3타 콤보 한 GIF (render.js 에서 1·2·3타가 구간을 나눠 씀)
    // 대시: 기본 JIN 과 같은 6컷 구성
    ultDashForward: { ref: 0, anchor: 'fixed', headX: true },
    ultDashBack:    { ref: 0, anchor: 'fixed', headX: true },
    // 다운·기상: 한 GIF(14컷) → 0~8 날아가 쓰러짐(기본 knockdown 9컷과 같은 구성), 8~13 누운 자세부터 일어남(기본 wakeup 6컷과 같은 구성)
    ultKnockdown:   { gif: 'ultDown', frames: [0, 8], ref: 0, anchor: 'feet', heightFrom: 'ultWakeup' },
    ultWakeup:      { gif: 'ultDown', frames: [8, 13], ref: -1, anchor: 'feet' },
    ultTransform:   { ref: 0, anchor: 'fixed' },   // 궁 시작 변신 (0번 = 기본 JIN 서 있는 자세 → 배율·발 기준)
  },
  // GYU: JIN 과 같은 GIF 구성 (펀치 5컷, 대시 6컷). 아직 받은 동작만 — 나머지(앉기·점프·피격 등)는 게임이 임시 몸으로 그린다
  gyu: {
    idle:        { ref: 0, anchor: 'fixed', keyTol: 40 }, // 배경에 잡티(36,34,36 ~ 43,44,51)가 섞여 있음
    walkForward: { ref: 0, anchor: 'fixed' },
    walkBack:    { ref: 0, anchor: 'fixed' },
    punch1:      { ref: 0, anchor: 'fixed' },
    punch2:      { ref: 0, anchor: 'fixed' },
    punch3:      { ref: 0, anchor: 'fixed' },
    dashForward: { ref: 0, anchor: 'fixed', headX: true },
    dashBack:    { ref: 0, anchor: 'fixed', headX: true },
    // JIN 과 같은 구성: 점프 11컷, 앉기 0 서 있음 → 3 앉음, 앉아 걷기 4컷, 앉아서 펀치 5컷
    jump:        { ref: 0, anchor: 'feet', headX: true },
    crouch:      { ref: 0, anchor: 'fixed' },
    crouchWalkForward: { ref: 0, anchor: 'fixed', heightFrom: 'crouch', alignTo: ['crouch', 3] },
    crouchWalkBack:    { ref: 0, anchor: 'fixed', heightFrom: 'crouch', alignTo: ['crouch', 3] },
    crouchPunch: { ref: 0, anchor: 'fixed', heightFrom: 'crouch', alignTo: ['crouch', 3] },
    kick:        { ref: 0, anchor: 'fixed' },   // 카프킥 6컷 (JIN 과 같음, 3 판정)
    guard:       { ref: 0, anchor: 'fixed' },   // 7컷, 3 = 완전 가드 (render 는 2·3 만 씀)
    grab:        { ref: 0, anchor: 'fixed' },   // 3컷 (준비 → 뻗기 → 쭉 뻗기). 프레임 맵은 characters.js sprite.attackFrames
    // 공중발차기 5컷 (0 웅크림 → 2 쭉 뻗음 → 4 접기). 서 있는 컷이 없어 점프 GIF(같은 캔버스 높이·배율)의 키를 빌림
    jumpKick:    { ref: 0, anchor: 'feet', headX: true, heightFrom: 'jump' },
    // 던지기 7컷 / 잡혀서 넘어가기 8컷 (두 GIF 는 같은 캔버스에 한 사람씩). 던지기 4번 컷(160ms) = 잡힘 4·5번(80+80) → 4번을 두 번 써서 8컷으로 맞춤
    throw:       { ref: -1, anchor: 'fixed', anchorX: 'tall', pick: [0, 1, 2, 3, 4, 4, 5, 6] },
    thrown:      { ref: 0, anchor: 'fixed', shareWith: 'throw' },
    hit:         { ref: 0, anchor: 'fixed' },   // 서서 상단 피격 4컷 (render 는 1 젖힘 → 2·3 회복만 씀)
    hitLow:      { ref: 0, anchor: 'fixed' },   // 서서 하단 피격 4컷
    // 앉은 채 맞음 5컷: 펀치와 같은 작은 배율(208x168)로 그려져 있어 키는 punch1 에서, 위치는 앉은 자세(crouch 3)에 맞춤
    crouchHit:   { ref: 0, anchor: 'fixed', heightFrom: 'punch1', alignTo: ['crouch', 3] },
    knockdown:   { ref: 0, anchor: 'feet', heightFrom: 'wakeup' }, // 날아가며 쓰러짐 9컷 (JIN 과 같음)
    wakeup:      { ref: -1, anchor: 'feet' },   // 누운 자세 → 일어남 6컷
    // 궁: 뒤로 구르고 앉아 한 발 쏘기. GIF 11컷 중 0번(서서 준비 240ms)은 빼서 누르자마자 구른다 (2026-11-29) →
    // 10컷: 0 뒷발 빼기, 1~5 구르기, 6~7 앉아 겨눔, 8 발사, 9 마무리.
    // 그림 속에서 뒤로 121px(GIF) 이동 → 게임이 그만큼(ult.roll) 실제로 옮기고, 그림은 컷마다 몸 무게중심(fxList)에 고정.
    // 5번 컷부터는 앉은 몸 중심 111 (7~9번은 뻗은 팔 때문에 무게중심이 앞으로 쏠려서 몸 기준으로 고정)
    // 배율·발 기준은 빠진 0번 컷이 아니라 이 시트 0번(뒷발 빼기, 키 148)에서 재므로 heightFrom 으로 대기 GIF 와 같은 배율(서 있는 키 157)을 씀
    ultCall:     { ref: 0, anchor: 'fixed', pick: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], heightFrom: 'punch1',
                   fxList: [231.5, 190.2, 165.8, 142.3, 129.4, 111, 111, 111, 111, 111] },
    // 처형 (상대 체력 10% 이하에서 궁): 6컷 2.4초. 0~1 손 내림 → 2 신호탄 총 꺼냄 → 3 위로 겨눔 → 4 발사 → 5 유지
    execute:     { ref: 0, anchor: 'fixed' },
  },
};

function probe(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,nb_read_frames', '-of', 'csv=p=0', file]).toString().trim();
  const [w, h, n] = out.split(',').map(Number);
  const delays = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'packet=duration_time', '-of', 'csv=p=0', file])
    .toString().trim().split('\n').map((s) => Math.round(parseFloat(s) * 1000));
  return { w, h, n, delays };
}

// 가로 스트립 → GIF 와 같은 크기의 프레임 n 장 (알파 그대로)
function stripFrames(file, w, h, n) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-vf', 'scale=' + (w * n) + ':' + h + ':flags=neighbor',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 });
  const list = [];
  for (let i = 0; i < n; i++) {
    const b = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) raw.copy(b, y * w * 4, (y * w * n + i * w) * 4, (y * w * n + (i + 1) * w) * 4);
    for (let p = 3; p < b.length; p += 4) b[p] = b[p] >= 128 ? 255 : 0; // 픽셀아트: 반투명 가장자리 정리
    list.push(b);
  }
  return list;
}

function frames(file, w, h, n) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 });
  const size = w * h * 4, list = [];
  for (let i = 0; i < n; i++) list.push(Buffer.from(raw.subarray(i * size, (i + 1) * size)));
  return list;
}

// 테두리에서 시작하는 flood fill 로 배경색과 비슷한 픽셀만 지운다 (몸 안의 어두운 색은 보존)
//   tol: 배경으로 볼 색 차이 (기본 18). 주면 기준 배경색도 테두리에서 가장 많은 색으로 잡는다
//        (배경에 잡티가 섞인 GIF — 왼쪽 위 한 점이 잡티일 수 있어서. GYU idle). 안 주면 예전대로 왼쪽 위 픽셀
function keyOut(buf, w, h, tol) {
  let bg = [buf[0], buf[1], buf[2]];
  if (tol != null) {
    const cnt = new Map();
    const border = (x, y) => { const i = (y * w + x) * 4, k = (buf[i] << 16) | (buf[i + 1] << 8) | buf[i + 2]; cnt.set(k, (cnt.get(k) || 0) + 1); };
    for (let x = 0; x < w; x++) { border(x, 0); border(x, h - 1); }
    for (let y = 0; y < h; y++) { border(0, y); border(w - 1, y); }
    const top = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0][0];
    bg = [top >> 16, (top >> 8) & 255, top & 255];
  } else tol = 18;
  const near = (i) => Math.abs(buf[i] - bg[0]) + Math.abs(buf[i + 1] - bg[1]) + Math.abs(buf[i + 2] - bg[2]) <= tol;
  const seen = new Uint8Array(w * h), stack = [];
  const push = (x, y) => { const p = y * w + x; if (!seen[p] && near(p * 4)) { seen[p] = 1; stack.push(p); } };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  while (stack.length) {
    const p = stack.pop(), x = p % w, y = (p / w) | 0;
    buf[p * 4 + 3] = 0;
    if (x > 0) push(x - 1, y); if (x < w - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1); if (y < h - 1) push(x, y + 1);
  }
  // 다리 사이처럼 바닥선에 막혀 갇힌 배경: 거의 같은 색만 전역으로 제거
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    if (Math.abs(buf[i] - bg[0]) + Math.abs(buf[i + 1] - bg[1]) + Math.abs(buf[i + 2] - bg[2]) <= 6) buf[i + 3] = 0;
  }
  // 가로로 꽉 찬 바닥선 제거 — 바닥선은 한 가지 색. (넓은 코트처럼 여러 색으로 꽉 찬 줄은 그림이라 남긴다)
  for (let y = 0; y < h; y++) {
    let solid = 0;
    const colors = new Set();
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (buf[i + 3]) { solid++; if (colors.size < 4) colors.add(buf[i] + ',' + buf[i + 1] + ',' + buf[i + 2]); }
    }
    if (solid > w * 0.9 && colors.size <= 3) for (let x = 0; x < w; x++) buf[(y * w + x) * 4 + 3] = 0;
  }
}

function bbox(buf, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (buf[(y * w + x) * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// 서 있는 사람 기둥: 위쪽 절반에 픽셀이 있는 열들의 중심
function tallCenterX(buf, w, h, box) {
  const limit = box.y + box.h * 0.45;
  let sum = 0, cnt = 0;
  for (let x = box.x; x < box.x + box.w; x++) {
    for (let y = box.y; y < limit; y++) if (buf[(y * w + x) * 4 + 3]) { sum += x; cnt++; break; }
  }
  return cnt ? sum / cnt : box.x + box.w / 2;
}

// 머리(위쪽 36px)에 있는 픽셀들의 평균 x
function headX(buf, w, h, box) {
  let sum = 0, cnt = 0;
  for (let y = box.y; y < Math.min(box.y + 36, box.y + box.h); y++)
    for (let x = box.x; x < box.x + box.w; x++) if (buf[(y * w + x) * 4 + 3]) { sum += x; cnt++; }
  return cnt ? sum / cnt : box.x + box.w / 2;
}

// 지우고 남은 상대의 부스러기 제거: 작고(< 400px) 대부분이 상대 윤곽 4px 안에 붙어 있는 조각.
// (지우면서 떨어져 나간 던지는 사람 몸 조각은 크고 윤곽에서 떨어져 있어 남는다)
function removeScraps(a, b, w, h) {
  const near = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!b[(y * w + x) * 4 + 3]) continue;
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h) near[yy * w + xx] = 1;
    }
  }
  const seen = new Uint8Array(w * h);
  for (let p0 = 0; p0 < w * h; p0++) {
    if (seen[p0] || !a[p0 * 4 + 3]) continue;
    const piece = [], st = [p0];
    seen[p0] = 1;
    while (st.length) {
      const q = st.pop(); piece.push(q);
      const qx = q % w, qy = (q / w) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = qx + dx, yy = qy + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const r = yy * w + xx;
        if (!seen[r] && a[r * 4 + 3]) { seen[r] = 1; st.push(r); }
      }
    }
    const nearShare = piece.filter((q) => near[q]).length / piece.length;
    if (piece.length < 400 && nearShare >= 0.4) for (const q of piece) a[q * 4 + 3] = 0;
  }
}

// ---------- 최소 PNG 인코더 ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(rgba, w, h) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const rows = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(rows, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- 빌드 ----------
function buildChar(name, anims) {
  const dir = path.join(ROOT, 'assets', name);
  const meta = {};
  const refHeights = {};

  const loaded = {};
  for (const [anim, cfg] of Object.entries(anims)) {
    const file = path.join(dir, 'src', (cfg.gif || anim) + '.gif');
    let { w, h, n, delays } = probe(file);
    let fr;
    if (cfg.solo) fr = stripFrames(path.join(dir, 'src', cfg.solo), w, h, n); // 이미 투명 배경 → 배경 지우기 안 함
    else { fr = frames(file, w, h, n); fr.forEach((b) => keyOut(b, w, h, cfg.keyTol)); }
    if (cfg.frames) { // 한 GIF 의 일부 구간만 (양 끝 포함)
      const [a, b] = cfg.frames;
      fr = fr.slice(a, b + 1); delays = delays.slice(a, b + 1); n = fr.length;
    }
    if (cfg.pick) { // 컷 순서를 다시 짠다 (같은 컷을 두 번 쓰면 그 컷 길이를 나눠 가짐)
      const times = (i) => cfg.pick.filter((j) => j === i).length;
      delays = cfg.pick.map((i) => Math.round(delays[i] / times(i)));
      fr = cfg.pick.map((i) => fr[i]); n = fr.length;
    }
    const boxes = fr.map((b) => bbox(b, w, h));
    const ri = cfg.ref < 0 ? n + cfg.ref : cfg.ref;
    refHeights[anim] = boxes[ri].h;
    loaded[anim] = { cfg, w, h, n, delays, fr, boxes, ri };
  }

  // 던지기 GIF 속 상대를 통째로 지운다: 던져지는 모션(thrown)이 덮는 자리(1px 넓힘) + 청록 셔츠.
  // 게임에서는 thrown 을 던지는 사람 위에 그려 빈 곳을 덮는다 → 상대 픽셀은 전부 상대 레이어(상대 색)에서 나온다.
  for (const [anim, L] of Object.entries(loaded)) {
    if (!L.cfg.subtract) continue;
    const O = loaded[L.cfg.subtract];
    if (O.w !== L.w || O.h !== L.h || O.n !== L.n) throw new Error(anim + ' / ' + L.cfg.subtract + ' 캔버스가 다름');
    const { w, h } = L;
    for (let f = 0; f < L.n; f++) {
      const a = L.fr[f], b = O.fr[f];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (!a[i + 3]) continue;
        let covered = a[i + 1] > a[i] + 12 && a[i + 2] > a[i] + 12; // 청록 셔츠
        for (let dy = -1; dy <= 1 && !covered; dy++) for (let dx = -1; dx <= 1 && !covered; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < w && yy < h && b[(yy * w + xx) * 4 + 3]) covered = true;
        }
        if (covered) a[i + 3] = 0;
      }
      removeScraps(a, b, w, h);
    }
    L.boxes = L.fr.map((bb) => bbox(bb, w, h));
  }

  const unionOf = (boxes, w, h) => boxes.reduce((a, b) => ({ x0: Math.min(a.x0, b.x), y0: Math.min(a.y0, b.y), x1: Math.max(a.x1, b.x + b.w), y1: Math.max(a.y1, b.y + b.h) }),
    { x0: w, y0: h, x1: 0, y1: 0 });

  for (const [anim, L] of Object.entries(loaded)) {
    const { cfg, w, h, n, delays, fr, boxes } = L;
    // 기준점/배율을 가져올 애니 (shareWith 면 짝꿍 것)
    const pairName = cfg.shareWith || Object.keys(loaded).find((k) => loaded[k].cfg.shareWith === anim);
    const R = cfg.shareWith ? loaded[cfg.shareWith] : L;
    const ri = R.ri;
    // 모든 프레임을 담는 공통 크롭 영역 (짝이 있으면 둘의 합집합)
    const u = unionOf(pairName ? boxes.concat(loaded[pairName].boxes) : boxes, w, h);
    const cw = u.x1 - u.x0, ch = u.y1 - u.y0;
    const sheet = Buffer.alloc(cw * n * ch * 4);
    for (let i = 0; i < n; i++) {
      for (let y = 0; y < ch; y++) {
        fr[i].copy(sheet, (y * cw * n + i * cw) * 4, ((y + u.y0) * w + u.x0) * 4, ((y + u.y0) * w + u.x1) * 4);
      }
    }
    fs.writeFileSync(path.join(dir, anim + '.png'), encodePng(sheet, cw * n, ch));

    const rb = R.boxes[ri];
    const refX = R.cfg.anchorX === 'tall' ? tallCenterX(R.fr[ri], w, h, rb) : rb.x + rb.w / 2;
    meta[anim] = {
      src: 'assets/' + name + '/' + anim + '.png',
      frames: n, fw: cw, fh: ch,
      delays,
      standHeight: refHeights[cfg.shareWith || cfg.heightFrom || anim], // 이 GIF에서 서 있는 키(px)
      anchor: cfg.anchor,
      // fixed: 셀 좌표계에서 발 위치. feet: 프레임마다 bbox (셀 좌표)
      ax: +(refX - u.x0).toFixed(1), ay: rb.y + rb.h - u.y0,
      boxes: boxes.map((b) => [b.x - u.x0, b.y - u.y0, b.w, b.h]),
    };
    if (cfg.alignTo) {
      // 대상 애니의 해당 프레임이 기준점에서 얼마나 떨어져 있는지 → 같은 만큼 떨어지게
      const [tName, tIdx] = cfg.alignTo, T = meta[tName];
      if (!T) throw new Error(anim + ': alignTo ' + tName + ' 는 먼저 빌드돼야 함');
      const tb = T.boxes[tIdx];
      // 배율이 다른 GIF 끼리면 (GYU 앉은 채 맞음 = 펀치 배율, 앉기 = 2배) 떨어진 거리도 배율대로 줄인다
      const dx = (tb[0] + tb[2] / 2 - T.ax) * (meta[anim].standHeight / T.standHeight);
      meta[anim].ax = +(rb.x + rb.w / 2 - u.x0 - dx).toFixed(1);
    }
    if (cfg.fxList) {
      if (cfg.fxList.length !== n) throw new Error(anim + ': fxList 길이가 컷 수와 다름');
      meta[anim].fx = cfg.fxList.map((x) => +(x - u.x0).toFixed(1));
    }
    if (cfg.headX) {
      // 프레임마다 x 기준 = 머리 x - (기준 프레임에서 머리가 몸 중심보다 앞선 만큼)
      const off = headX(fr[ri], w, h, boxes[ri]) - (boxes[ri].x + boxes[ri].w / 2);
      meta[anim].fx = boxes.map((b, i) => +(headX(fr[i], w, h, b) - off - u.x0).toFixed(1));
    }
    console.log(anim.padEnd(12), n + 'f', cw + 'x' + ch, 'stand', meta[anim].standHeight + 'px');
  }

  return meta;
}

module.exports = { probe, frames, keyOut, bbox, encodePng }; // import-motion-pack.js 가 GIF 를 시트로 바꿀 때 씀

if (require.main === module) {
  const all = {};
  for (const [name, anims] of Object.entries(CHARS)) all[name] = buildChar(name, anims);
  fs.writeFileSync(path.join(ROOT, 'assets', 'sprites.js'),
    "'use strict';\n// 자동 생성: node tools/build-sprites.js — 직접 고치지 말 것\nconst SPRITE_DATA = " + JSON.stringify(all, null, 1) + ';\n');
  console.log('wrote assets/sprites.js');
}
