import { normalize2 } from './math';
import { emptyControl, type FighterControl } from './types';
import type { TouchControls } from '../touch';

export type AimResolver = (clientX: number, clientY: number) => { x: number; z: number } | null;

export class InputManager {
  private keys = new Set<string>();
  private mouseX = 0;
  private mouseY = 0;
  private hasPointer = false;
  private attackHeld = false;
  private throwHeld = false;
  private modePressed = false;
  private specialPressed = false;
  private dodgePressed = false;
  private interactPressed = false;
  private pullPressed = false;
  private throwReleased = false;
  private enabled = false;
  private touch: TouchControls | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly resolveAim: AimResolver,
  ) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    this.canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
  }

  /** 接入触屏层；触屏下朝向由攻击键拖动方向 / 摇杆方向决定，不锁定对手。 */
  attachTouch(touch: TouchControls): void {
    this.touch = touch;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.reset();
  }

  reset(): void {
    this.keys.clear();
    this.attackHeld = false;
    this.throwHeld = false;
    this.modePressed = false;
    this.specialPressed = false;
    this.dodgePressed = false;
    this.interactPressed = false;
    this.pullPressed = false;
    this.throwReleased = false;
  }

  private clearButtons(): void {
    this.attackHeld = false;
    this.throwHeld = false;
  }

  private onBlur = (): void => {
    this.reset();
  };

  private onContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  private onCanvasPointerDown = (e: PointerEvent): void => {
    if (!this.enabled || e.target !== this.canvas) return;
    if (e.pointerType === 'touch') return; // 触屏由 TouchControls 处理
    this.mouseX = e.clientX;
    this.mouseY = e.clientY;
    this.hasPointer = true;
    if (e.button === 0) {
      this.attackHeld = true;
      e.preventDefault();
    } else if (e.button === 2) {
      this.throwHeld = true;
      e.preventDefault();
    }
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture is only a convenience.
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    if (e.button === 0) this.attackHeld = false;
    if (e.button === 2) {
      if (this.throwHeld) this.throwReleased = true;
      this.throwHeld = false;
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    this.mouseX = e.clientX;
    this.mouseY = e.clientY;
    this.hasPointer = true;
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.enabled) return;
    if (e.repeat) {
      if (this.isGameKey(e.code)) e.preventDefault();
      return;
    }
    if (this.isGameKey(e.code)) e.preventDefault();
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      this.keys.add('Shift');
      return;
    }
    this.keys.add(e.code);
    if (e.code === 'Space') this.dodgePressed = true;
    else if (e.code === 'KeyF') this.modePressed = true;
    else if (e.code === 'KeyQ') this.specialPressed = true;
    else if (e.code === 'KeyE') this.interactPressed = true;
    else if (e.code === 'KeyR') this.pullPressed = true;
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      this.keys.delete('Shift');
    } else {
      this.keys.delete(e.code);
    }
  };

  private isGameKey(code: string): boolean {
    return (
      code === 'KeyW' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD' ||
      code === 'Space' ||
      code === 'KeyF' ||
      code === 'KeyQ' ||
      code === 'KeyE' ||
      code === 'KeyR' ||
      code === 'ShiftLeft' ||
      code === 'ShiftRight'
    );
  }

  getControl(fallbackAimX: number, fallbackAimZ: number, selfX = 0, selfZ = 0): FighterControl {
    const ctrl = emptyControl();
    const right = this.keys.has('KeyD') ? 1 : 0;
    const left = this.keys.has('KeyA') ? 1 : 0;
    const up = this.keys.has('KeyW') ? 1 : 0;
    const down = this.keys.has('KeyS') ? 1 : 0;
    const moveX = right - left;
    const moveZ = down - up;
    if (moveX !== 0 || moveZ !== 0) {
      const [nx, nz] = normalize2(moveX, moveZ);
      ctrl.moveX = nx;
      ctrl.moveZ = nz;
    }

    let aim = this.hasPointer ? this.resolveAim(this.mouseX, this.mouseY) : null;
    if (!aim) aim = { x: fallbackAimX, z: fallbackAimZ };
    ctrl.aimX = aim.x;
    ctrl.aimZ = aim.z;

    ctrl.attackHeld = this.attackHeld;
    ctrl.throwHeld = this.throwHeld;
    ctrl.throwReleased = this.throwReleased;
    ctrl.guardHeld = this.keys.has('Shift');
    ctrl.modePressed = this.modePressed;
    ctrl.specialPressed = this.specialPressed;
    ctrl.dodgePressed = this.dodgePressed;
    ctrl.interactPressed = this.interactPressed;
    ctrl.pullPressed = this.pullPressed;

    if (this.enabled && this.touch) {
      const t = this.touch.consume();
      if (t.moveX !== 0 || t.moveZ !== 0) {
        ctrl.moveX = t.moveX;
        ctrl.moveZ = t.moveZ;
      }
      ctrl.attackHeld = ctrl.attackHeld || t.attackHeld;
      ctrl.throwHeld = ctrl.throwHeld || t.throwHeld;
      ctrl.throwReleased = ctrl.throwReleased || t.throwReleased;
      ctrl.guardHeld = ctrl.guardHeld || t.guardHeld;
      ctrl.dodgePressed = ctrl.dodgePressed || t.dodgePressed;
      ctrl.pullPressed = ctrl.pullPressed || t.pullPressed;
      ctrl.interactPressed = ctrl.interactPressed || t.interactPressed;
      ctrl.selectAttackMode = t.selectAttackMode;
      ctrl.selectThrowMode = t.selectThrowMode;
      // 触屏朝向不锁定对手：攻击键拖动的方向 > 摇杆移动方向 > 保持当前朝向。
      if (!this.hasPointer) {
        if (t.aimActive) {
          ctrl.aimX = selfX + t.aimX * 6;
          ctrl.aimZ = selfZ + t.aimZ * 6;
        } else if (t.moveX !== 0 || t.moveZ !== 0) {
          ctrl.aimX = selfX + t.moveX * 6;
          ctrl.aimZ = selfZ + t.moveZ * 6;
        }
      }
    }

    this.modePressed = false;
    this.specialPressed = false;
    this.dodgePressed = false;
    this.interactPressed = false;
    this.pullPressed = false;
    this.throwReleased = false;

    return ctrl;
  }
}
