import {
  FullscreenController,
  fullscreenSupported,
  isStandalone,
  saveSettings,
  settings,
  type FullscreenMode,
} from './settings';
import type { TouchControls } from './touch';

const MODES: Array<{ id: FullscreenMode; label: string; hint: string }> = [
  { id: 'always', label: '一直全屏', hint: '打开游戏后点一下屏幕即进入全屏' },
  { id: 'match', label: '对战时全屏', hint: '开始对战进入全屏，回到菜单退出' },
  { id: 'off', label: '不全屏', hint: '' },
];

/** 右上角的「设置」按键与设置面板（电脑、手机通用）。 */
export class SettingsPanel {
  private readonly gear: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private readonly body: HTMLElement;

  constructor(
    parent: HTMLElement,
    private readonly touch: TouchControls,
    private readonly fs: FullscreenController,
  ) {
    this.gear = document.createElement('button');
    this.gear.className = 'gear-btn';
    this.gear.type = 'button';
    this.gear.setAttribute('aria-label', '设置');
    this.gear.textContent = '⚙';
    this.gear.addEventListener('click', () => this.open());
    parent.appendChild(this.gear);

    this.panel = document.createElement('div');
    this.panel.className = 'settings-panel';
    this.panel.hidden = true;
    this.panel.innerHTML = `
      <div class="settings-card">
        <header><b>设置</b><button type="button" class="settings-close" aria-label="关闭">✕</button></header>
        <div class="settings-body"></div>
      </div>`;
    parent.appendChild(this.panel);
    this.body = this.panel.querySelector('.settings-body') as HTMLElement;
    this.panel.querySelector('.settings-close')!.addEventListener('click', () => this.close());
    this.panel.addEventListener('pointerdown', (e) => {
      if (e.target === this.panel) this.close();
    });
    window.addEventListener('moshi-touch-editing', (e) => {
      const editing = (e as CustomEvent<boolean>).detail;
      this.gear.style.display = editing ? 'none' : '';
    });
  }

  open(): void {
    this.render();
    this.panel.hidden = false;
    window.dispatchEvent(new CustomEvent('moshi-settings-open'));
  }

  close(): void {
    this.panel.hidden = true;
  }

  private render(): void {
    const supported = fullscreenSupported();
    const modeBtns = MODES.map(
      (m) =>
        `<button type="button" class="seg${settings.fullscreen === m.id ? ' on' : ''}" data-mode="${m.id}">${m.label}</button>`,
    ).join('');
    const current = MODES.find((m) => m.id === settings.fullscreen);
    const note = !supported
      ? `<p class="settings-note">此浏览器不支持网页全屏（iPhone 的 Safari 就是这样）。请点分享按钮 →「添加到主屏幕」，从主屏幕图标打开即可全屏${isStandalone() ? '（你现在已经是这种方式）' : ''}。</p>`
      : current?.hint
        ? `<p class="settings-note">${current.hint}。按 Esc 或系统手势会退出全屏，再点一下屏幕可重新进入。</p>`
        : '';
    this.body.innerHTML = `
      <section>
        <h4>全屏模式</h4>
        <div class="seg-row">${modeBtns}</div>
        ${note}
      </section>
      <section>
        <h4>触屏按键</h4>
        <div class="seg-row">
          <button type="button" class="seg" data-act="edit">自定义布局</button>
          <button type="button" class="seg" data-act="reset">重置布局</button>
        </div>
        <p class="settings-note">进入后拖动按键到顺手的位置，可调整整体大小；手机横屏下效果最佳。</p>
      </section>`;
    this.body.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) =>
      b.addEventListener('click', () => {
        settings.fullscreen = b.dataset.mode as FullscreenMode;
        saveSettings();
        this.fs.apply();
        this.render();
      }),
    );
    this.body.querySelector('[data-act="edit"]')!.addEventListener('click', () => {
      this.close();
      this.touch.setEditing(true);
    });
    this.body.querySelector('[data-act="reset"]')!.addEventListener('click', () => {
      settings.layout = {};
      settings.touchScale = 1;
      saveSettings();
    });
  }
}
