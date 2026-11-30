'use strict';
// 효과음 파일 목록과 재생기, 소리 켜기/끄기. 어떤 순간에 어떤 소리를 낼지는 src/cues.js(대전·VS)와 src/main.js(메뉴).
// click: 대전에 들어가기 전 메뉴에서 결정 버튼을 눌렀을 때 (맥 기본음 Tink 를 wav 로 바꾼 것. 팩에는 결정음이 없다)
// 배포본(dist/)은 빌드가 효과음을 mp3 로 줄이고 window.SFX_EXT = '.mp3' 를 넣는다 (tools/build.js). 원본·개발은 wav
const SFX_EXT = (typeof window !== 'undefined' && window.SFX_EXT) || '.wav';
// 파일 주소에 이번 배포의 버전(?v=)을 붙인다: 배포가 바뀔 때만 새로 받고, 그 전에는 브라우저에 받아 둔 것을 쓴다
function assetUrl(src) {
  const v = typeof window !== 'undefined' && window.ASSET_VERSION;
  return v ? src + '?v=' + v : src;
}
const SFX = {
  click: { src: 'assets/sfx/click' + SFX_EXT, volume: 0.5 },
};

// audio: HTMLAudioElement 하나. 연달아 누르면 처음부터 다시 낸다
function createClickSound(audio) {
  audio.preload = 'auto';
  audio.src = assetUrl(SFX.click.src);
  audio.volume = SFX.click.volume;
  return {
    play() {
      audio.currentTime = 0;
      const p = audio.play();
      if (p && p.catch) p.catch(() => {});
    },
  };
}

// ---------- 효과음 재생기 (Web Audio) ----------
// 효과음 파일 목록: 이름 → assets/sfx 아래 경로 (원본 팩: 전체_효과음/events.json, 저작자 표시: assets/sfx/CREDITS.txt)
// 목소리로 만든 소리(라운드 콜·승패 외침·궁 외침·비명)는 게임에서 뺐다 (2026-11-30)
const SFX_GROUPS = {
  '01_menu': 'cursor back unready opponent_cursor opponent_lock opponent_join code_type code_erase code_paste copied error notice pixel_fade vs_slide vs_stamp stage_name',
  '02_round': 'timer_tick_10 timer_tick_3 round_win rematch',
  '03_attack': 'jab_1 jab_2 jab_3 low_jab kick air_kick grab_reach grab_miss grab_lock throw_land clash',
  '04_damage': 'hit_1 hit_2 hit_3 heavy crush guard armor down rise combo_1 combo_2 combo_3 combo_4 combo_5',
  '05_move': 'jump land dash_f dash_b walk_l walk_r crouch_walk crouch guard_up dash_reset',
  '06_special': 'meter_full cutin jin_transform jin_aura jin_release soo_slam soo_wave soo_wave_hit yo_bolt yo_bolt_hit yo_heal gyu_roll gyu_escape gyu_shot gyu_bullet_hit gyu_bullet_guard gyu_execution gyu_flare gyu_white gyu_red gyu_fade kwon_hit kwon_step',
};
const SFX_FILES = {};
for (const [dir, names] of Object.entries(SFX_GROUPS)) for (const n of names.split(' ')) SFX_FILES[n] = dir + '/' + n + SFX_EXT;

const SFX_VOLUME = 0.55; // 효과음 전체 음량 (0~1). 팩이 커서 배경음악(BGM.volume 0.3)에 묻히지 않을 만큼만

// createContext(): AudioContext (없으면 null), load(src): ArrayBuffer Promise,
// element(src): 파일을 못 받는 곳(file://)에서 대신 쓸 HTMLAudioElement
function createSoundBank({ createContext, load, element }) {
  const context = createContext();
  const buffers = {}, direct = {}, loops = {}, pending = new Set();
  let muted = false, hidden = false, master = null;
  if (context) {
    master = context.createGain();
    master.gain.value = SFX_VOLUME;
    master.connect(context.destination);
  }
  const ready = () => context && !hidden && context.state === 'running';

  function source(name, loop) {
    const n = context.createBufferSource();
    n.buffer = buffers[name]; n.loop = loop;
    n.connect(master);
    return n;
  }

  return {
    preload() {
      if (!context) return;
      for (const [name, file] of Object.entries(SFX_FILES)) {
        const src = 'assets/sfx/' + file;
        load(src).then((data) => context.decodeAudioData(data)).then((b) => { buffers[name] = b; }, () => { direct[name] = src; });
      }
    },
    // 사용자가 키를 누르거나 클릭할 때마다 (그 전에는 브라우저가 소리를 막는다)
    unlock() { if (context && !hidden && context.state !== 'running') { const p = context.resume(); if (p && p.catch) p.catch(() => {}); } },
    setHidden(h) {
      hidden = h;
      if (!context) return;
      const p = h ? context.suspend() : context.resume();
      if (p && p.catch) p.catch(() => {});
    },
    setMuted(m) { muted = m; if (master) master.gain.value = m ? 0 : SFX_VOLUME; },
    // delay(ms): 조금 뒤에 낼 소리. 아직 못 받은 파일이나 소리가 막혀 있을 때는 그냥 건너뛴다 (나중에 몰아서 내지 않게)
    play(name, delay = 0) {
      if (!ready()) return;
      if (buffers[name]) {
        const n = source(name, false), at = context.currentTime + delay / 1000;
        const item = { n, at };
        pending.add(item);
        n.onended = () => pending.delete(item);
        n.start(at);
      } else if (direct[name] && element && !muted && !delay) {
        const a = element(direct[name]);
        a.volume = SFX_VOLUME;
        const p = a.play();
        if (p && p.catch) p.catch(() => {});
      }
    },
    // 아직 시작하지 않은 예약 소리를 취소 (대전에서 나가거나 다시 시작할 때)
    cancel() {
      for (const item of pending) if (item.at > (context ? context.currentTime : 0)) { item.n.stop(); pending.delete(item); }
    },
    // 반복음 켜기/끄기. 매 프레임 불러도 하나만 재생
    loop(name, on) {
      if (on && !loops[name]) {
        if (!ready() || !buffers[name]) return;
        loops[name] = source(name, true);
        loops[name].start(context.currentTime);
      } else if (!on && loops[name]) {
        loops[name].stop();
        delete loops[name];
      }
    },
  };
}

// 모든 소리 켜기/끄기 (화면 우하단 버튼). apply(muted): 실제로 소리를 막는 함수 — 만들 때 한 번, 누를 때마다 부른다
// getStore(): localStorage. 못 쓰는 브라우저(사생활 보호 모드 등)에서는 저장 없이 동작
const MUTE_KEY = 'cmbt.muted';
function createMuteSwitch(getStore, apply) {
  let muted = false;
  try { muted = getStore().getItem(MUTE_KEY) === '1'; } catch (e) { /* 저장 못 함 */ }
  apply(muted);
  return {
    get muted() { return muted; },
    toggle() {
      muted = !muted;
      try { getStore().setItem(MUTE_KEY, muted ? '1' : '0'); } catch (e) { /* 저장 못 함 */ }
      apply(muted);
    },
  };
}
