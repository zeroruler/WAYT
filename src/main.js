'use strict';
// 앱 흐름 + 고정 타임스텝 루프.
//   title → (PvP) pvp → host | join → select → versus → game
//         → (vs AI) ai(난이도) → select → versus → game
//         → (연습) select → versus → game
//         → howto(조작법) · info(캐릭터 설명)
//   대전(versus·game)에 들어가고 나올 때는 픽셀 페이드(src/transition.js), 배경음악은 src/bgm.js
// 시뮬레이션은 1/60초 단위 step, 렌더는 브라우저 주사율대로.
// 온라인은 롤백 넷코드(src/net.js): 상대 입력은 예측해서 바로 진행하고, 틀리면 되감아 다시 계산한다.

(function main() {
  const canvas = document.getElementById('game');
  const renderer = createRenderer(canvas);
  const ui = createUI(renderer.kit);
  const W = TUNING.stage.width, H = TUNING.stage.height;
  const STEP_MS = 1000 / TUNING.fps;

  const app = {
    scene: 'title', t: 0, sel: 0,
    mode: null,            // 'pvp' | 'ai' | 'practice'
    aiLevel: 1,            // vs AI 난이도 (AI_LEVELS 순서)
    omenLevel: 3,          // 난이도 메뉴 OMEN 칸에서 고른 단계 (AI_OMEN_LEVELS 중 하나)
    aiUnlock: 0,           // 풀린 OMEN 숨은 단계 수 (0: OMEN 만, 1: + EXTRA, 2: + EXTRA-HIGH)
    infoSel: 0,            // 캐릭터 설명 화면에서 보는 캐릭터 (rosterIds 순서)
    howtoSel: 0, howto: null, howtoReady: () => false, // 조작법 화면: 고른 항목, 재생 중인 예시, 그림을 다 받았나
    conn: null, slot: 0, code: '', joinCode: '', connecting: false,
    status: '', statusKind: '', toast: null, toastT: 0,
    pick: { me: { cursor: 0, locked: false }, opp: { cursor: 0, locked: false } },
    versus: null,
    game: null,            // { state, dummy, ai, names }
    net: null,             // 온라인 대전 롤백 넷코드 (createNetplay)
    p2p: null,             // WebRTC 직접 연결 (createP2P). 안 열리면 서버 중계
    modal: null,           // { title, text, hint, onOk, onBack }
    debug: false,
  };
  const dbg = { paused: false }; // 콘솔에서 __game.dbg.paused = true 로 멈춤

  // ---------- 배경음악 · 화면 전환 ----------
  const audio = new Audio();
  const bgm = createBgm({
    audio,
    // 파일 전체를 받아 두고 재생. 처음에는 로비 곡만, 대전 곡은 대전에 들어갈 때(loadScene) 받는다
    load: (src) => fetch(assetUrl(src)).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(src)))).then((b) => URL.createObjectURL(b)),
  });
  bgm.preload(['lobby']);
  for (const type of ['keydown', 'pointerdown']) window.addEventListener(type, () => bgm.unlock(), true);
  // 게임 탭이 안 보이면(다른 탭·창 최소화) 음악을 멈춘다
  bgm.setHidden(document.hidden);
  document.addEventListener('visibilitychange', () => bgm.setHidden(document.hidden));

  // 버튼 결정음: 대전(versus·game)에 들어가기 전 메뉴에서만. 화면이 바뀌기 전에 불러야 함
  const clickAudio = new Audio();
  const clickSound = createClickSound(clickAudio);
  const click = () => { if (!inMatch(app.scene)) clickSound.play(); };

  // 효과음: 메뉴 소리는 여기서, 대전·VS 소리는 cues(src/cues.js) 가 고른다
  const sounds = createSoundBank({
    createContext: () => { const C = window.AudioContext || window.webkitAudioContext; return C ? new C() : null; },
    load: (src) => fetch(assetUrl(src)).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(src)))),
    element: (src) => new Audio(assetUrl(src)),
  });
  const cues = createCues(sounds);
  sounds.preload();
  for (const type of ['keydown', 'pointerdown']) window.addEventListener(type, () => sounds.unlock(), true);
  sounds.setHidden(document.hidden);
  document.addEventListener('visibilitychange', () => sounds.setHidden(document.hidden));
  const back = () => sounds.play('back');

  // 우하단 소리 버튼: 배경음악·효과음·처형 영상 소리를 한꺼번에
  const soundSwitch = createMuteSwitch(() => window.localStorage, (muted) => {
    audio.muted = muted; clickAudio.muted = muted; sounds.setMuted(muted); renderer.setMuted(muted);
  });
  const toggleSound = () => { soundSwitch.toggle(); click(); }; // 켰을 때는 클릭음이 들림

  const transition = createTransition();
  const frozen = document.createElement('canvas'); // 어두워지는 동안 보여 줄 직전 화면
  const inMatch = (scene) => scene === 'versus' || scene === 'game';
  const fading = () => transition.active && !app.modal; // 전환 중에는 입력을 받지 않는다 (알림창은 예외)

  // 검은 화면에서 다음 화면에 필요한 것을 받는다
  function loadScene() {
    const match = inMatch(app.scene);
    const waits = [
      match ? renderer.preload(app.versus.chars) : renderer.preload(rosterIds(), { menu: true }),
      bgm.preload(match ? matchTracks(app.versus.seed) : ['lobby']),
    ];
    return () => waits.every((done) => done());
  }
  function startFade() {
    if (transition.phase === 'idle' || transition.phase === 'in') {
      frozen.width = canvas.width; frozen.height = canvas.height;
      frozen.getContext('2d').drawImage(canvas, 0, 0);
      sounds.play('pixel_fade');
    }
    transition.start(loadScene);
  }

  function go(scene) {
    if (scene !== 'game') { renderer.stopVideo(); cues.reset(); } // 처형 영상 도중에 화면을 나가면 영상·소리를 멈춤
    if (inMatch(scene) !== inMatch(app.scene)) startFade(); // 대전에 들어가거나 나올 때
    app.scene = scene; app.sel = 0; app.status = ''; app.statusKind = ''; app.toast = null;
  }
  function setStatus(s, kind = 'info') { app.status = s; app.statusKind = kind; if (kind === 'error') sounds.play('error'); }
  // extra.sound: 창이 뜰 때 낼 소리
  function showModal(title, text, onOk, extra = {}) {
    app.modal = Object.assign({ title, text, onOk: () => { app.modal = null; onOk && onOk(); } }, extra);
    if (extra.sound) sounds.play(extra.sound);
  }
  const closeModal = () => { app.modal = null; };

  // ---------- 네트워크 ----------
  function leaveRoom() {
    if (app.conn) app.conn.close();
    if (app.p2p) app.p2p.close();
    app.conn = null; app.net = null; app.p2p = null; app.code = ''; app.connecting = false;
  }
  function toTitle() { saveAIMemory(); leaveRoom(); app.game = null; app.mode = null; go('title'); }

  // ---------- 학습 AI(OMEN) 기억: 이 브라우저에 저장, 판이 끝나도 남는다 ----------
  const AI_MEMORY_KEY = 'cmbt.ai.memory.v1';
  function loadAIMemory() {
    try { const m = JSON.parse(localStorage.getItem(AI_MEMORY_KEY)); if (m && m.v === 1 && m.t) return m; } catch (e) { /* 없음·막힘 */ }
    return createAIMemory();
  }
  function saveAIMemory() {
    try { localStorage.setItem(AI_MEMORY_KEY, JSON.stringify(app.aiMemory)); } catch (e) { /* 개인 창 등 */ }
  }
  app.aiMemory = loadAIMemory();
  function resetAIMemory() { app.aiMemory = createAIMemory(); saveAIMemory(); }

  // OMEN 숨은 단계 해금: OMEN 을 이기면 EXTRA, EXTRA 를 이기면 EXTRA-HIGH (이 브라우저에 저장)
  const AI_UNLOCK_KEY = 'cmbt.ai.unlock.v1';
  try { app.aiUnlock = Math.max(0, Math.min(AI_OMEN_LEVELS.length - 1, Number(localStorage.getItem(AI_UNLOCK_KEY)) || 0)); } catch (e) { /* 막힘 */ }
  function saveAIUnlock() { try { localStorage.setItem(AI_UNLOCK_KEY, String(app.aiUnlock)); } catch (e) { /* 개인 창 등 */ } }
  const AI_OMEN_ROW = 3; // 난이도 메뉴에서 OMEN 칸 (쉬움·보통·어려움 다음)
  const aiRowOf = (level) => (AI_LEVELS[level].boss ? AI_OMEN_ROW : level);
  // OMEN 칸에서 좌우로 단계 넘기기. 잠긴 단계도 볼 수는 있다 (빨간 자물쇠, 고를 수는 없음)
  const omenLocked = () => AI_OMEN_LEVELS.indexOf(app.omenLevel) > app.aiUnlock;
  function omenShift(d) {
    const i = AI_OMEN_LEVELS.indexOf(app.omenLevel) + d;
    if (i < 0 || i >= AI_OMEN_LEVELS.length) return;
    sounds.play('cursor');
    app.omenLevel = AI_OMEN_LEVELS[i];
  }

  function onNetMessage(m) {
    switch (m.t) {
      case 'welcome':
        app.slot = m.slot;
        if (m.peer) enterSelect();                       // 손님: 방장이 이미 있음
        else setStatus('상대를 기다리는 중', 'wait');       // 방장
        break;
      case 'peer-join':
        if (app.scene === 'host') { sounds.play('opponent_join'); enterSelect(); }
        break;
      case 'peer-leave':
        app.net = null;
        cues.reset();
        showModal('상대가 나갔어요', '대전이 끝났습니다. 시작 화면으로 돌아갑니다.', toTitle, { sound: 'notice' });
        break;
      case 'cursor':
        if (app.scene === 'select' && m.i !== app.pick.opp.cursor) sounds.play('opponent_cursor');
        app.pick.opp.cursor = m.i; break;
      case 'lock': app.pick.opp.locked = true; app.pick.opp.cursor = m.i; sounds.play('opponent_lock'); maybeStart(); break;
      case 'unlock': app.pick.opp.locked = false; break;
      case 'start': if (app.scene === 'select') startVersus(m.chars, m.map, m.seed); break;
      case 'rematch': if (app.scene === 'game') { sounds.play('rematch'); enterSelect(); } break;
      case 'in': case 'sum': case 'ping': case 'pong': if (app.net) app.net.receive(m); break;
      case 'rtc': if (app.p2p) app.p2p.receive(m); break;
    }
  }
  function onNetClose(reason) {
    app.conn = null; app.connecting = false; app.net = null;
    cues.reset();
    if (reason === 'notFound') { if (app.scene === 'join') setStatus('그런 방이 없어요. 코드를 확인해 주세요', 'error'); else showModal('방을 찾을 수 없어요', '', toTitle, { sound: 'error' }); return; }
    if (reason === 'full') { setStatus('이미 두 명이 들어간 방이에요', 'error'); return; }
    if (app.scene === 'host' || app.scene === 'join') { setStatus('서버 연결이 끊겼어요. 다시 시도해 주세요', 'error'); return; }
    showModal('연결이 끊겼어요', '서버와의 연결이 끊어졌습니다. 시작 화면으로 돌아갑니다.', toTitle, { sound: 'notice' });
  }

  async function hostRoom() {
    leaveRoom();
    app.mode = 'pvp';
    go('host');
    setStatus('방 만드는 중', 'wait');
    try {
      const code = await createRoom();
      if (app.scene !== 'host') return; // 기다리는 사이 나감
      app.code = code;
      app.conn = connectRoom(code, { onMessage: onNetMessage, onClose: onNetClose });
    } catch (e) {
      setStatus('방 서버에 연결할 수 없어요 (서버: ' + serverBase() + ')', 'error');
    }
  }

  function joinRoom() {
    if (app.joinCode.length !== ROOM_CODE_LEN || app.connecting) return;
    leaveRoom();
    app.mode = 'pvp';
    app.connecting = true;
    app.code = app.joinCode;
    setStatus('입장하는 중', 'wait');
    app.conn = connectRoom(app.joinCode, { onMessage: onNetMessage, onClose: onNetClose });
  }

  function copy(textToCopy, kind) {
    sounds.play('copied');
    const done = () => { app.toast = kind; app.toastT = 150; };
    if (navigator.clipboard) navigator.clipboard.writeText(textToCopy).then(done, done); else done();
  }
  const inviteLink = () => location.origin + location.pathname + '?room=' + app.code;

  // 넷코드가 쓰는 길: P2P 가 열려 있으면 직접, 아니면 서버 중계. 해시 비교처럼 잃으면 안 되는 건 서버로
  const netLink = {
    get slot() { return app.slot; },
    send(obj) { if (!(app.p2p && app.p2p.send(obj)) && app.conn) app.conn.send(obj); },
    sendReliable(obj) { if (app.conn) app.conn.send(obj); },
  };

  // ---------- 캐릭터 선택 ----------
  function enterSelect() {
    app.connecting = false;
    app.pick = { me: { cursor: app.pick.me.cursor || 0, locked: false }, opp: { cursor: 0, locked: false } };
    app.net = null;
    go('select');
    if (app.mode !== 'pvp') return;
    app.conn.send({ t: 'cursor', i: app.pick.me.cursor });
    if (!app.p2p) { // 캐릭터 고르는 동안 P2P 연결을 미리 맺어 둔다
      app.p2p = createP2P(app.conn, onNetMessage);
      if (app.slot === 0) app.p2p.start();
    }
  }

  function moveCursor(d) {
    const me = app.pick.me;
    if (me.locked) return;
    me.cursor = (me.cursor + d + ROSTER_SLOTS) % ROSTER_SLOTS;
    sounds.play('cursor');
    if (app.mode === 'pvp') app.conn.send({ t: 'cursor', i: me.cursor });
  }

  function confirmPick() {
    const me = app.pick.me, id = rosterIds()[me.cursor];
    if (me.locked || !id) return; // 빈 칸(준비 중)은 고를 수 없음
    click();
    me.locked = true;
    if (app.mode === 'practice') {
      startVersus([id, 'DUMMY'], pickMap(), (Math.random() * 2 ** 32) >>> 0);
      return;
    }
    if (app.mode === 'ai') { // CPU 캐릭터는 랜덤
      const ids = rosterIds().filter(Boolean);
      const lv = AI_LEVELS[app.aiLevel];
      const cpu = lv.boss ? lv.char : ids[Math.floor(Math.random() * ids.length)]; // 최상위(OMEN 단계들)는 OMEN 캐릭터로 고정
      startVersus([id, cpu], pickMap(), (Math.random() * 2 ** 32) >>> 0);
      return;
    }
    app.conn.send({ t: 'lock', i: me.cursor, char: id });
    maybeStart();
  }

  function selectBack() {
    const me = app.pick.me;
    if (me.locked) { sounds.play('unready'); me.locked = false; if (app.mode === 'pvp') app.conn.send({ t: 'unlock' }); return; }
    back();
    if (app.mode === 'pvp') showModal('방에서 나갈까요?', '상대와의 연결이 끊어집니다.', toTitle, { hint: 'Enter 나가기   Esc 계속', onBack: closeModal });
    else if (app.mode === 'ai') { go('ai'); app.sel = aiRowOf(app.aiLevel); }
    else toTitle();
  }

  // 방장만 대전 시작을 정한다: 둘 다 결정하면 맵을 랜덤으로 고르고 알린다
  function maybeStart() {
    if (app.mode !== 'pvp' || app.slot !== 0 || app.scene !== 'select') return;
    const { me, opp } = app.pick;
    if (!me.locked || !opp.locked) return;
    const ids = rosterIds();
    const chars = [ids[me.cursor], ids[opp.cursor]];
    const map = pickMap(), seed = (Math.random() * 2 ** 32) >>> 0;
    app.conn.send({ t: 'start', chars, map, seed });
    startVersus(chars, map, seed);
  }

  function playerNames() {
    if (app.mode === 'practice') return ['P1', 'DUMMY'];
    if (app.mode === 'ai') return ['P1', AI_LEVELS[app.aiLevel].boss ? CHARACTERS.OMEN.name : 'CPU']; // 보스(OMEN)는 CPU 대신 이름 그대로 (HUD·승리 문구). 캐릭터 이름과 같으면 HUD 에 한 번만
    return app.slot === 0 ? ['1P (나)', '2P'] : ['1P', '2P (나)'];
  }

  function startVersus(chars, map, seed) {
    app.versus = { chars, map, seed, t: 0, names: playerNames() };
    go('versus');
  }

  // ---------- 대전 ----------
  let acc = 0, pingT = 0;
  const prevPos = [{ x: 0, y: 0 }, { x: 0, y: 0 }];

  function startGame() {
    const v = app.versus;
    const state = createState({ mode: app.mode === 'practice' ? 'practice' : 'match', p1: v.chars[0], p2: v.chars[1], map: v.map, seed: v.seed });
    app.game = {
      state, names: v.names,
      dummy: app.mode === 'practice' ? createDummy(1) : null,
      ai: app.mode === 'ai' ? createAI(app.aiLevel, v.seed ^ 0x5bd1e995, app.aiMemory) : null,
    };
    app.net = app.mode === 'pvp' ? createNetplay(netLink, 2) : null;
    pingT = 1000;
    state.fighters.forEach((f, i) => { prevPos[i].x = f.x; prevPos[i].y = f.y; });
    renderer.reset();
    cues.reset();
    keyboard.reset();
    acc = 0;
    go('game');
  }

  function gameMeta(code, e) { // 연습 모드 전용 단축키 (온라인에서는 디버그 표시만)
    const g = app.game;
    if (code === 'Backquote') { app.debug = !app.debug; return; }
    if (app.mode === 'ai' && code === 'KeyR' && g.state.phase === 'matchEnd' && !app.modal) { // 같은 캐릭터로 다시 붙기
      sounds.play('rematch'); cues.reset(); setMode(g.state, 'match'); g.ai = createAI(app.aiLevel, (Math.random() * 2 ** 32) >>> 0, app.aiMemory);
      return;
    }
    if (app.mode !== 'practice' || app.modal) return;
    const state = g.state;
    if (/^Digit[1-5]$/.test(code)) {
      setDummyMode(g.dummy, Number(code.slice(5)));
      // 가만히 서 있기(1)는 허수아비, 동작이 필요한 2~5 는 내 캐릭터 복제 (허수아비는 가드·펀치·점프·앉기 그림이 없음)
      const want = g.dummy.mode === 1 ? 'DUMMY' : state.fighters[0].charId;
      if (state.fighters[1].charId !== want) { setFighterChar(state, 1, want); cues.reset(); renderer.reset(); }
    }
    else if (code === 'KeyR') {
      if (state.phase === 'matchEnd') sounds.play('rematch');
      cues.reset();
      if (state.mode === 'match') setMode(state, 'match'); else resetRound(state);
    }
    else if (code === 'KeyM') { cues.reset(); setMode(state, state.mode === 'match' ? 'practice' : 'match'); }
    else if (code === 'KeyU') { // 궁 고정: U 내 캐릭터, Shift+U 더미
      const n = state.events.length;
      toggleUltLock(state, e && e.shiftKey ? 1 : 0);
      onStep(state, state.events.splice(n)); // 스텝 밖에서 난 이벤트 → 바로 연출
    }
  }

  const keyboard = createKeyboard(window, KEYMAP_P1, (code, e) => { if (app.scene === 'game') gameMeta(code, e); });

  // 한 프레임이 지날 때마다: 화면 이펙트와 효과음
  function onStep(state, events) {
    renderer.consume(events);
    cues.step(state, events, app.mode === 'pvp' ? app.slot : 0);
  }

  function runSim(dt) {
    const g = app.game, state = g.state;
    if (app.mode === 'pvp' && !app.net) { acc = 0; return; } // 상대가 나감: 화면 정지
    acc += Math.min(dt, 250) * renderer.timeScale(); // 탭 전환 등으로 멈췄다 와도 폭주하지 않게. KO 때는 슬로모션
    if (dbg.paused && !app.net) acc = 0;
    if (app.net) {
      const net = app.net;
      net.reconcile(state); // 틀린 예측이 있으면 되감아 다시 계산
      if ((pingT += dt) >= 1000) { pingT = 0; net.sendPing(); }
      while (acc >= STEP_MS) {
        if (net.shouldWait(state)) { acc -= STEP_MS; continue; } // 상대보다 앞서면 한 프레임 쉼
        for (const f of state.fighters) { prevPos[f.index].x = f.x; prevPos[f.index].y = f.y; }
        if (!net.advance(state, () => keyboard.sample(), (ev) => onStep(state, ev))) { acc = Math.min(acc, STEP_MS * 3); break; } // 연결이 많이 느림: 대기
        acc -= STEP_MS;
      }
      return;
    }
    while (acc >= STEP_MS) {
      for (const f of state.fighters) { prevPos[f.index].x = f.x; prevPos[f.index].y = f.y; }
      const phase = state.phase;
      step(state, keyboard.sample(), g.ai ? aiInput(g.ai, state, 1) : dummyInput(g.dummy, state, 1));
      onStep(state, state.events);
      if (g.ai) {
        if (g.ai.events.length) renderer.consume(g.ai.events.splice(0)); // OMEN 이 버릇을 읽었을 때 'READ'
        if (phase !== state.phase && (state.phase === 'roundEnd' || state.phase === 'matchEnd')) {
          if (state.phase === 'matchEnd' && g.ai.mem) g.ai.mem.matches++;
          const lv = AI_LEVELS[app.aiLevel], next = lv.tier + 1;
          if (state.phase === 'matchEnd' && lv.boss && state.matchWinner === 0 && next < AI_OMEN_LEVELS.length && next > app.aiUnlock) {
            app.aiUnlock = next; saveAIUnlock(); // 이겼다: 다음 숨은 단계 해금 (알림 없이 조용히)
          }
          if (g.ai.mem) saveAIMemory();
        }
      }
      acc -= STEP_MS;
    }
  }

  function drawGame(fps) {
    const g = app.game, state = g.state;
    // 고주사율 화면에서 끊김 없게: 직전 스텝과 현재 스텝 사이 위치로 그린다 (그리는 동안만, 상태는 그대로 복구)
    const alpha = dbg.paused || (app.net && app.net.stalled) ? 1 : Math.min(1, acc / STEP_MS);
    const saved = state.fighters.map((f) => [f.x, f.y]);
    for (const f of state.fighters) {
      const p = prevPos[f.index];
      if (Math.abs(f.x - p.x) < 40 && Math.abs(f.y - p.y) < 40) { // 순간이동(던지기 착지·리셋)은 보간 안 함
        f.x = p.x + (f.x - p.x) * alpha;
        f.y = p.y + (f.y - p.y) * alpha;
      }
    }
    const online = app.mode === 'pvp';
    renderer.draw(state, {
      debug: app.debug, fps, dummy: g.dummy, names: g.names, me: online ? app.slot : 0,
      hint: online ? '온라인 대전 · 방 ' + app.code + '   ·   Esc 나가기   ` 디버그'
        : g.ai ? 'vs AI · ' + AI_LEVELS[app.aiLevel].name + '   ·   Esc 나가기   ` 디버그' : null,
      matchEndHint: online ? 'Enter 캐릭터 다시 고르기   Esc 나가기'
        : g.ai ? 'R 다시 붙기   Enter 캐릭터 다시 고르기   Esc 나가기' : null,
    });
    state.fighters.forEach((f, i) => { f.x = saved[i][0]; f.y = saved[i][1]; });
    if (!renderer.execBar(state)) ui.netBadge(app); // 처형 시네마 바가 내려와 HUD 가 걷힌 동안은 핑도 숨김
  }

  // ---------- 키·마우스 ----------
  const ACT = {
    ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
    ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
    Enter: 'ok', NumpadEnter: 'ok', Space: 'ok', KeyJ: 'ok',
    Escape: 'back', KeyK: 'back',
  };

  const menuAct = {
    title: { count: 5, pick(i) {
      click();
      if (i === 0) { app.mode = 'pvp'; go('pvp'); }
      else if (i === 1) { app.mode = 'ai'; go('ai'); app.sel = aiRowOf(app.aiLevel); }
      else if (i === 2) { app.mode = 'practice'; enterSelect(); }
      else if (i === 3) openHowto();
      else go('info');
    }, back() {} },
    ai: { count: AI_OMEN_ROW + 2, pick(i) { // 쉬움 · 보통 · 어려움 · OMEN(좌우로 단계) · 뒤로
      if (i === AI_OMEN_ROW + 1) { menuAct.ai.back(); return; }
      if (i === AI_OMEN_ROW && omenLocked()) return; // 잠긴 단계는 고를 수 없음
      click(); app.aiLevel = i === AI_OMEN_ROW ? app.omenLevel : i; enterSelect();
    }, back: () => { back(); toTitle(); app.sel = 1; } },
    pvp: { count: 3, pick(i) { if (i === 2) { menuAct.pvp.back(); return; } click(); if (i === 0) hostRoom(); else { app.joinCode = ''; go('join'); } }, back: () => { back(); toTitle(); } },
  };
  // 캐릭터 설명 화면: 좌우로 넘기고, 뒤로 가면 시작 화면의 '캐릭터 설명'에 커서
  function showInfo(i) {
    const n = rosterIds().length, next = ((i % n) + n) % n;
    if (next !== app.infoSel) sounds.play('cursor');
    app.infoSel = next;
  }
  function infoBack() { back(); toTitle(); app.sel = 4; }
  // 조작법 화면: 항목마다 예시를 처음부터 재생 (소리 없음). 이전 예시의 이펙트는 지운다
  let howtoAcc = 0;
  function startDemo(i) {
    app.howtoSel = i;
    app.howto = createHowtoDemo(i);
    howtoAcc = 0;
    renderer.reset();
  }
  function openHowto() {
    app.howtoReady = renderer.preload(HOWTO_CHARS); // 메뉴에서는 대기 컷만 받아 두므로 나머지 동작을 받는다
    startDemo(0);
    go('howto');
  }
  function showHowto(i) {
    const n = HOWTO.length, next = ((i % n) + n) % n;
    if (next === app.howtoSel) return;
    sounds.play('cursor');
    startDemo(next);
  }
  function howtoBack() { back(); renderer.reset(); app.howto = null; toTitle(); app.sel = 3; }
  function runHowto(dt) {
    if (!app.howtoReady() || transition.active) return;
    howtoAcc += Math.min(dt, 100); // 탭을 숨겼다 와도 몰아서 감지 않게
    while (howtoAcc >= STEP_MS) {
      howtoAcc -= STEP_MS;
      const loops = app.howto.loops;
      const events = stepHowtoDemo(app.howto);
      if (app.howto.loops !== loops) renderer.reset();
      else renderer.consume(events);
    }
  }
  // 코드로 입장 버튼 (초대 링크로 바로 들어올 때는 joinRoom 만)
  function submitJoin() { if (app.joinCode.length === ROOM_CODE_LEN && !app.connecting) click(); joinRoom(); }
  // 메뉴에서 고른 줄 옮기기 (키보드·마우스 올리기)
  function select(i) { if (i !== app.sel) sounds.play('cursor'); app.sel = i; }

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey) return; // 붙여넣기 등은 paste 이벤트로
    const code = e.code, a = ACT[code];
    if (fading()) return;
    if (app.modal) {
      if (a === 'ok') { click(); app.modal.onOk(); }
      else if (a === 'back') { back(); (app.modal.onBack || app.modal.onOk)(); }
      return;
    }
    switch (app.scene) {
      case 'title': case 'pvp': case 'ai': {
        const m = menuAct[app.scene];
        if (e.repeat && a === 'ok') return;
        if (a === 'up') select((app.sel + m.count - 1) % m.count);
        else if (a === 'down') select((app.sel + 1) % m.count);
        else if (a === 'ok') m.pick(app.sel);
        else if (a === 'back') m.back();
        else if (app.scene === 'ai' && app.sel === AI_OMEN_ROW && (a === 'left' || a === 'right')) omenShift(a === 'left' ? -1 : 1);
        else if (app.scene === 'ai' && code === 'Backspace' && app.sel === AI_OMEN_ROW) {
          const name = CHARACTERS.OMEN.name;
          showModal(name + '의 기억을 지울까요?', '지금까지 배운 당신의 버릇을 모두 잊고 처음부터 다시 배웁니다.', resetAIMemory, { hint: 'Enter 지우기   Esc 취소', onBack: closeModal });
        }
        break;
      }
      case 'host':
        if (code === 'Escape' || code === 'KeyK') { back(); toTitle(); }
        else if (code === 'KeyC' && app.code) copy(app.code, 'code');
        else if (code === 'KeyL' && app.code) copy(inviteLink(), 'link');
        break;
      case 'join':
        if (code === 'Escape') { back(); leaveRoom(); go('pvp'); app.sel = 1; }
        else if (code === 'Enter' || code === 'NumpadEnter') submitJoin();
        else if (code === 'Backspace' && !app.connecting) { if (app.joinCode) sounds.play('code_erase'); app.joinCode = app.joinCode.slice(0, -1); app.status = ''; }
        else if (!app.connecting) {
          const ch = roomCodeChar(code);
          if (ch && app.joinCode.length < ROOM_CODE_LEN) { sounds.play('code_type'); app.joinCode += ch; app.status = ''; }
        }
        e.preventDefault();
        break;
      case 'select':
        if (e.repeat && a !== 'left' && a !== 'right') return;
        if (a === 'left' || a === 'up') moveCursor(-1);
        else if (a === 'right' || a === 'down') moveCursor(1);
        else if (a === 'ok') confirmPick();
        else if (a === 'back') selectBack();
        break;
      case 'info':
        if (a === 'left' || a === 'up') showInfo(app.infoSel - 1);
        else if (a === 'right' || a === 'down') showInfo(app.infoSel + 1);
        else if (a === 'back' && !e.repeat) infoBack();
        break;
      case 'howto':
        if (a === 'up' || a === 'left') showHowto(app.howtoSel - 1);
        else if (a === 'down' || a === 'right') showHowto(app.howtoSel + 1);
        else if (a === 'back' && !e.repeat) howtoBack();
        e.preventDefault();
        break;
      case 'versus':
        break;
      case 'game':
        if (e.repeat) return;
        if (code === 'Escape') {
          back();
          if (app.mode === 'practice' || app.mode === 'ai') toTitle();
          else showModal('대전에서 나갈까요?', '상대와의 연결이 끊어지고 시작 화면으로 돌아갑니다.', toTitle, { hint: 'Enter 나가기   Esc 계속', onBack: closeModal });
        } else if (code === 'Enter' && app.mode === 'ai' && app.game.state.phase === 'matchEnd') {
          sounds.play('rematch');
          enterSelect();
        } else if (code === 'Enter' && app.mode === 'pvp' && app.game.state.phase === 'matchEnd') {
          app.conn.send({ t: 'rematch' });
          sounds.play('rematch');
          enterSelect();
        }
        break;
    }
  });

  window.addEventListener('paste', (e) => {
    if (app.scene !== 'join' || app.connecting) return;
    let s = (e.clipboardData && e.clipboardData.getData('text')) || '';
    const m = s.match(/[?&]room=([A-Za-z0-9]+)/);
    if (m) s = m[1];
    app.joinCode = normalizeRoomCode(s).slice(0, ROOM_CODE_LEN);
    if (app.joinCode) sounds.play('code_paste');
    app.status = '';
    e.preventDefault();
  });

  function toLogical(e) {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  }
  function hitAt(e) {
    const p = toLogical(e);
    const list = ui.hits();
    for (let i = list.length - 1; i >= 0; i--) {
      const h = list[i];
      if (p.x >= h.x && p.x <= h.x + h.w && p.y >= h.y && p.y <= h.y + h.h) return h;
    }
    return null;
  }
  canvas.addEventListener('mousemove', (e) => {
    const h = hitAt(e);
    canvas.style.cursor = h ? 'pointer' : 'default';
    if (h && h.hoverIndex != null && h.onHover) h.onHover(h.hoverIndex);
  });
  canvas.addEventListener('click', (e) => {
    const h = hitAt(e);
    if (!h || !h.onClick || (fading() && !h.always)) return;
    if (app.modal && h.onClick === app.modal.onOk) click(); // 알림창 (다른 버튼들은 각 동작에서)
    h.onClick();
  });

  const actions = {
    title: { pick: (i) => menuAct.title.pick(i), hover: select },
    pvp: { pick: (i) => menuAct.pvp.pick(i), hover: select },
    ai: { pick: (i) => menuAct.ai.pick(i), hover: select, omenShift },
    host: { copyCode: () => copy(app.code, 'code'), copyLink: () => copy(inviteLink(), 'link') },
    join: { submit: submitJoin },
    info: { slot: showInfo, back: infoBack },
    howto: { item: showHowto, back: howtoBack },
    select: { slot: (i) => { if (i === app.pick.me.cursor) confirmPick(); else if (!app.pick.me.locked) moveCursor(i - app.pick.me.cursor); } },
  };

  // 초대 링크(?room=CODE)로 들어오면 바로 입장
  (function autoJoin() {
    const params = new URLSearchParams(location.search);
    const room = normalizeRoomCode(params.get('room'));
    if (room.length !== ROOM_CODE_LEN) return;
    params.delete('room');
    history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : ''));
    app.joinCode = room;
    go('join');
    joinRoom();
  })();

  // OMEN 해킹 소리 (src/hackaudio.js): OMEN 이 나오는 대전이면 지금 곡을 미리 풀어 두고, 'glitch' 상태인 동안 배경음악 대신 튼다
  const hackAudio = createHackAudio({
    fetchBuffer: (src) => fetch(assetUrl(src)).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(src)))),
  });
  let hackOn = false;
  function updateHackAudio(state, want) {
    const omen = state && state.fighters.find((f) => CHARACTERS[f.charId].ult.type === 'cleanse');
    if (omen && want) hackAudio.prepare(BGM.tracks[want].src);
    const g = omen && omen.st === 'glitch' ? omen : null;
    if (g && !hackOn && want) {
      hackOn = true;
      const dur = Math.max(0.3, (CHARACTERS[g.charId].ult.glitchFrames - g.sf) / TUNING.fps);
      hackAudio.start(dur, audio.currentTime || 0, BGM.tracks[want].src);
      bgm.setHold(true);
    } else if (!g && hackOn) {
      hackOn = false;
      hackAudio.stop();
      bgm.setHold(false);
    }
  }

  // 전환 중에는 조용히, 끝나면 그 화면의 곡을 처음부터. 처형 영상이 나올 때만 끈다
  function updateMusic(dt) {
    const state = app.scene === 'game' && app.game.state;
    const want = transition.active ? null : sceneTrack(app.scene, state ? state.round : 1, app.versus ? app.versus.seed : 0);
    updateHackAudio(state, want);
    const X = state && state.execution;
    const duck = X ? executionDuck(X.t, CHARACTERS[state.fighters[X.who].charId].ult.execute) : 1;
    bgm.update(Math.min(dt, 100), want, duck);
  }

  // ---------- 루프 ----------
  let last = performance.now();
  let fps = 0, fpsCount = 0, fpsTime = last;

  function frame(now) {
    const dt = now - last;
    last = now;
    app.t += Math.min(dt, 100) / STEP_MS;
    if (app.toast && (app.toastT -= dt / STEP_MS) <= 0) app.toast = null;
    fpsCount++;
    if (now - fpsTime >= 1000) { fps = fpsCount; fpsCount = 0; fpsTime = now; }

    ui.begin();
    transition.update(dt);
    if (app.scene === 'game') runSim(dt);
    else if (app.scene === 'howto') runHowto(dt);
    else if (app.scene === 'versus' && !transition.active) { // VS 연출은 밝아진 뒤에 시작
      const from = app.versus.t;
      app.versus.t += Math.min(dt, 100) / STEP_MS;
      cues.versus(from, app.versus.t);
      if (app.versus.t >= 150) startGame();
    }
    if (transition.phase === 'out') ui.frozen(frozen);
    else if (transition.phase !== 'hold') {
      if (app.scene === 'game') drawGame(fps);
      else ui[app.scene](app, actions[app.scene] || {});
    }
    if (transition.active) ui.pixelCover(transition, app.t);
    if (app.modal) ui.modal(app.modal);
    ui.soundButton(soundSwitch.muted, toggleSound);
    updateMusic(dt);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  window.__game = { app, dbg, audio, transition, hackAudio, get state() { return app.game && app.game.state; } }; // 콘솔 디버깅용
})();
