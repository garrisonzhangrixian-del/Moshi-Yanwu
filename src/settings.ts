/**
 * 玩家设置（localStorage）：全屏模式、触屏按键缩放与自定义布局。
 */

export type FullscreenMode = 'always' | 'match' | 'off';

export interface ButtonOffset {
  x: number;
  y: number;
}

export interface Settings {
  fullscreen: FullscreenMode;
  touchScale: number;
  layout: Record<string, ButtonOffset>;
}

const KEY = 'moshi.settings';

export const settings: Settings = {
  fullscreen: 'off',
  touchScale: 1,
  layout: {},
};

type Listener = () => void;
const listeners = new Set<Listener>();

export function loadSettings(): void {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return;
    const v = JSON.parse(raw) as Partial<Settings>;
    if (v.fullscreen === 'always' || v.fullscreen === 'match' || v.fullscreen === 'off') settings.fullscreen = v.fullscreen;
    if (typeof v.touchScale === 'number') settings.touchScale = Math.min(1.5, Math.max(0.6, v.touchScale));
    if (v.layout && typeof v.layout === 'object') settings.layout = v.layout as Record<string, ButtonOffset>;
  } catch {
    // 设置损坏就用默认值。
  }
}

export function saveSettings(): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // 无痕模式等场景下保存失败，忽略。
  }
  listeners.forEach((fn) => fn());
}

export function onSettingsChange(fn: Listener): void {
  listeners.add(fn);
}

// -----------------------------------------------------------------------------
// 全屏
// -----------------------------------------------------------------------------

type FsElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};
type FsDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

export function fullscreenSupported(): boolean {
  const el = document.documentElement as FsElement;
  return typeof el.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function';
}

export function isFullscreen(): boolean {
  const d = document as FsDocument;
  return !!(document.fullscreenElement || d.webkitFullscreenElement);
}

export function isStandalone(): boolean {
  return (
    window.matchMedia?.('(display-mode: fullscreen)').matches === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

export function enterFullscreen(): void {
  if (isFullscreen() || !fullscreenSupported()) return;
  const el = document.documentElement as FsElement;
  try {
    const r = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen?.();
    void Promise.resolve(r).catch(() => undefined);
  } catch {
    // 需要用户手势；失败就等下一次点击。
  }
}

export function exitFullscreen(): void {
  if (!isFullscreen()) return;
  const d = document as FsDocument;
  try {
    const r = document.exitFullscreen ? document.exitFullscreen() : d.webkitExitFullscreen?.();
    void Promise.resolve(r).catch(() => undefined);
  } catch {
    // ignore
  }
}

/**
 * 根据设置和当前是否在对战中决定进入 / 退出全屏。
 * 浏览器要求全屏必须由用户手势触发：因此除了在状态变化时调用，也会在每次点击 / 触摸时重试。
 */
export class FullscreenController {
  private playing = false;

  setPlaying(playing: boolean): void {
    if (playing === this.playing) return;
    this.playing = playing;
    this.sync(true);
  }

  /** 在用户手势里调用（点击、触摸）。 */
  onGesture(): void {
    this.sync(false);
  }

  apply(): void {
    this.sync(true);
  }

  private sync(allowExit: boolean): void {
    const mode = settings.fullscreen;
    if (mode === 'always') {
      enterFullscreen();
    } else if (mode === 'match') {
      if (this.playing) enterFullscreen();
      else if (allowExit) exitFullscreen();
    } else if (allowExit) {
      exitFullscreen();
    }
  }
}
