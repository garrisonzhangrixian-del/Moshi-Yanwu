import { WEAPON_DEFS, attackModeCount, attackModeDef, type WeaponId } from './game/weapons';

/** 每帧由 main.ts 推送的、触屏界面需要知道的战斗状态。 */
export interface TouchContext {
  weapon: WeaponId;
  ammo: number;
  attackModeIndex: number;
  stuckKnives: number;
  canPickup: boolean;
  shieldModeLabel: string;
}

export interface TouchState {
  moveX: number;
  moveZ: number;
  attackHeld: boolean;
  throwHeld: boolean;
  throwReleased: boolean;
  guardHeld: boolean;
  dodgePressed: boolean;
  pullPressed: boolean;
  interactPressed: boolean;
  specialPressed: boolean;
  selectAttackMode: number;
}

type ChipKind = 'melee0' | 'melee1' | 'throw' | 'shield';
interface Chip {
  kind: ChipKind;
  label: string;
  sub?: string;
}

const STICK_RADIUS = 56;

/**
 * 触屏操作层：浮动摇杆 + 攻击 / 格挡 / 闪避 + 攻击方式键 + 拔刀 / 拾取。
 *
 * 攻击方式键：按住出现该武器可用的方式（例如长枪：直刺、横扫、掷枪），
 * 手指不抬起、移动到某个选项上松手即切换。选「投掷」后，攻击键变为投掷键。
 */
export class TouchControls {
  readonly supported: boolean;
  private readonly root: HTMLElement;
  private readonly layer: HTMLElement;
  private readonly stickBase: HTMLElement;
  private readonly stickKnob: HTMLElement;
  private readonly menu: HTMLElement;
  private readonly btnAtk: HTMLButtonElement;
  private readonly btnGuard: HTMLButtonElement;
  private readonly btnDodge: HTMLButtonElement;
  private readonly btnMode: HTMLButtonElement;
  private readonly btnPull: HTMLButtonElement;
  private readonly btnPick: HTMLButtonElement;

  private stickId = -1;
  private stickOx = 0;
  private stickOz = 0;
  private moveX = 0;
  private moveZ = 0;
  private atk = false;
  private guard = false;
  private dodge = false;
  private pull = false;
  private pick = false;
  private special = false;
  private throwReleased = false;
  private select = -1;
  private throwMode = false;
  private visible = false;
  private menuOpen = false;
  private menuPointer = -1;
  private chips: Chip[] = [];
  private hotIndex = -1;
  private lastWeapon: WeaponId | null = null;
  private lastKey = '';

  constructor(parent: HTMLElement) {
    this.supported =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)').matches === true || navigator.maxTouchPoints > 0);
    this.root = document.createElement('div');
    this.root.className = 'touch-root';
    this.root.innerHTML = `
      <div class="touch-layer" hidden>
        <div class="t-stick-zone"></div>
        <div class="t-stick-base" hidden><div class="t-stick-knob"></div></div>
        <button class="t-btn t-atk" type="button">击</button>
        <button class="t-btn t-guard" type="button">挡</button>
        <button class="t-btn t-dodge" type="button">闪</button>
        <button class="t-btn t-mode" type="button"><span class="t-mode-label">式</span></button>
        <button class="t-btn t-pull" type="button" hidden>拔</button>
        <button class="t-btn t-pick" type="button" hidden>拾</button>
        <div class="t-menu" hidden></div>
        <button class="t-pause" type="button" aria-label="暂歇">Ⅱ</button>
      </div>
      <div class="t-rotate" aria-hidden="true"><div><span class="t-rotate-icon">⟳</span><p>请将手机横屏游玩</p></div></div>`;
    parent.appendChild(this.root);
    const q = <T extends HTMLElement>(sel: string) => this.root.querySelector(sel) as T;
    this.layer = q('.touch-layer');
    this.stickBase = q('.t-stick-base');
    this.stickKnob = q('.t-stick-knob');
    this.menu = q('.t-menu');
    this.btnAtk = q('.t-atk');
    this.btnGuard = q('.t-guard');
    this.btnDodge = q('.t-dodge');
    this.btnMode = q('.t-mode');
    this.btnPull = q('.t-pull');
    this.btnPick = q('.t-pick');
    this.bindStick(q('.t-stick-zone'));
    this.bindHold(this.btnAtk, (down) => {
      if (this.throwMode) {
        if (!down && this.atk) this.throwReleased = true;
      }
      this.atk = down;
    });
    this.bindHold(this.btnGuard, (down) => (this.guard = down));
    this.bindHold(this.btnDodge, (down) => {
      if (down) this.dodge = true;
    });
    this.bindHold(this.btnPull, (down) => {
      if (down) this.pull = true;
    });
    this.bindHold(this.btnPick, (down) => {
      if (down) this.pick = true;
    });
    this.bindMode();
    (this.root.querySelector('.t-pause') as HTMLElement).addEventListener('click', () => {
      window.dispatchEvent(new CustomEvent('moshi-touch-pause'));
    });
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  setVisible(visible: boolean): void {
    const show = visible && this.supported;
    if (show === this.visible) return;
    this.visible = show;
    this.layer.hidden = !show;
    if (!show) this.reset();
  }

  reset(): void {
    this.stickId = -1;
    this.moveX = this.moveZ = 0;
    this.atk = this.guard = this.dodge = this.pull = this.pick = this.special = false;
    this.throwReleased = false;
    this.select = -1;
    this.stickBase.hidden = true;
    this.closeMenu();
  }

  /** 读取并消耗一次性按键。 */
  consume(): TouchState {
    const s: TouchState = {
      moveX: this.moveX,
      moveZ: this.moveZ,
      attackHeld: this.atk && !this.throwMode,
      throwHeld: this.atk && this.throwMode,
      throwReleased: this.throwReleased,
      guardHeld: this.guard,
      dodgePressed: this.dodge,
      pullPressed: this.pull,
      interactPressed: this.pick,
      specialPressed: this.special,
      selectAttackMode: this.select,
    };
    this.dodge = this.pull = this.pick = this.special = false;
    this.throwReleased = false;
    this.select = -1;
    return s;
  }

  setContext(ctx: TouchContext): void {
    if (this.lastWeapon !== ctx.weapon) {
      this.lastWeapon = ctx.weapon;
      this.throwMode = false;
      this.closeMenu();
    }
    const def = WEAPON_DEFS[ctx.weapon];
    const unarmed = ctx.weapon === 'none' || (ctx.weapon === 'knives' && ctx.ammo <= 0);
    const canThrow = !unarmed && !!def.throwDef && ctx.weapon !== 'rope';
    if (!canThrow) this.throwMode = false;
    // 飞刀只有投掷才是主要玩法：第一次拿到飞刀时默认近战，可手动切到投掷。
    this.chips = [];
    if (!unarmed) {
      const m0 = attackModeDef(def, 0);
      this.chips.push({ kind: 'melee0', label: m0.label });
      if (attackModeCount(def) > 1) this.chips.push({ kind: 'melee1', label: attackModeDef(def, 1).label });
    }
    if (canThrow) this.chips.push({ kind: 'throw', label: ctx.weapon === 'knives' ? '飞刀' : '投掷' });
    if (ctx.weapon === 'shield') this.chips.push({ kind: 'shield', label: ctx.shieldModeLabel, sub: '切换' });

    const label = unarmed
      ? '推击'
      : this.throwMode
        ? ctx.weapon === 'knives'
          ? '飞刀'
          : '投掷'
        : attackModeDef(def, ctx.attackModeIndex).label;
    const key = `${label}|${this.chips.map((c) => c.kind + c.label).join(',')}|${ctx.stuckKnives}|${ctx.canPickup}`;
    if (key !== this.lastKey) {
      this.lastKey = key;
      (this.btnMode.querySelector('.t-mode-label') as HTMLElement).textContent = label;
      this.btnAtk.textContent = this.throwMode ? '掷' : '击';
      this.btnMode.disabled = this.chips.length === 0;
    }
    this.btnPull.hidden = ctx.stuckKnives <= 0;
    this.btnPick.hidden = !ctx.canPickup;
    if (this.btnAtk.textContent !== (this.throwMode ? '掷' : '击')) {
      this.btnAtk.textContent = this.throwMode ? '掷' : '击';
    }
  }

  // ---------------------------------------------------------------------------

  private bindHold(el: HTMLElement, fn: (down: boolean) => void): void {
    let id = -1;
    el.addEventListener('pointerdown', (e) => {
      if (id !== -1) return;
      id = e.pointerId;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // convenience only
      }
      el.classList.add('down');
      e.preventDefault();
      fn(true);
    });
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = -1;
      el.classList.remove('down');
      fn(false);
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  private bindStick(zone: HTMLElement): void {
    zone.addEventListener('pointerdown', (e) => {
      if (this.stickId !== -1) return;
      this.stickId = e.pointerId;
      this.stickOx = e.clientX;
      this.stickOz = e.clientY;
      try {
        zone.setPointerCapture(e.pointerId);
      } catch {
        // convenience only
      }
      this.stickBase.hidden = false;
      this.stickBase.style.left = `${e.clientX}px`;
      this.stickBase.style.top = `${e.clientY}px`;
      this.stickKnob.style.transform = 'translate(-50%, -50%)';
      e.preventDefault();
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickId) return;
      let dx = e.clientX - this.stickOx;
      let dz = e.clientY - this.stickOz;
      const len = Math.hypot(dx, dz);
      if (len > STICK_RADIUS) {
        // 手指拖远时底座跟着走，不会「甩出」摇杆。
        const k = (len - STICK_RADIUS) / len;
        this.stickOx += dx * k;
        this.stickOz += dz * k;
        this.stickBase.style.left = `${this.stickOx}px`;
        this.stickBase.style.top = `${this.stickOz}px`;
        dx = e.clientX - this.stickOx;
        dz = e.clientY - this.stickOz;
      }
      const l = Math.hypot(dx, dz);
      const mag = Math.min(1, l / STICK_RADIUS);
      const dead = mag < 0.12 ? 0 : mag;
      this.moveX = l > 0 ? (dx / l) * dead : 0;
      this.moveZ = l > 0 ? (dz / l) * dead : 0;
      this.stickKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dz}px))`;
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== this.stickId) return;
      this.stickId = -1;
      this.moveX = this.moveZ = 0;
      this.stickBase.hidden = true;
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
  }

  private bindMode(): void {
    const btn = this.btnMode;
    btn.addEventListener('pointerdown', (e) => {
      if (this.menuOpen || this.chips.length === 0) return;
      this.menuPointer = e.pointerId;
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        // convenience only
      }
      btn.classList.add('down');
      this.openMenu();
      e.preventDefault();
    });
    btn.addEventListener('pointermove', (e) => {
      if (!this.menuOpen || e.pointerId !== this.menuPointer) return;
      this.updateHot(e.clientX, e.clientY);
    });
    const finish = (e: PointerEvent, apply: boolean) => {
      if (!this.menuOpen || e.pointerId !== this.menuPointer) return;
      if (apply && this.hotIndex >= 0) this.applyChip(this.chips[this.hotIndex]);
      btn.classList.remove('down');
      this.closeMenu();
    };
    btn.addEventListener('pointerup', (e) => finish(e, true));
    btn.addEventListener('pointercancel', (e) => finish(e, false));
  }

  private openMenu(): void {
    this.menuOpen = true;
    this.hotIndex = -1;
    this.menu.innerHTML = this.chips
      .map(
        (c, i) =>
          `<div class="t-chip" data-i="${i}"><b>${c.label}</b>${c.sub ? `<i>${c.sub}</i>` : ''}</div>`,
      )
      .join('');
    this.menu.hidden = false;
  }

  private closeMenu(): void {
    this.menuOpen = false;
    this.menuPointer = -1;
    this.hotIndex = -1;
    this.menu.hidden = true;
    this.btnMode.classList.remove('down');
  }

  private updateHot(x: number, y: number): void {
    let hot = -1;
    const els = this.menu.querySelectorAll<HTMLElement>('.t-chip');
    els.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const inside = x >= r.left - 6 && x <= r.right + 6 && y >= r.top - 10 && y <= r.bottom + 10;
      el.classList.toggle('hot', inside);
      if (inside) hot = i;
    });
    this.hotIndex = hot;
  }

  private applyChip(chip: Chip): void {
    switch (chip.kind) {
      case 'melee0':
        this.throwMode = false;
        this.select = 0;
        break;
      case 'melee1':
        this.throwMode = false;
        this.select = 1;
        break;
      case 'throw':
        this.throwMode = true;
        break;
      case 'shield':
        this.special = true;
        break;
    }
    this.lastKey = '';
  }
}
