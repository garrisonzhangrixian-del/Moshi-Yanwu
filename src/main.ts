import './style.css';
import { Sim } from './game/sim';
import { AIController } from './game/ai';
import { InputManager } from './game/input';
import { emptyControl, type Fighter, type FighterControl, type SimEvent } from './game/types';
import {
  WEAPON_DEFS,
  attackModeCount,
  attackModeDef,
  attackPhase,
  getShieldModeLabel,
  type WeaponId,
} from './game/weapons';
import { GameRenderer } from './render/renderer';
import { GameUI, type StartConfig } from './ui';
import { GameAudio } from './audio';
import { TouchControls } from './touch';
import { SettingsPanel } from './settingsPanel';
import { FullscreenController, loadSettings } from './settings';
import { installMobileGuards } from './mobileGuards';
import { OnlineSession, type OnlineLoadout } from './net/online';
import { applyNetSnapshot, createNetSnapshot, type NetSnapshot } from './net/snapshot';

const FIXED_DT = 1 / 60;
const MAX_FRAME_DT = 0.05;

const THROW_HINTS: Partial<Record<WeaponId, string>> = {
  katana: '旋刃投掷',
  spear: '掷枪',
  dagger: '投掷',
  knives: '飞刀',
};

function quickHintFor(f: Fighter): string {
  const unarmed = f.weapon === 'none' || (f.weapon === 'knives' && f.ammo <= 0);
  if (unarmed) {
    return f.weapon === 'none'
      ? '空手 · 左键 推击（大击退） · E 拾取兵器'
      : '飞刀用尽 · 左键 推击（大击退） · E 拾取飞刀';
  }
  const def = WEAPON_DEFS[f.weapon];
  const mode = attackModeDef(def, f.attackModeIndex);
  const switchable = attackModeCount(def) > 1;
  let hint = `左键 ${mode.label}${switchable ? '（F 变招）' : ''}`;
  hint += ' · Shift 格挡（按住）';
  if (f.weapon === 'shield') {
    hint += ` · Q ${getShieldModeLabel(f.shieldMode)} · 右键 掷盾`;
  } else if (f.weapon === 'rope') {
    hint += ' · 右键 单端长甩';
  } else if (def.throwDef && THROW_HINTS[f.weapon]) {
    hint += ` · 右键 ${THROW_HINTS[f.weapon]}`;
  }
  if (f.weapon === 'knives') hint += ' · R 拔刀 · E 拾取';
  return hint;
}

function main(): void {
  const canvas = document.getElementById('stage') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui') as HTMLElement | null;
  if (!canvas || !uiRoot) throw new Error('Missing #stage or #ui');

  const sim = new Sim();
  const renderer = new GameRenderer(canvas);
  const input = new InputManager(canvas, (clientX, clientY) => renderer.screenToGround(clientX, clientY));
  loadSettings();
  installMobileGuards();
  const touch = new TouchControls(document.getElementById('app') ?? document.body);
  const fsController = new FullscreenController();
  new SettingsPanel(document.getElementById('app') ?? document.body, touch, fsController);
  // 浏览器要求全屏由用户手势触发：每次点击 / 触摸都重试一次（「一直全屏」「对战时全屏」）。
  window.addEventListener('pointerdown', () => fsController.onGesture(), true);
  window.addEventListener('moshi-settings-open', () => {
    if (appMode === 'playing' && netMode === 'local' && !paused && sim.state.phase !== 'matchEnd') pauseGame();
  });
  input.attachTouch(touch);
  const ai = new AIController();
  const audio = new GameAudio();
  let ui: GameUI;

  let appMode: 'menu' | 'playing' | 'result' = 'menu';
  let netMode: 'local' | 'host' | 'guest' = 'local';
  let online: OnlineSession | null = null;
  let paused = false;
  let hitstop = 0;
  let accumulator = 0;
  let inputEnabled = false;
  let lastConfig: StartConfig | null = null;
  let lastTs = performance.now();
  let lastHint = '';
  let lastGuestControl: FighterControl | null = null;
  let debugLoopFrozen = false;

  const zeroControls = (): [FighterControl, FighterControl] => [emptyControl(), emptyControl()];

  function setAppMode(mode: 'menu' | 'playing' | 'result'): void {
    appMode = mode;
  }

  function resetRuntimeFlags(): void {
    paused = false;
    hitstop = 0;
    accumulator = 0;
    input.reset();
    input.setEnabled(false);
    inputEnabled = false;
    renderer.aimPreviewEnabled = false;
    lastGuestControl = null;
  }

  function getOnline(): OnlineSession {
    if (!online) {
      online = new OnlineSession({
        onLobby: (state) => {
          if (appMode === 'menu') ui.updateOnlinePanel(state);
        },
        onHostStart: (hostLoadout, guestLoadout) => startOnlineMatch('host', hostLoadout, guestLoadout),
        onGuestStart: (hostLoadout, guestLoadout) => startOnlineMatch('guest', hostLoadout, guestLoadout),
        onSnapshot: (snapshot) => handleGuestSnapshot(snapshot),
        onDisconnected: (message) => handleOnlineDisconnect(message),
        onError: (message) => handleOnlineError(message),
      });
    }
    return online;
  }

  function startMatch(config: StartConfig): void {
    online?.leave();
    netMode = 'local';
    renderer.localFighterIndex = 0;
    lastConfig = { ...config };
    resetRuntimeFlags();
    sim.startMatch({
      playerWeapon: config.playerWeapon,
      knifeCount: config.knifeCount,
      opponentWeapon: config.opponentWeapon,
      difficulty: config.difficulty,
    });
    sim.fighters[1].isAI = true;
    ai.reset(config.difficulty);
    // Drain the match-start events; VFX start with the first live frame, but the
    // round intro gets an immediate drum cue.
    sim.drainEvents();
    audio.unlock();
    audio.play('roundIntro');
    ui.enterGame();
    setAppMode('playing');
    ui.setHint('');
    lastHint = '';
    syncHint();
  }

  function startOnlineMatch(role: 'host' | 'guest', hostLoadout: OnlineLoadout, guestLoadout: OnlineLoadout): void {
    lastConfig = null;
    netMode = role;
    renderer.localFighterIndex = role === 'guest' ? 1 : 0;
    resetRuntimeFlags();
    sim.startMatch({
      playerWeapon: hostLoadout.weapon,
      knifeCount: hostLoadout.knifeCount,
      opponentWeapon: guestLoadout.weapon,
      difficulty: 'normal',
      opponentKnifeCount: guestLoadout.knifeCount,
    });
    sim.fighters[1].isAI = false;
    ai.reset('normal');
    sim.drainEvents();
    audio.unlock();
    if (role === 'host') audio.play('roundIntro');
    ui.enterGame();
    setAppMode('playing');
    ui.setHint('');
    lastHint = '';
    syncHint();
    if (role === 'host') {
      const intro: SimEvent = { type: 'roundIntro' };
      online?.sendSnapshot(createNetSnapshot(sim, [intro]));
    }
  }

  function pauseGame(): void {
    if (appMode !== 'playing' || paused) return;
    if (netMode !== 'local') {
      ui.toast('联机对战中不可暂停');
      return;
    }
    paused = true;
    accumulator = 0;
    ui.setPaused(true);
    renderer.aimPreviewEnabled = false;
    input.setEnabled(false);
    inputEnabled = false;
  }

  function resumeGame(): void {
    if (appMode !== 'playing' || !paused) return;
    paused = false;
    ui.setPaused(false);
    lastTs = performance.now();
  }

  function goToMenu(): void {
    online?.leave();
    netMode = 'local';
    renderer.localFighterIndex = 0;
    resetRuntimeFlags();
    sim.returnToMenu();
    sim.drainEvents();
    ai.reset(lastConfig?.difficulty ?? 'normal');
    ui.enterMenu();
    setAppMode('menu');
  }

  function handleOnlineDisconnect(message: string): void {
    online?.leave();
    netMode = 'local';
    renderer.localFighterIndex = 0;
    lastConfig = null;
    resetRuntimeFlags();
    sim.returnToMenu();
    sim.drainEvents();
    ai.reset('normal');
    ui.enterMenu();
    setAppMode('menu');
    ui.openOnlineOverlay(message);
  }

  function handleOnlineError(message: string): void {
    if (appMode === 'menu') {
      if (ui.isOnlineOverlayOpen()) ui.updateOnlinePanel({ status: 'error', message });
      else ui.openOnlineOverlay(message);
    } else {
      ui.toast(message);
    }
  }

  function handleGuestSnapshot(snapshot: NetSnapshot): void {
    if (netMode !== 'guest' || appMode !== 'playing') return;
    try {
      applyNetSnapshot(sim, snapshot);
    } catch {
      handleOnlineDisconnect('联机同步失败，连接已断开。');
      return;
    }
    for (const event of snapshot.events) {
      renderer.onEvent(event);
      audio.playSimEvent(event);
    }
    if (sim.state.phase === 'matchEnd') finishMatch();
  }

  function finishMatch(): void {
    if (appMode === 'result') return;
    appMode = 'result';
    paused = false;
    input.setEnabled(false);
    inputEnabled = false;
    input.reset();
    renderer.aimPreviewEnabled = false;
    ui.enterResult(sim, {
      online: netMode !== 'local',
      localIndex: netMode === 'guest' ? 1 : 0,
    });
  }

  function handleEvents(events: ReturnType<Sim['drainEvents']>, withAudio = true): void {
    for (const e of events) {
      renderer.onEvent(e);
      if (withAudio) audio.playSimEvent(e);
      if (e.type === 'hit' && typeof e.hitstop === 'number') {
        hitstop = Math.max(hitstop, e.hitstop);
      }
      if (e.type === 'roundStart' && lastConfig) {
        ai.reset(lastConfig.difficulty);
      }
    }
  }

  function sendHostStepSnapshot(events: SimEvent[]): void {
    if (netMode === 'host') online?.sendSnapshot(createNetSnapshot(sim, events));
  }

  function defaultGuestControl(): FighterControl {
    const control = emptyControl();
    control.aimX = sim.fighters[0].x;
    control.aimZ = sim.fighters[0].z;
    return control;
  }

  function sampleGuestInput(): FighterControl {
    const local = sim.fighters[1];
    const control = input.getControl(local.x + local.facingX * 4, local.z + local.facingZ * 4, local.x, local.z);
    lastGuestControl = control;
    online?.sendInput(control);
    return control;
  }

  function syncInputEnabled(): void {
    const shouldEnable =
      appMode === 'playing' &&
      !paused &&
      sim.state.phase === 'active' &&
      !ui.isOnlineQuitOpen();
    if (shouldEnable !== inputEnabled) {
      inputEnabled = shouldEnable;
      if (shouldEnable) input.setEnabled(true);
      else input.setEnabled(false);
    }
  }

  function syncHint(): void {
    const humanIndex: 0 | 1 = netMode === 'guest' ? 1 : 0;
    const p = sim.fighters[humanIndex];
    let hint = touch.supported ? '' : quickHintFor(p);
    if (p.attack && p.attack.def.kind === 'lash' && attackPhase(p.attack.def, p.attack.elapsed) === 'recovery') {
      hint += ' · 收绳中';
    }
    else if (!touch.supported) hint += ' · 空格 闪避';
    if (!touch.supported) {
      if (p.stuckKnives > 0) hint += ` · R 拔刀（${p.stuckKnives}）`;
      hint += netMode === 'local' ? '　·　Esc 暂歇' : '　·　Esc 离开';
    }
    if (hint !== lastHint) {
      lastHint = hint;
      ui.setHint(hint);
    }
  }

  const callbacks = {
    onStart: (config: StartConfig) => {
      audio.unlock();
      startMatch(config);
    },
    onResume: () => {
      audio.unlock();
      resumeGame();
    },
    onPauseRestart: () => {
      if (!lastConfig) return;
      audio.unlock();
      ui.setPaused(false);
      paused = false;
      startMatch(lastConfig);
    },
    onPauseMenu: () => goToMenu(),
    onRematch: () => {
      if (netMode !== 'local' || !lastConfig) return;
      audio.unlock();
      startMatch(lastConfig);
    },
    onResultMenu: () => goToMenu(),
    onToggleAudio: () => {
      const enabled = audio.toggle();
      audio.unlock();
      return enabled;
    },
    onOnlineHost: (weapon: WeaponId, knifeCount: number) => {
      audio.unlock();
      getOnline().createHost({ weapon, knifeCount });
    },
    onOnlineJoin: (code: string, weapon: WeaponId, knifeCount: number) => {
      audio.unlock();
      getOnline().joinRoom(code, { weapon, knifeCount });
    },
    onOnlineStart: () => {
      online?.startMatch();
    },
    onOnlineLeave: () => {
      ui.toggleOnlineQuit(false);
      if (appMode === 'playing') {
        // Leaving from the in-match Esc dialog abandons the duel and notifies the peer.
        goToMenu();
        return;
      }
      online?.leave();
      netMode = 'local';
      renderer.localFighterIndex = 0;
      lastGuestControl = null;
      ui.closeOnlineOverlay();
    },
  };

  ui = new GameUI(uiRoot, callbacks);
  ui.setAudioEnabled(audio.enabled);
  setAppMode('menu');
  input.setEnabled(false);

  if (import.meta.env.DEV) {
    (window as unknown as { __MOSHI__: unknown }).__MOSHI__ = {
      sim,
      renderer,
      ai,
      audio,
      input,
      get ui() {
        return ui;
      },
      get netMode() {
        return netMode;
      },
      get appMode() {
        return appMode;
      },
      get online() {
        return online;
      },
      /** Dev-only: stop the live loop from stepping so tests can drive it manually. */
      freeze(value = true) {
        debugLoopFrozen = value;
      },
      /** Dev-only: step the simulation / sample guest input synchronously. */
      advance(steps: number, useHumanInput = false) {
        if (netMode === 'guest') {
          for (let i = 0; i < steps; i++) {
            if (sim.state.phase !== 'active') break;
            syncInputEnabled();
            if (useHumanInput) sampleGuestInput();
            else online?.sendInput(emptyControl());
          }
          syncInputEnabled();
          if (appMode === 'playing') {
            ui.update(sim);
            syncHint();
          }
          return;
        }

        for (let i = 0; i < steps; i++) {
          const phase = sim.state.phase;
          if (phase === 'intro' || phase === 'roundEnd') {
            sim.update(FIXED_DT, zeroControls());
            const events = sim.drainEvents();
            handleEvents(events, false);
            sendHostStepSnapshot(events);
            if (sim.state.phase === 'matchEnd') {
              finishMatch();
              break;
            }
          } else if (phase === 'active') {
            syncInputEnabled();
            const p = sim.fighters[0];
            const human = useHumanInput
              ? input.getControl(p.x + p.facingX * 4, p.z + p.facingZ * 4, p.x, p.z)
              : emptyControl();
            const opponent =
              netMode === 'host'
                ? online?.takeInput() ?? defaultGuestControl()
                : ai.update(FIXED_DT, sim);
            sim.update(FIXED_DT, [human, opponent]);
            const events = sim.drainEvents();
            handleEvents(events, false);
            sendHostStepSnapshot(events);
            if (sim.state.phase === 'matchEnd') {
              finishMatch();
              break;
            }
          } else {
            break;
          }
        }
        syncInputEnabled();
        if (appMode === 'playing') {
          ui.update(sim);
          syncHint();
        }
      },
    };
  }

  window.addEventListener('moshi-touch-pause', () => {
    if (appMode !== 'playing') return;
    if (netMode !== 'local') ui.toggleOnlineQuit();
    else if (paused) resumeGame();
    else if (sim.state.phase !== 'matchEnd') pauseGame();
  });

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    const target = e.target as HTMLElement | null;
    const typing =
      target?.tagName === 'INPUT' ||
      target?.tagName === 'TEXTAREA' ||
      target?.tagName === 'SELECT' ||
      target?.isContentEditable === true;
    if (typing) return;
    if (e.code === 'Escape') {
      if (appMode === 'playing') {
        e.preventDefault();
        if (netMode !== 'local') ui.toggleOnlineQuit();
        else if (paused) resumeGame();
        else if (sim.state.phase !== 'matchEnd') pauseGame();
      }
      return;
    }
    if (e.code === 'KeyM') {
      const enabled = audio.toggle();
      audio.unlock();
      ui.setAudioEnabled(enabled);
      if (appMode === 'playing') ui.toast(enabled ? '音效已开启' : '音效已关闭');
    }
  });

  // Buttons are user gestures: unlock WebAudio and give menu/overlay clicks a
  // quiet confirmation tick. Gameplay sounds come from simulation events.
  window.addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('button')) return;
      audio.unlock();
      audio.play('uiClick');
    },
    { capture: true },
  );

  window.addEventListener('blur', () => {
    if (appMode === 'playing' && !paused && netMode === 'local') pauseGame();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && appMode === 'playing' && !paused && netMode === 'local') pauseGame();
  });

  function frame(now: number): void {
    requestAnimationFrame(frame);
    const rawDt = (now - lastTs) / 1000;
    lastTs = now;
    const dt = Math.min(MAX_FRAME_DT, Math.max(0, rawDt));

    if (appMode === 'playing' && !paused && !debugLoopFrozen) {
      accumulator += dt;
      syncInputEnabled();

      if (netMode === 'guest') {
        let steps = 0;
        while (accumulator >= FIXED_DT && steps < 5) {
          steps += 1;
          accumulator -= FIXED_DT;
          if (sim.state.phase === 'active') sampleGuestInput();
        }
        if (accumulator > 0.2) accumulator = 0;
      } else {
        let steps = 0;
        while (accumulator >= FIXED_DT && steps < 5) {
          steps += 1;
          const phase = sim.state.phase;
          if (phase === 'intro' || phase === 'roundEnd') {
            sim.update(FIXED_DT, zeroControls());
            accumulator -= FIXED_DT;
            hitstop = 0;
            const events = sim.drainEvents();
            handleEvents(events);
            sendHostStepSnapshot(events);
            if (sim.state.phase === 'matchEnd') {
              finishMatch();
              accumulator = 0;
              break;
            }
          } else if (phase === 'active') {
            if (hitstop > 0) {
              hitstop = Math.max(0, hitstop - FIXED_DT);
              accumulator -= FIXED_DT;
              continue;
            }
            syncInputEnabled();
            const p = sim.fighters[0];
            const humanControl = input.getControl(p.x + p.facingX * 4, p.z + p.facingZ * 4, p.x, p.z);
            const opponentControl =
              netMode === 'host'
                ? online?.takeInput() ?? defaultGuestControl()
                : ai.update(FIXED_DT, sim);
            sim.update(FIXED_DT, [humanControl, opponentControl]);
            accumulator -= FIXED_DT;
            const events = sim.drainEvents();
            handleEvents(events);
            sendHostStepSnapshot(events);
            if (sim.state.phase === 'matchEnd') {
              finishMatch();
              accumulator = 0;
              break;
            }
          } else {
            accumulator = 0;
            break;
          }
        }
        if (accumulator > 0.2) accumulator = 0;
        if (appMode === 'playing' && sim.state.phase === 'matchEnd') finishMatch();
      }
    }

    syncInputEnabled();
    if (appMode === 'playing') {
      ui.update(sim);
      syncHint();
    }
    if (netMode === 'guest' && lastGuestControl && sim.state.phase === 'active') {
      const local = sim.fighters[1];
      local.aimX = lastGuestControl.aimX;
      local.aimZ = lastGuestControl.aimZ;
      local.throwHeld = lastGuestControl.throwHeld;
      local.aimHeld = lastGuestControl.throwHeld;
    }
    fsController.setPlaying(appMode === 'playing');
    {
      const humanIdx = netMode === 'guest' ? 1 : 0;
      const hf = sim.fighters[humanIdx];
      touch.setVisible(touch.isEditing || (appMode === 'playing' && !paused && !ui.isOnlineQuitOpen() && sim.state.phase !== 'matchEnd'));
      touch.setContext({
        weapon: hf.weapon,
        ammo: hf.ammo,
        attackModeIndex: hf.attackModeIndex,
        shieldMode: hf.shieldMode,
        stuckKnives: hf.stuckKnives,
        canPickup: sim.pickups.some((pk) => Math.hypot(pk.x - hf.x, pk.z - hf.z) < 1.45),
      });
    }
    renderer.aimPreviewEnabled = appMode === 'playing' && !paused && sim.state.phase === 'active';
    renderer.update(sim, paused ? 0 : dt);
  }

  syncInputEnabled();
  requestAnimationFrame((now) => {
    lastTs = now;
    requestAnimationFrame(frame);
  });
}

main();
