'use strict';
// 메뉴 화면 그리기 (시작 → PvP 방 만들기/입장 → 캐릭터 선택 → VS → 대전, 시작 → 조작법 · 캐릭터 설명).
// 화면 흐름과 네트워크는 main.js 가 맡고, 여기는 app 상태를 읽어서 그리기만 한다.
// 클릭할 수 있는 곳은 그릴 때 hits 에 등록 → main 이 마우스 좌표로 찾는다.

const UI_COLORS = {
  ink: '#0b0d14', panel: '#141a2a', panel2: '#1c2438', line: '#2c3754',
  text: '#f3ecd8', dim: '#9aa3b8', gold: '#ffd60a', goldDeep: '#c0392b', cream: '#f4e7c3',
  p1: '#3d8bfd', p2: '#ff3b3b', ult: '#ff5a3c', ok: '#3ccf6e', bad: '#ff5a5a',
};

// 선택 화면 칸 수 (실제 캐릭터 + 준비 중 자리)
const ROSTER_SLOTS = Math.max(4, rosterIds().length); // 캐릭터가 늘면 칸도 늘어남 (6칸까지 설명 패널 폭 안에 들어감)

// 캐릭터 설명 화면의 기술별 데미지 (궁을 쓰지 않은 기본 상태). 게임과 같은 계산(sim.js moveDamage)이라 밸런스를 바꿔도 따라간다
// 킥 = 발차기와 점프 킥 (데미지가 같아 한 칸. test/info.test.js 가 확인)
const DAMAGE_ROWS = [['punch1', '펀치 1·2타'], ['punch3', '펀치 3타'], ['kick', '킥'], ['grab', '잡기']];
function damageTable(charId) {
  const f = { charId, ultTimer: 0, strings: maxStrings(charId) }; // LEE: 줄이 다 있을 때의 데미지
  return DAMAGE_ROWS.map(([id, label]) => ({ label, damage: Math.round(moveDamage(f, getMove(f, id)) * stringMul(f, getMove(f, id))) }));
}

function createUI(kit) {
  const { ctx, W, H } = kit;
  const C = UI_COLORS;
  let hits = [];

  // ---------- 기본 도구 ----------
  function text(str, x, y, size, color, align = 'center', kind = 'bold', o) {
    ctx.font = kit.font(size, kind);
    ctx.textAlign = align;
    kit.pixelText(str, x, y, color, o == null ? Math.max(1, Math.round(size / 12)) : o);
  }

  // 픽셀 상자: 모서리 한 칸 깎은 검은 외곽 + 색 테두리 + 안쪽 면. p = 픽셀 한 칸
  function box(x, y, w, h, fill, border, p = 4) {
    ctx.fillStyle = '#000';
    ctx.fillRect(x + p, y - p, w - 2 * p, h + 2 * p);
    ctx.fillRect(x - p, y + p, w + 2 * p, h - 2 * p);
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = border;
    ctx.fillRect(x + p, y, w - 2 * p, h);
    ctx.fillRect(x, y + p, w, h - 2 * p);
    ctx.fillStyle = fill;
    ctx.fillRect(x + p, y + p, w - 2 * p, h - 2 * p);
    ctx.fillStyle = 'rgba(255,255,255,0.07)'; // 위쪽 광택 한 줄
    ctx.fillRect(x + p, y + p, w - 2 * p, p);
  }

  function hit(x, y, w, h, onClick, hoverIndex) { hits.push({ x, y, w, h, onClick, hoverIndex }); }

  // 글자를 폭에 맞춰 줄바꿈 (한글은 글자 단위로 끊어도 자연스러움, 공백 우선)
  function wrap(str, maxW, size, kind = 'body') {
    ctx.font = kit.font(size, kind);
    const lines = [];
    let line = '';
    for (const word of str.split(/(\s+)/)) {
      if (ctx.measureText(line + word).width <= maxW) { line += word; continue; }
      if (line.trim()) lines.push(line.trim());
      line = '';
      for (const ch of word) {
        if (ctx.measureText(line + ch).width > maxW) { lines.push(line); line = ''; }
        line += ch;
      }
    }
    if (line.trim()) lines.push(line.trim());
    return lines;
  }

  // 그림이 아직 없는 캐릭터 (YO 등): 실루엣 블록 + '?'
  function drawPlaceholder(x, footY, height, opts = {}) {
    const w = height * 0.34, head = height * 0.2;
    ctx.save();
    ctx.globalAlpha *= opts.alpha == null ? 1 : opts.alpha;
    ctx.fillStyle = '#2b3350';
    ctx.fillRect(x - w / 2, footY - height + head, w, height - head);
    ctx.fillRect(x - w * 0.35, footY - height, w * 0.7, head);
    ctx.font = kit.font(Math.round(height * 0.28), 'big');
    ctx.textAlign = 'center';
    kit.pixelText('?', x, footY - height * 0.42, '#5b6690', 2);
    ctx.restore();
  }

  // 캐릭터 스프라이트 한 컷 (발 기준점 x, footY). t: 화면 프레임(60fps)
  function drawChar(charId, anim, x, footY, height, t, opts = {}) {
    const c = CHARACTERS[charId];
    const set = c && c.sprite && kit.sprites[c.sprite.set];
    const s = set && (set[anim] || set.idle);
    if (!s) { drawPlaceholder(x, footY, height, opts); return; }
    const img = kit.spriteImage(s, opts.tint || null);
    if (!img) return;
    const m = s.meta;
    const total = m.delays.reduce((a, b) => a + b, 0);
    let ms = ((t * 1000) / 60) % total, idx = 0;
    while (idx < m.frames - 1 && ms >= m.delays[idx]) { ms -= m.delays[idx]; idx++; }
    if (opts.frame != null) idx = opts.frame;
    const k = height / m.standHeight;
    let ax = m.fx ? m.fx[idx] : m.ax, ay = m.ay;
    if (m.anchor === 'feet') { const b = m.boxes[idx]; if (!m.fx) ax = b[0] + b[2] / 2; ay = b[1] + b[3]; }
    ctx.save();
    ctx.globalAlpha *= opts.alpha == null ? 1 : opts.alpha;
    ctx.translate(x, footY);
    if (opts.flip) ctx.scale(-1, 1);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (c.sprite.filter) ctx.filter = c.sprite.filter; // 임시 외형 색 (OMEN)
    ctx.drawImage(img, idx * m.fw, 0, m.fw, m.fh, -ax * k, -ay * k, m.fw * k, m.fh * k);
    ctx.restore();
  }

  // 메뉴 배경: 무대 그림을 어둡게 + 주사선
  function backdrop(t, mapId = 'forest', dark = 0.62) {
    kit.drawBackdrop(mapId, t);
    ctx.fillStyle = 'rgba(6,8,16,' + dark + ')';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1);
  }

  const blink = (t, period = 40) => Math.floor(t / (period / 2)) % 2 === 0;

  function header(str, sub) {
    ctx.font = kit.font(60, 'big');
    ctx.textAlign = 'center';
    kit.heavyText(str, W / 2, 96, C.gold, C.goldDeep, 3, 4);
    if (sub) text(sub, W / 2, 134, 15, C.dim, 'center', 'big', 2);
  }

  function footer(str) { text(str, W / 2, H - 24, 12, C.cream, 'center', 'body', 1); }

  // 세로 메뉴 버튼들. items: [{ label, sub }], sel: 선택 index
  function menu(items, sel, top, onPick, onHover, w = 460, h = 76, gap = 22) {
    const x = (W - w) / 2;
    items.forEach((it, i) => {
      const y = top + i * (h + gap);
      const on = i === sel;
      box(x, y, w, h, on ? '#2a2414' : C.panel, on ? C.gold : C.line, 4);
      if (on) { // 왼쪽 화살표 (깜빡임 대신 좌우로 살짝)
        const ax = x - 34 + (Math.floor(Date.now() / 250) % 2) * 4;
        ctx.fillStyle = C.gold;
        for (let r = 0; r < 5; r++) ctx.fillRect(ax + r * 4, y + h / 2 - 18 + r * 4, 4, 36 - r * 8);
      }
      text(it.label, W / 2, y + (it.sub ? 40 : 49), 30, it.color || (on ? C.gold : C.text), 'center', 'big', 3);
      if (it.sub) text(it.sub, W / 2, y + 63, 12, it.subColor || (on ? C.cream : C.dim), 'center', 'body', 1);
      hit(x, y, w, h, () => onPick(i), i);
    });
    if (onHover) hits.forEach((hb) => { if (hb.hoverIndex != null) hb.onHover = onHover; });
  }

  function statusLine(app, y) {
    if (!app.status) return;
    const color = app.statusKind === 'error' ? C.bad : app.statusKind === 'ok' ? C.ok : C.cream;
    const dots = app.statusKind === 'wait' ? '.'.repeat(1 + (Math.floor(app.t / 20) % 3)) : '';
    text(app.status + dots, W / 2, y, 15, color, 'center', 'big', 2);
  }

  // ---------- 화면들 ----------

  function drawTitle(app, act) {
    backdrop(app.t, 'forest', 0.5);
    // 양옆에 JIN 과 SOO (서로 마주봄). 키는 게임 속 비율대로 (JIN 185 : SOO 180)
    drawChar('JIN', 'idle', 230, 650, 300, app.t);
    drawChar('SOO', 'idle', 1050, 650, Math.round(300 * CHARACTERS.SOO.sprite.height / CHARACTERS.JIN.sprite.height), app.t, { flip: true });
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(0, 646, W, 74);

    const bob = Math.round(Math.sin(app.t / 30) * 3);
    ctx.font = kit.font(90, 'big');
    ctx.textAlign = 'center';
    kit.heavyText('WAY CMBT', W / 2 - 4, 208 + bob, C.gold, C.goldDeep, 8, 6); // 굵기 8: 가로로 겹쳐 찍은 만큼 가운데 맞춤

    menu([
      { label: 'PvP 대전', sub: '초대 코드로 친구와 1:1 온라인 대전' },
      { label: 'vs AI', sub: '컴퓨터와 1:1 대전 · 난이도 선택' },
      { label: '연습 모드', sub: '가만히 있는 더미로 기술과 콤보 연습' },
      { label: '조작법', sub: '캐릭터가 보여 주는 키와 기술 예시' },
      { label: '캐릭터 설명', sub: '캐릭터별 스탯 · 기술 데미지 · 궁극기' },
    ], app.sel, 262, act.pick, act.hover, 460, 66, 12);

    if (blink(app.t, 60)) footer('W/S · ↑↓ 선택     Enter · J 결정');
    else footer(' ');
    // 효과음 원음 저작자 표시 (CC BY 3.0 조건. 전체 내용: assets/sfx/CREDITS.txt)
    text('SFX “Punch, slap, n’ kick” by CGEffex (freesound.org/s/98341) · CC BY 3.0 (creativecommons.org/licenses/by/3.0) · 편집함', W / 2 - 24, H - 6, 12, C.dim, 'center', 'body', 1);
  }

  function drawPvpMenu(app, act) {
    backdrop(app.t);
    header('PvP 대전', '친구에게 초대 코드를 보내거나, 받은 코드로 입장하세요');
    menu([
      { label: '방 만들기', sub: '초대 코드를 만들어 상대를 기다립니다' },
      { label: '코드로 입장', sub: '친구가 보낸 6자리 코드를 입력합니다' },
      { label: '뒤로', sub: null },
    ], app.sel, 210, act.pick, act.hover);
    footer('W/S 선택   Enter 결정   Esc 뒤로');
  }

  function aiMemoryNote(mem) {
    if (!mem || !mem.n) return ' · 아직 당신을 모릅니다';
    return ' · 당신의 행동 ' + mem.n + '번 기억' + (mem.matches ? ', ' + mem.matches + '판 붙음' : '');
  }

  // 픽셀 자물쇠 (5×7칸, 칸 크기 P). 검은 테두리를 먼저 깔고 색으로 채움
  const LOCK_ICON = [' XXX ', 'X   X', 'X   X', 'XXXXX', 'XX XX', 'XX XX', 'XXXXX'];
  function pixelLock(x, y, P, color) {
    for (const [c, pad] of [['#000', 2], [color, 0]]) {
      ctx.fillStyle = c;
      LOCK_ICON.forEach((row, r) => { for (let k = 0; k < 5; k++) if (row[k] === 'X') ctx.fillRect(x + k * P - pad, y + r * P - pad, P + pad * 2, P + pad * 2); });
    }
  }

  function drawAiMenu(app, act) {
    backdrop(app.t);
    header('vs AI', app.sel === 3 ? CHARACTERS.OMEN.name + aiMemoryNote(app.aiMemory) : '컴퓨터 상대의 난이도를 고르세요'); // OMEN 칸: 기억량 (모든 OMEN 단계가 같은 기억을 씀)
    // 쉬움·보통·어려움 + 보스 칸 하나 (M.E.K.K.A. · EXTRA · EXTRA-HIGH 를 좌우로 넘김. 이겨야 다음 단계가 풀림)
    const omen = AI_LEVELS[app.omenLevel], ti = AI_OMEN_LEVELS.indexOf(app.omenLevel);
    const locked = ti > app.aiUnlock; // 잠긴 단계: 볼 수는 있지만 빨간 글자 + 자물쇠, 고를 수 없음
    const LOCK_RED = '#ff4d4d';
    const omenSub = locked ? '잠김 · ' + AI_LEVELS[AI_OMEN_LEVELS[ti - 1]].name + '를 이기면 열립니다' : omen.sub; // 메카를 / 메카 엑스트라를
    const top = 180, h = 66, gap = 14, row = 3, w = 540; // "M.E.K.K.A. EXTRA-HIGH" + 자물쇠가 화살표에 안 겹치게
    menu([
      ...AI_LEVELS.filter((l) => !l.boss).map((l) => ({ label: l.name, sub: l.sub })),
      locked ? { label: omen.name, sub: omenSub, color: LOCK_RED, subColor: '#ff9a9a' } : { label: omen.name, sub: omenSub },
      { label: '뒤로', sub: null },
    ], app.sel, top, act.pick, act.hover, w, h, gap);
    // OMEN 칸 좌우 화살표 + 단계 칸 (잠긴 단계는 자물쇠 색)
    const y = top + row * (h + gap), on = app.sel === row, x0 = (W - w) / 2;
    const arrow = (dir, ok) => {
      const ax = dir < 0 ? x0 + 22 : x0 + w - 22, ay = y + h / 2;
      ctx.fillStyle = ok ? (on ? C.gold : C.text) : C.line;
      for (let r = 0; r < 5; r++) ctx.fillRect(dir < 0 ? ax - r * 4 : ax + r * 4 - 4, ay - 18 + r * 4, 4, 36 - r * 8);
      hit(dir < 0 ? x0 : x0 + w - 48, y, 48, h, () => act.omenShift(dir));
    };
    arrow(-1, ti > 0);
    arrow(1, ti + 1 < AI_OMEN_LEVELS.length);
    if (locked) { // 이름 왼쪽에 픽셀 자물쇠
      ctx.font = kit.font(30, 'big');
      const tw = ctx.measureText(omen.name).width, P = 4;
      pixelLock(W / 2 - tw / 2 - 6 * P - 14, y + 13, P, LOCK_RED);
    }
    AI_OMEN_LEVELS.forEach((lvl, k) => {
      const px = W / 2 - (AI_OMEN_LEVELS.length * 22) / 2 + k * 22, py = y + h - 9;
      ctx.fillStyle = k > app.aiUnlock ? (k === ti ? LOCK_RED : '#7a2a2a') : k === ti ? '#a855f7' : C.cream;
      ctx.fillRect(px, py, 14, 4);
    });
    footer('W/S 선택   A/D 보스 단계   Enter 결정   Esc 뒤로' + (on ? '   Backspace 기억 지우기' : ''));
  }

  // 코드 6칸
  function codeBoxes(code, y, cursorAt, t) {
    const bw = 92, bh = 116, gap = 16;
    const total = ROOM_CODE_LEN * bw + (ROOM_CODE_LEN - 1) * gap;
    const x0 = (W - total) / 2;
    for (let i = 0; i < ROOM_CODE_LEN; i++) {
      const x = x0 + i * (bw + gap);
      const ch = code[i] || '';
      const active = i === cursorAt;
      box(x, y, bw, bh, ch ? '#221d10' : C.panel, active ? C.gold : ch ? C.cream : C.line, 4);
      if (ch) {
        ctx.font = kit.font(75, 'big');
        ctx.textAlign = 'center';
        kit.heavyText(ch, x + bw / 2, y + 86, C.gold, C.goldDeep, 2, 4);
      } else if (active && blink(t, 50)) {
        ctx.fillStyle = C.gold;
        ctx.fillRect(x + 22, y + bh - 26, bw - 44, 6);
      }
    }
  }

  function smallButton(label, x, y, w, onClick, on) {
    box(x, y, w, 52, on ? '#2a2414' : C.panel, on ? C.gold : C.line, 4);
    text(label, x + w / 2, y + 35, 15, on ? C.gold : C.text, 'center', 'big', 2);
    hit(x, y, w, 52, onClick);
  }

  function drawHost(app, act) {
    backdrop(app.t);
    header('방 만들기', '이 코드를 상대에게 보내 주세요');
    text('초대 코드', W / 2, 205, 24, C.cream, 'center', 'big', 2);
    if (app.code) codeBoxes(app.code, 228, -1, app.t);
    else codeBoxes('', 228, Math.floor(app.t / 8) % ROOM_CODE_LEN, app.t);
    if (app.code) {
      smallButton('C  코드 복사', W / 2 - 300, 396, 280, act.copyCode, app.toast === 'code');
      smallButton('L  초대 링크 복사', W / 2 + 20, 396, 280, act.copyLink, app.toast === 'link');
    }
    if (app.toast) text(app.toast === 'code' ? '코드를 복사했어요!' : '초대 링크를 복사했어요! 상대가 링크를 열면 바로 입장합니다', W / 2, 496, 15, C.ok, 'center', 'big', 2);
    statusLine(app, 560);
    footer('Esc 방 닫고 뒤로');
  }

  function drawJoin(app, act) {
    backdrop(app.t);
    header('코드로 입장', '받은 초대 코드 6자리를 입력하세요 (⌘V / Ctrl+V 붙여넣기 가능)');
    text('초대 코드', W / 2, 205, 24, C.cream, 'center', 'big', 2);
    const typing = !app.connecting;
    codeBoxes(app.joinCode, 228, typing && app.joinCode.length < ROOM_CODE_LEN ? app.joinCode.length : -1, app.t);
    const ready = app.joinCode.length === ROOM_CODE_LEN && !app.connecting;
    smallButton(app.connecting ? '연결 중…' : 'Enter  입장', W / 2 - 150, 396, 300, act.submit, ready);
    statusLine(app, 500);
    footer('영문·숫자 입력   Backspace 지우기   Enter 입장   Esc 뒤로');
  }

  // ---------- 캐릭터 선택 ----------

  // 궁 설명 문장 (롤 스킬 설명처럼). 수치는 캐릭터 데이터에서 만들어서 밸런스를 바꿔도 설명이 따라간다.
  // 반환: [{ s: 글자, c: 색 }] 조각들
  function ultSentences(ch) {
    const u = ch.ult;
    const N = C.gold, T = C.text;
    const pct = (x) => Math.round(Math.abs(x - 1) * 100) + '%';
    const out = [];
    const add = (str, c = T) => out.push({ s: str, c });
    if (u.desc) add(u.desc + ' ');
    if (u.type === 'none') return out; // 궁 없음 (KWON): 설명 문장만
    if (u.type === 'move' && u.move) { // 기술형 (YO 전격)
      const m = u.move;
      add('공격력의 '); add(Math.round(m.power * 100) + '%', N); add(' 피해를 주고, 맞히면 체력을 ');
      add(String(m.heal), N); add(' 회복합니다. 궁 게이지가 '); add(u.gaugeMul + '배', N); add(' 빨리 찹니다.');
      return out;
    }
    if (u.type === 'skill' && u.shot) return out; // GYU: desc 가 설명 전문 (2026-11-29)
    if (u.type === 'skill' && u.wave) { // 스킬형 (SOO 파도)
      const w = u.wave;
      add('파도가 '); add(w.count + '번', N); add(' 지나가며, 맞으면 넘어지고 공격력의 ');
      add(Math.round(w.power * 100) + '%', N); add(' 피해를 입습니다.');
      return out;
    }
    if (u.seal || u.strings || u.dagger) return out; // DONG·LEE·YOO: desc 가 설명 전문
    add(u.duration / 60 + '초', N); add('동안 ');
    // 예: 15초동안 공격력이 50% 증가하고 받는 피해가 30% 감소합니다. 몸집이 10% 커지며 공격 사거리가 15% 늘어납니다.
    if (u.damageMul) { add('공격력이 '); add(pct(u.damageMul), N); add(u.damageTakenMul ? ' 증가하고 ' : ' 증가합니다.'); }
    if (u.damageTakenMul) { add('받는 피해가 '); add(pct(u.damageTakenMul), N); add(' 감소합니다.'); }
    const big = u.hurtScale && u.hurtScale > 1;
    if (big) { add(' 몸집이 '); add(pct(u.hurtScale), N); add(u.reachMul ? ' 커지며' : ' 커집니다.'); }
    if (u.reachMul) { add(' 공격 사거리가 '); add(pct(u.reachMul), N); add(' 늘어납니다.'); }
    return out;
  }

  // 색이 섞인 문단을 폭에 맞춰 줄바꿈해서 그린다. 마지막 줄 y 를 돌려준다
  function richText(segs, x, y, maxW, size, lh) {
    ctx.font = kit.font(size, 'big');
    ctx.textAlign = 'left';
    let cx = x, cy = y;
    for (const seg of segs) {
      for (const word of seg.s.split(/(\s+)/)) {
        if (!word) continue;
        const w = ctx.measureText(word).width;
        if (cx + w > x + maxW && word.trim() && cx > x) { cx = x; cy += lh; }
        if (cx === x && !word.trim()) continue;
        kit.pixelText(word, cx, cy, seg.c, 1);
        cx += w;
      }
    }
    return cy;
  }

  // 스탯 막대의 최대값 (캐릭터끼리 비교용)
  const STAT_MAX = { attack: 60, hp: 1200 }; // 막대 끝 기준. hp 1500→1200 (2026-11-28): JIN(1000)이 높은 편으로 보이게 (13→17칸)

  // 캐릭터 칸 얼굴 (ch.portrait 로 스프라이트 한 컷의 머리 부분을 잘라 확대)
  function drawPortrait(id, x, y, size) {
    const ch = CHARACTERS[id], pt = ch.portrait;
    const s = pt && kit.sprites[ch.sprite.set] && kit.sprites[ch.sprite.set][pt.anim];
    const img = s && kit.spriteImage(s);
    if (!img) { // 그림이 아직 없으면 이름 첫 글자
      if (s) return; // 이미지 불러오는 중
      ctx.font = kit.font(Math.round(size * 0.55), 'big');
      ctx.textAlign = 'center';
      kit.pixelText(ch.name[0], x + size / 2, y + size * 0.72, '#8b93a8', 2);
      return;
    }
    ctx.imageSmoothingEnabled = false; // 도트가 뭉개지지 않게
    ctx.drawImage(img, pt.frame * s.meta.fw + pt.x, pt.y, pt.size, pt.size, x, y, size, size);
    ctx.imageSmoothingEnabled = true;
  }

  // 왼쪽: 미리보기 무대 + 이름판 (캐릭터 선택·설명 화면). id 가 없으면 준비 중 자리
  function drawPreview(app, id, color) {
    const ch = id && CHARACTERS[id];
    const px = 40, py = 104, pw = 430, ph = 452;
    box(px, py, pw, ph, '#0f1422', color, 4);
    ctx.save();
    ctx.beginPath(); ctx.rect(px + 4, py + 4, pw - 8, ph - 8); ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    for (let y = py + 8; y < py + ph; y += 16) ctx.fillRect(px + 4, y, pw - 8, 8);
    ctx.fillStyle = '#1b2236'; ctx.fillRect(px + 4, py + ph - 70, pw - 8, 66);
    ctx.fillStyle = '#2d3550'; ctx.fillRect(px + 4, py + ph - 70, pw - 8, 4);
    if (ch) {
      // 미리보기: 모든 캐릭터 기본 대기 모션만 (궁 미리보기·기본/궁 탭은 뺌, 2026-11-29). 크기는 게임과 같은 비율
      drawChar(id, 'idle', px + pw / 2, py + ph - 66, ch.sprite.height * 1.65, app.t);
    } else {
      ctx.font = kit.font(150, 'big'); ctx.textAlign = 'center';
      kit.heavyText('?', px + pw / 2, py + 290, '#3a4360', '#000', 3, 5);
    }
    ctx.restore();
    // 이름판
    box(px, py + ph + 14, pw, 74, C.panel, C.line, 4);
    if (ch) {
      ctx.font = kit.font(45, 'big'); ctx.textAlign = 'left';
      kit.heavyText(ch.name, px + 22, py + ph + 68, '#ffffff', color, 2, 3);
      text(ch.title, px + pw - 22, py + ph + 62, 24, C.gold, 'right', 'big', 2);
    } else text('COMING SOON', px + pw / 2, py + ph + 62, 30, C.dim, 'center', 'big', 3);
  }

  // 아래 캐릭터 칸 하나 (얼굴 또는 ?)
  const SLOT = { w: 96, gap: 14, y: 584 };
  function drawSlot(id, x, border, onClick) {
    const { w, y } = SLOT;
    box(x, y, w, w, id ? '#1a2133' : '#10141f', border, 4);
    ctx.save();
    ctx.beginPath(); ctx.rect(x + 4, y + 4, w - 8, w - 8); ctx.clip();
    if (id) drawPortrait(id, x + 4, y + 4, w - 8);
    else { ctx.font = kit.font(45, 'big'); ctx.textAlign = 'center'; kit.pixelText('?', x + w / 2, y + 66, '#3a4360', 2); }
    ctx.restore();
    hit(x, y, w, w, onClick);
  }

  function drawSelect(app, act) {
    backdrop(app.t, 'forest', 0.74);
    const ids = rosterIds();
    const me = app.pick.me, opp = app.pick.opp;
    const myColor = app.slot === 1 ? C.p2 : C.p1, oppColor = app.slot === 1 ? C.p1 : C.p2;
    const myTag = app.mode === 'pvp' ? (app.slot === 1 ? '2P' : '1P') : 'P1';
    const oppTag = app.slot === 1 ? '1P' : '2P';

    ctx.font = kit.font(45, 'big');
    ctx.textAlign = 'left';
    kit.heavyText('CHARACTER SELECT', 44, 70, C.gold, C.goldDeep, 2, 4);
    if (app.mode === 'pvp') {
      const st = opp.locked ? CHARACTERS[ids[opp.cursor]].name + '  READY!' : '고르는 중' + '.'.repeat(1 + (Math.floor(app.t / 20) % 3));
      text('상대 ' + oppTag + ' · ' + st, W - 44, 62, 15, opp.locked ? C.ok : oppColor, 'right', 'big', 2);
      text('방 ' + app.code, W - 44, 86, 12, C.dim, 'right', 'body', 1);
    } else text(app.mode === 'ai' ? 'vs AI · ' + AI_LEVELS[app.aiLevel].name : '연습 모드', W - 44, 62, 15, C.cream, 'right', 'big', 2);

    const curId = ids[me.cursor] || null;
    const ch = curId && CHARACTERS[curId];

    drawPreview(app, curId, myColor);
    const px = 40, py = 104, pw = 430; // 미리보기 위치 (drawPreview 와 같음)
    if (me.locked) {
      ctx.save();
      ctx.translate(px + pw / 2, py + 250); ctx.rotate(-0.12);
      box(-150, -46, 300, 92, 'rgba(20,60,30,0.92)', C.ok, 6);
      text('READY!', 0, 26, 60, '#ffffff', 'center', 'big', 4);
      ctx.restore();
    }

    // 오른쪽: 설명
    const dx = 500, dy = 104, dw = 740, dh = 440;
    box(dx, dy, dw, dh, C.panel, C.line, 4);
    if (ch) drawCharInfo(ch, dx + 28, dy + 24, dw - 56);
    else {
      text('새 캐릭터 준비 중', dx + dw / 2, dy + 200, 30, C.dim, 'center', 'big', 3);
      text('캐릭터가 추가되면 이 자리에서 고를 수 있어요', dx + dw / 2, dy + 240, 15, C.dim, 'center', 'big', 2);
    }

    // 아래: 캐릭터 칸
    const sw = SLOT.w, sgap = SLOT.gap, sy0 = SLOT.y + 20;
    const totalW = ROSTER_SLOTS * sw + (ROSTER_SLOTS - 1) * sgap;
    const sx0 = dx + (dw - totalW) / 2;
    for (let i = 0; i < ROSTER_SLOTS; i++) {
      const x = sx0 + i * (sw + sgap);
      const mine = i === me.cursor, theirs = app.mode === 'pvp' && i === opp.cursor;
      const border = mine && theirs ? (Math.floor(app.t / 15) % 2 ? myColor : oppColor) : mine ? myColor : theirs ? oppColor : C.line;
      drawSlot(ids[i], x, border, () => act.slot(i));
      if (mine) text(myTag, x + 12, sy0 - 28, 15, myColor, 'left', 'big', 2);
      if (theirs) text(oppTag, x + sw - 12, sy0 - 28, 15, oppColor, 'right', 'big', 2);
    }

    const hint = me.locked
      ? (app.mode === 'pvp' ? '상대를 기다리는 중…   Esc 선택 취소' : ' ')
      : 'A/D · ←→ 캐릭터   Enter · J 결정   Esc ' + (app.mode === 'pvp' ? '방 나가기' : '뒤로');
    footer(hint);
  }

  // 캐릭터 설명 (메인 메뉴에서 들어오는 보기 전용 화면)
  function drawInfo(app, act) {
    backdrop(app.t, 'forest', 0.74);
    const ids = rosterIds();
    const i0 = app.infoSel || 0, id = ids[i0];

    ctx.font = kit.font(45, 'big');
    ctx.textAlign = 'left';
    kit.heavyText('캐릭터 설명', 44, 70, C.gold, C.goldDeep, 2, 4);
    smallButton('Esc  뒤로', W - 224, 34, 180, act.back);

    drawPreview(app, id, C.gold);
    const dx = 500, dy = 104, dw = 740, dh = 460;
    box(dx, dy, dw, dh, C.panel, C.line, 4);
    drawCharInfo(CHARACTERS[id], dx + 28, dy + 24, dw - 56, damageTable(id));

    const totalW = ids.length * SLOT.w + (ids.length - 1) * SLOT.gap;
    const sx0 = dx + (dw - totalW) / 2;
    ids.forEach((other, i) => drawSlot(other, sx0 + i * (SLOT.w + SLOT.gap), i === i0 ? C.gold : C.line, () => act.slot(i)));

    footer('A/D · ←→ 캐릭터     Esc 뒤로');
  }

  // ---------- 조작법 (왼쪽 항목 목록, 오른쪽 예시 창 + 키보드 + 누르는 법) ----------
  const DEMO_RECT = { x: 350, y: 104, w: 890, h: 390 };
  const DEMO_VIEW = { x: 190, y: 280, w: 900 }; // 예시 창에 담는 무대 구역
  const KB_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm']; // 아랫줄에 Space
  const KB = { w: 42, h: 36, gap: 5, shift: [0, 14, 38] }; // shift: 실제 키보드처럼 줄마다 어긋나게

  // 키 하나: 이 기술에 쓰는 키는 금색 테두리, 누르는 순간에는 금색으로 채우고 살짝 내려앉음. 안 쓰는 키는 꺼진 모양
  function drawKey(label, x, y, w, used, on) {
    if (!used) { // 비활성: 외곽·광택 없이 납작하고 흐리게
      ctx.fillStyle = '#1a1f2c';
      ctx.fillRect(x, y, w, KB.h);
      text(label, x + w / 2, y + 25, 15, '#535a6c', 'center', 'big', 0);
      return;
    }
    const dy = on ? 3 : 0;
    box(x, y + dy, w, KB.h, on ? C.gold : '#3a2f0a', C.gold, 3);
    text(label, x + w / 2, y + dy + 25, 15, on ? C.ink : C.gold, 'center', 'big', on ? 0 : 1);
  }

  function drawKeyboardMap(item, held, x, y) {
    const step = KB.w + KB.gap;
    KB_ROWS.forEach((row, r) => {
      [...row].forEach((k, i) => drawKey(k.toUpperCase(), x + KB.shift[r] + i * step, y + r * (KB.h + KB.gap), KB.w, item.keys.includes(k), held.includes(k)));
    });
    drawKey('SPACE', x + KB.shift[2] + step, y + 3 * (KB.h + KB.gap), step * 5 - KB.gap, item.keys.includes('w'), false); // Space 도 점프 키
  }

  // 누르는 법 한 줄: [X] 는 키캡, 나머지는 글자. cx 가운데 정렬, y = 키캡 윗변
  const CAP = 46, CAP_PAD = 6;
  function drawHowLine(line, cx, y, held) {
    ctx.font = kit.font(30, 'big');
    const parts = line.split(/(\[[A-Z]\])/).filter(Boolean).map((s) => {
      const key = /^\[[A-Z]\]$/.test(s) ? s[1] : null;
      return { s, key, w: key ? CAP + CAP_PAD * 2 : ctx.measureText(s).width };
    });
    let x = cx - parts.reduce((a, p) => a + p.w, 0) / 2;
    for (const p of parts) {
      if (p.key) { // 누르는 순간 예시·키보드와 함께 켜진다
        const on = held.includes(p.key.toLowerCase()), dy = on ? 3 : 0, bx = Math.round(x + CAP_PAD);
        box(bx, y + dy, CAP, CAP, on ? C.gold : C.cream, on ? C.cream : '#b89a5c', 4);
        text(p.key, bx + CAP / 2, y + dy + 34, 30, C.ink, 'center', 'big', 0);
      } else text(p.s, x, y + 34, 30, C.cream, 'left', 'big', 3);
      x += p.w;
    }
  }

  function drawHowto(app, act) {
    backdrop(app.t, 'forest', 0.74);
    const item = HOWTO[app.howtoSel], demo = app.howto, R = DEMO_RECT;

    ctx.font = kit.font(45, 'big');
    ctx.textAlign = 'left';
    kit.heavyText('조작법', 44, 70, C.gold, C.goldDeep, 2, 4);
    smallButton('Esc  뒤로', W - 224, 34, 180, act.back);

    HOWTO.forEach((h, i) => {
      const y = R.y + i * 56, on = i === app.howtoSel;
      box(40, y, 280, 48, on ? '#2a2414' : C.panel, on ? C.gold : C.line, 3);
      text(h.name, 60, y + 33, 15, on ? C.gold : C.text, 'left', 'big', 2);
      hit(40, y, 280, 48, () => act.item(i));
    });

    box(R.x, R.y, R.w, R.h, '#0f1422', C.gold, 4);
    if (app.howtoReady()) kit.drawDemo(demo.state, { x: R.x + 4, y: R.y + 4, w: R.w - 8, h: R.h - 8 }, DEMO_VIEW);
    else text('불러오는 중' + '.'.repeat(1 + (Math.floor(app.t / 20) % 3)), R.x + R.w / 2, R.y + R.h / 2, 24, C.cream, 'center', 'big', 2);

    const ky = R.y + R.h + 14;
    drawKeyboardMap(item, demo.held, R.x + 4, ky);
    const lines = item.how.split('\n'), tx = R.x + 690; // 키보드 오른쪽에 누르는 법
    lines.forEach((line, i) => drawHowLine(line, tx, ky + 58 - (lines.length - 1) * 30 + i * 60, demo.held));

    footer('W/S · ↑↓ 항목     Esc 뒤로');
  }

  // 기술별 데미지 칸 한 줄
  function drawDamageRow(rows, x, y, w) {
    const cw = w / rows.length;
    rows.forEach((r, i) => {
      const cx = Math.round(x + i * cw);
      box(cx + 4, y, Math.floor(cw) - 8, 52, '#0b0f1a', C.line, 3);
      text(r.label, cx + cw / 2, y + 17, 12, C.dim, 'center', 'body', 1);
      text(String(r.damage), cx + cw / 2, y + 44, 24, C.gold, 'center', 'big', 2);
    });
  }

  // 오른쪽 설명: 스탯(공격력·체력) + 궁극기 설명. damage 를 주면 배수 안내 대신 기술별 실제 데미지 (설명 화면)
  function drawCharInfo(ch, x, y, w, damage) {
    const st = { attack: (ch.stats && ch.stats.attack) || TUNING.baseAttack, hp: (ch.stats && ch.stats.hp) || TUNING.maxHp };
    text('스탯', x, y + 18, 15, C.dim, 'left', 'big', 1);
    let ly = y + 34;
    [['공격력', st.attack, STAT_MAX.attack, '#ff8a4c'], ['체력', st.hp, STAT_MAX.hp, C.ok]].forEach(([label, v, max, color]) => {
      text(label, x, ly + 30, 24, C.text, 'left', 'big', 2);
      ctx.font = kit.font(45, 'big'); ctx.textAlign = 'right';
      kit.heavyText(String(v), x + 230, ly + 38, '#ffffff', color, 2, 3);
      // 칸으로 나뉜 픽셀 막대: 어두운 홈 + 얇은 테 안에, 칸마다 위 광택·아래 그림자. 마지막 칸은 살짝 밝게 (2026-11-29)
      const bx = x + 260, bw = w - 260, cells = 20, cw = bw / cells;
      const filled = Math.round((Math.min(v, max) / max) * cells);
      ctx.fillStyle = '#000'; ctx.fillRect(bx - 6, ly + 6, bw + 9, 34);
      ctx.fillStyle = C.line; ctx.fillRect(bx - 4, ly + 8, bw + 5, 30);
      ctx.fillStyle = '#0b0f1a'; ctx.fillRect(bx - 2, ly + 10, bw + 1, 26);
      for (let i = 0; i < cells; i++) {
        const cx = Math.round(bx + i * cw), cwid = Math.ceil(cw) - 3;
        ctx.fillStyle = i < filled ? color : 'rgba(255,255,255,0.06)';
        ctx.fillRect(cx, ly + 12, cwid, 22);
        if (i < filled) {
          ctx.fillStyle = 'rgba(255,255,255,' + (i === filled - 1 ? 0.55 : 0.3) + ')'; ctx.fillRect(cx, ly + 12, cwid, 4);
          ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(cx, ly + 29, cwid, 5);
          if (i === filled - 1) { ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(cx + cwid - 3, ly + 16, 3, 13); }
        }
      }
      ly += 56;
    });
    if (damage) {
      drawDamageRow(damage, x, ly + 4, w);
      ly += 70;
    } else {
      const M = TUNING.moves;
      text('모든 기술 데미지 = 공격력 × 배수   (펀치 ×' + M.punch1.power + ' · 3타 ×' + M.punch3.power + ' · 발차기 ×' + M.kick.power + ' · 잡기 ×' + M.grab.power + ')', x, ly + 8, 12, C.dim, 'left', 'body', 1);
      ly += 26;
    }

    ctx.fillStyle = C.line; ctx.fillRect(x, ly, w, 2);
    ly += 22;

    // 궁극기: 왼쪽 아이콘(키) + 이름, 아래 문장 설명
    const u = ch.ult, ic = 76, noUlt = u.type === 'none'; // 궁 없음 (KWON): 회색 칸, 게이지 표시 없음
    box(x + 4, ly + 4, ic - 8, ic - 8, noUlt ? '#22252e' : '#3a1410', noUlt ? C.dim : C.ult, 4);
    ctx.font = kit.font(60, 'big'); ctx.textAlign = 'center';
    kit.heavyText(u.key, x + ic / 2 - 2, ly + 60, noUlt ? C.dim : C.gold, noUlt ? '#111' : C.goldDeep, 2, 3);
    text(noUlt ? '궁극기 없음' : '궁극기', x + ic + 16, ly + 16, 15, noUlt ? C.dim : C.ult, 'left', 'big', 1);
    ctx.font = kit.font(45, 'big'); ctx.textAlign = 'left';
    kit.heavyText(u.title || u.name, x + ic + 16, ly + 70, '#ffffff', noUlt ? '#555b6e' : C.ult, 2, 3);
    if (!noUlt) text('게이지 ' + TUNING.ultGauge.max + ' 소모', x + w, ly + 22, 12, C.dim, 'right', 'body', 1);
    richText(ultSentences(ch), x, ly + ic + 30, w, 15, 28);
  }

  // ---------- VS ----------
  function drawVersus(app) {
    const v = app.versus;
    backdrop(app.t, v.map, 0.55);
    const k = Math.min(1, v.t / 20); // 양쪽에서 미끄러져 들어옴
    const ease = 1 - Math.pow(1 - k, 3);
    ctx.fillStyle = 'rgba(61,139,253,0.25)';
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(W / 2 + 40, 0); ctx.lineTo(W / 2 - 40, H); ctx.lineTo(0, H); ctx.fill();
    ctx.fillStyle = 'rgba(255,59,59,0.22)';
    ctx.beginPath(); ctx.moveTo(W, 0); ctx.lineTo(W / 2 + 40, 0); ctx.lineTo(W / 2 - 40, H); ctx.lineTo(W, H); ctx.fill();
    const [a, b] = v.chars;
    drawChar(a, 'idle', -200 + ease * 520, 600, 380, app.t);
    drawChar(b, 'idle', W + 200 - ease * 520, 600, 380, app.t, { flip: true });
    ctx.font = kit.font(150, 'big'); ctx.textAlign = 'center';
    const s = 1 + Math.max(0, 1 - v.t / 12) * 0.8;
    ctx.save(); ctx.translate(W / 2, 360); ctx.scale(s, s);
    kit.heavyText('VS', 0, 50, C.gold, C.goldDeep, 6, 8);
    ctx.restore();
    ctx.font = kit.font(60, 'big');
    ctx.textAlign = 'left'; kit.heavyText(CHARACTERS[a].name, 60, 660, '#fff', C.p1, 2, 4);
    ctx.textAlign = 'right'; kit.heavyText(CHARACTERS[b].name, W - 60, 660, '#fff', C.p2, 2, 4);
    text(v.names[0], 62, 692, 15, C.p1, 'left', 'big', 2);
    if (v.names[1] !== CHARACTERS[b].name) text(v.names[1], W - 62, 692, 15, C.p2, 'right', 'big', 2); // 보스(OMEN)는 큰 이름만
    const m = MAPS[v.map] || { name: v.map, en: '' };
    box(W / 2 - 200, 40, 400, 70, C.panel, C.line, 4);
    text('STAGE · ' + m.en, W / 2, 68, 12, C.dim, 'center', 'body', 1);
    text(m.name, W / 2, 98, 24, C.cream, 'center', 'big', 2);
  }

  // ---------- 겹쳐 띄우는 것 ----------
  function drawModal(modal) {
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, 0, W, H);
    const w = 640, h = 220, x = (W - w) / 2, y = (H - h) / 2;
    box(x, y, w, h, C.panel, C.gold, 5);
    text(modal.title, W / 2, y + 66, 30, C.gold, 'center', 'big', 3);
    let ly = y + 110;
    for (const line of wrap(modal.text || '', w - 60, 15, 'big')) { text(line, W / 2, ly, 15, C.text, 'center', 'big', 2); ly += 26; }
    text(modal.hint || 'Enter 확인', W / 2, y + h - 26, 12, C.cream, 'center', 'body', 1);
    hits.push({ x, y, w, h, onClick: modal.onOk });
  }

  function drawNetBadge(app) { // 대전 중 연결 상태
    const ls = app.net;
    if (!ls) return;
    if (ls.stalled > 20) {
      box(W / 2 - 190, 140, 380, 50, 'rgba(10,12,20,0.9)', C.bad, 4);
      text('상대 응답을 기다리는 중' + '.'.repeat(1 + (Math.floor(app.t / 20) % 3)), W / 2, 172, 15, C.cream, 'center', 'big', 2);
    }
    const route = app.p2p && app.p2p.open ? 'P2P 직접 연결' : app.p2p && app.p2p.state === 'connecting' ? 'P2P 연결 중' : '서버 경유';
    if (ls.ping) text('PING ' + ls.ping + 'ms · ' + route, W / 2, 112, 12, ls.ping < 100 ? C.ok : ls.ping < 180 ? C.gold : C.bad, 'center', 'body', 1);
    if (ls.desync) text('⚠ 동기화 어긋남', W - 20, 130, 12, C.bad, 'right', 'body', 1);
  }

  // 대전에 들어가고 나올 때의 픽셀 페이드 (src/transition.js). from: 어두워지는 동안 보여 줄 직전 화면
  const CELL = 40;
  function drawFrozen(from) { ctx.drawImage(from, 0, 0, W, H); }
  function drawPixelCover(tr, t) {
    const cols = W / CELL, rows = H / CELL;
    ctx.fillStyle = '#000';
    if (tr.cover >= 1) ctx.fillRect(0, 0, W + 1, H + 1);
    else for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (pixelCovered(x, y, cols, rows, tr.cover)) ctx.fillRect(x * CELL, y * CELL, CELL + 1, CELL + 1); // +1: 칸 사이 실금 방지
    }
    if (tr.loading) text('불러오는 중' + '.'.repeat(1 + (Math.floor(t / 20) % 3)), W - 76, H - 24, 15, C.cream, 'right', 'big', 2); // 오른쪽 끝은 소리 버튼 자리
  }

  // 화면 우하단 소리 켜기/끄기 버튼 (모든 화면에서 맨 위에). 도트 그림: 스피커 + 음파(켜짐) / X(꺼짐)
  const SPEAKER = {
    on:  ['....#.......', '...##....#..', '..###..#..#.', '#####...#.#.', '#####...#.#.', '#####...#.#.', '..###..#..#.', '...##....#..', '....#.......'],
    off: ['....#.......', '...##.......', '..###..#...#', '#####...#.#.', '#####....#..', '#####...#.#.', '..###..#...#', '...##.......', '....#.......'],
  };
  function drawSoundButton(muted, onToggle) {
    const w = 44, h = 36, x = W - w - 12, y = H - h - 12, p = 3;
    box(x, y, w, h, C.panel, muted ? C.line : C.gold, p);
    ctx.fillStyle = muted ? C.dim : C.gold;
    SPEAKER[muted ? 'off' : 'on'].forEach((row, j) => {
      for (let i = 0; i < row.length; i++) if (row[i] === '#') ctx.fillRect(x + 4 + i * p, y + 5 + j * p, p, p);
    });
    hits.push({ x: x - p, y: y - p, w: w + 2 * p, h: h + 2 * p, onClick: onToggle, always: true }); // always: 전환 중·알림창에도 눌림
  }

  return {
    soundButton: drawSoundButton,
    frozen: drawFrozen, pixelCover: drawPixelCover,
    hits: () => hits,
    begin() { hits = []; },
    title: drawTitle, pvp: drawPvpMenu, ai: drawAiMenu, host: drawHost, join: drawJoin, select: drawSelect, info: drawInfo, howto: drawHowto, versus: drawVersus,
    modal: drawModal, netBadge: drawNetBadge,
  };
}
