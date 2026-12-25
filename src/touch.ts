import { WEAPON_DEFS, attackModeCount, attackModeDef, type WeaponId } from './game/weapons';
import { onSettingsChange, saveSettings, settings } from './settings';

/** 每帧由 main.ts 推送的、触屏界面需要知道的战斗状态。 */
export interface TouchContext {
  weapon: WeaponId;
  ammo: number;
  attackModeIndex: number;
  shieldMode: 'arc' | 'ricochet';
  stuckKnives: number;
  canPickup: boolean;
}

export interface TouchState {
  moveX: number;
  moveZ: number;
  /** 攻击键拖动方向（单位向量）；没拖动时 aimActive 为 false。 */
  aimX: number;
  aimZ: number;
  aimActive: boolean;
  attackHeld: boolean;
  throwHeld: boolean;
  throwReleased: boolean;
  guardHeld: boolean;
  dodgePressed: boolean;
  pullPressed: boolean;
  interactPressed: boolean;
  selectAttackMode: number;
  selectThrowMode: number;
}

type Category = 'melee' | 'ranged';
interface WheelOption {
  label: string;
  apply: () => void;
}

const STICK_RADIUS = 56;
const AIM_DEADZONE = 14;
const AIM_RADIUS = 64;
const HOLD_MS = 230;

const BUTTON_IDS = ['atk', 'near', 'far', 'guard', 'dodge', 'pull', 'pick'] as const;

/**
 * 触屏操作层。
 *  - 左半屏：浮动摇杆（移动，同时决定朝向）。
 *  - 「攻击」键：按住出招；**拖动方向 = 攻击方向**；若当前是「远」类攻击则是投掷（松手出手）。
 *  - 「近」「远」键：点按 = 切换攻击类别；长按弹出轮盘，手指滑到选项上松手 = 切换具体方式
 *    （某类只有一种方式时没有轮盘）。
 *  - 「挡」按住格挡，「闪」闪避，「拔」「拾」按需出现。
 *  - 布局可自定义：设置 → 自定义布局，拖动按键并调整大小。
 */
export class TouchControls {
  readonly supported: boolean;
  private readonly root: HTMLElement;
  private readonly layer: HTMLElement;
  private readonly stickBase: HTMLElement;
  private readonly stickKnob: HTMLElement;
  private readonly wheel: HTMLElement;
  private readonly aimDot: HTMLElement;
  private readonly editBar: HTMLElement;
  private readonly btn = {} as Record<(typeof BUTTON_IDS)[number], HTMLButtonElement>;

  private stickId = -1;
  private stickOx = 0;
  private stickOz = 0;
  private moveX = 0;
  private moveZ = 0;

  private atkId = -1;
  private atkOx = 0;
  private atkOz = 0;
  private aimX = 0;
  private aimZ = 0;
  private aimActive = false;
  private atk = false;
  private guard = false;
  private dodge = false;
  private pull = false;
  private pick = false;
  private throwReleased = false;
  private selectMelee = -1;
  private selectThrow = -1;

  private category: Category = 'melee';
  private visible = false;
  private editing = false;
  private lastWeapon: WeaponId | null = null;
  private ctx: TouchContext = { weapon: 'none', ammo: 0, attackModeIndex: 0, shieldMode: 'arc', stuckKnives: 0, canPickup: false };
  private lastKey = '';

  private wheelOpen = false;
  private wheelPointer = -1;
  private wheelOptions: WheelOption[] = [];
  private wheelCenters: Array<{ x: number; y: number }> = [];
  private wheelHot = -1;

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
        <button class="t-btn t-atk" data-id="atk" type="button"><span class="t-label">攻击</span><i class="t-aim-dot"></i></button>
        <button class="t-btn t-near is-on" data-id="near" type="button"><span class="t-label">近</span><small></small></button>
        <button class="t-btn t-far" data-id="far" type="button"><span class="t-label">远</span><small></small></button>
        <button class="t-btn t-guard" data-id="guard" type="button">挡</button>
        <button class="t-btn t-dodge" data-id="dodge" type="button">闪</button>
        <button class="t-btn t-pull" data-id="pull" type="button" hidden>拔</button>
        <button class="t-btn t-pick" data-id="pick" type="button" hidden>拾</button>
        <div class="t-wheel" hidden></div>
        <button class="t-pause" type="button" aria-label="暂歇">Ⅱ</button>
        <div class="t-editbar" hidden>
          <span>拖动按键调整位置</span>
          <label>大小 <input class="t-scale" type="range" min="60" max="150" step="5" /></label>
          <button type="button" class="t-reset">重置</button>
          <button type="button" class="t-done">完成</button>
        </div>
      </div>
      <div class="t-rotate" aria-hidden="true"><div><span class="t-rotate-icon">⟳</span><p>请将手机横屏游玩</p></div></div>`;
    parent.appendChild(this.root);
    const q = <T extends HTMLElement>(sel: string) => this.root.querySelector(sel) as T;
    this.layer = q('.touch-layer');
    this.stickBase = q('.t-stick-base');
    this.stickKnob = q('.t-stick-knob');
    this.wheel = q('.t-wheel');
    this.aimDot = q('.t-aim-dot');
    this.editBar = q('.t-editbar');
    for (const id of BUTTON_IDS) this.btn[id] = q(`[data-id="${id}"]`);

    this.bindStick(q('.t-stick-zone'));
    this.bindAttack(this.btn.atk);
    this.bindHold(this.btn.guard, (down) => (this.guard = down));
    this.bindHold(this.btn.dodge, (down) => {
      if (down) this.dodge = true;
    });
    this.bindHold(this.btn.pull, (down) => {
      if (down) this.pull = true;
    });
    this.bindHold(this.btn.pick, (down) => {
      if (down) this.pick = true;
    });
    this.bindCategory(this.btn.near, 'melee');
    this.bindCategory(this.btn.far, 'ranged');
    this.bindEditing();
    q('.t-pause').addEventListener('click', () => window.dispatchEvent(new CustomEvent('moshi-touch-pause')));
    q('.t-done').addEventListener('click', () => this.setEditing(false));
    q('.t-reset').addEventListener('click', () => {
      settings.layout = {};
      settings.touchScale = 1;
      saveSettings();
    });
    (q('.t-scale') as HTMLInputElement).addEventListener('input', (e) => {
      settings.touchScale = Number((e.target as HTMLInputElement).value) / 100;
      saveSettings();
    });
    onSettingsChange(() => this.applyLayout());
    this.applyLayout();
  }

  // ---------------------------------------------------------------------------
  // 对外接口
  // ---------------------------------------------------------------------------

  setVisible(visible: boolean): void {
    const show = (visible && this.supported) || this.editing;
    if (show === this.visible) return;
    this.visible = show;
    this.layer.hidden = !show;
    if (!show) this.reset();
  }

  /** 设置面板调用：进入 / 退出布局编辑。电脑上也可以预览触屏布局。 */
  setEditing(on: boolean): void {
    this.editing = on;
    this.layer.classList.toggle('editing', on);
    this.editBar.hidden = !on;
    (this.root.querySelector('.t-scale') as HTMLInputElement).value = String(Math.round(settings.touchScale * 100));
    if (on) {
      this.reset();
      this.layer.hidden = false;
      this.visible = true;
      for (const id of ['pull', 'pick'] as const) this.btn[id].hidden = false;
    }
    window.dispatchEvent(new CustomEvent('moshi-touch-editing', { detail: on }));
  }

  get isEditing(): boolean {
    return this.editing;
  }

  reset(): void {
    this.stickId = -1;
    this.atkId = -1;
    this.moveX = this.moveZ = 0;
    this.atk = this.guard = this.dodge = this.pull = this.pick = false;
    this.aimActive = false;
    this.aimDot.style.transform = 'translate(-50%, -50%)';
    this.throwReleased = false;
    this.selectMelee = this.selectThrow = -1;
    this.stickBase.hidden = true;
    this.closeWheel();
  }

  /** 读取并消耗一次性按键。 */
  consume(): TouchState {
    const ranged = this.category === 'ranged' && this.canRanged();
    const s: TouchState = {
      moveX: this.moveX,
      moveZ: this.moveZ,
      aimX: this.aimX,
      aimZ: this.aimZ,
      aimActive: this.aimActive,
      attackHeld: this.atk && !ranged,
      throwHeld: this.atk && ranged,
      throwReleased: this.throwReleased,
      guardHeld: this.guard,
      dodgePressed: this.dodge,
      pullPressed: this.pull,
      interactPressed: this.pick,
      selectAttackMode: this.selectMelee,
      selectThrowMode: this.selectThrow,
    };
    this.dodge = this.pull = this.pick = false;
    this.throwReleased = false;
    this.selectMelee = this.selectThrow = -1;
    return s;
  }

  setContext(ctx: TouchContext): void {
    this.ctx = ctx;
    if (this.lastWeapon !== ctx.weapon) {
      this.lastWeapon = ctx.weapon;
      this.category = ctx.weapon === 'knives' ? 'ranged' : 'melee';
      this.closeWheel();
    }
    if (!this.canRanged() && this.category === 'ranged') this.category = 'melee';
    if (!this.canMelee() && this.canRanged()) this.category = 'ranged';

    const meleeLabel = this.meleeLabel();
    const rangedLabel = this.rangedLabel();
    const key = [this.category, meleeLabel, rangedLabel, ctx.stuckKnives, ctx.canPickup, this.canRanged(), this.canMelee()].join('|');
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.btn.near.querySelector('small')!.textContent = meleeLabel;
    this.btn.far.querySelector('small')!.textContent = rangedLabel;
    this.btn.near.classList.toggle('is-on', this.category === 'melee');
    this.btn.far.classList.toggle('is-on', this.category === 'ranged');
    this.btn.near.disabled = !this.canMelee();
    this.btn.far.hidden = !this.canRanged();
    this.btn.atk.querySelector('.t-label')!.textContent = this.category === 'ranged' ? '投掷' : '攻击';
    if (!this.editing) {
      this.btn.pull.hidden = ctx.stuckKnives <= 0;
      this.btn.pick.hidden = !ctx.canPickup;
    }
  }

  // ---------------------------------------------------------------------------
  // 攻击类别与轮盘选项
  // ---------------------------------------------------------------------------

  private canMelee(): boolean {
    return true; // 空手也有「推击」
  }

  private canRanged(): boolean {
    const w = this.ctx.weapon;
    if (w === 'none' || w === 'rope') return false;
    if (w === 'knives' && this.ctx.ammo <= 0) return false;
    return !!WEAPON_DEFS[w].throwDef;
  }

  private meleeLabel(): string {
    const w = this.ctx.weapon;
    if (w === 'none' || (w === 'knives' && this.ctx.ammo <= 0)) return WEAPON_DEFS.none.melee.label;
    return attackModeDef(WEAPON_DEFS[w], this.ctx.attackModeIndex).label;
  }

  private rangedLabel(): string {
    const w = this.ctx.weapon;
    if (w === 'shield') return this.ctx.shieldMode === 'arc' ? '弧返' : '弹射';
    if (w === 'knives') return '飞刀';
    return '掷出';
  }

  private optionsFor(cat: Category): WheelOption[] {
    const w = this.ctx.weapon;
    const def = WEAPON_DEFS[w];
    if (cat === 'melee') {
      if (w === 'none' || (w === 'knives' && this.ctx.ammo <= 0)) return [];
      const n = attackModeCount(def);
      const list: WheelOption[] = [];
      for (let i = 0; i < n; i++) {
        list.push({
          label: attackModeDef(def, i).label,
          apply: () => {
            this.selectMelee = i;
          },
        });
      }
      return list;
    }
    if (w === 'shield') {
      return [
        { label: '弧返', apply: () => (this.selectThrow = 0) },
        { label: '弹射', apply: () => (this.selectThrow = 1) },
      ];
    }
    return [];
  }

  // ---------------------------------------------------------------------------
  // 绑定
  // ---------------------------------------------------------------------------

  private bindHold(el: HTMLElement, fn: (down: boolean) => void): void {
    let id = -1;
    el.addEventListener('pointerdown', (e) => {
      if (this.editing || id !== -1) return;
      id = e.pointerId;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // 仅为便利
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

  private bindAttack(el: HTMLElement): void {
    el.addEventListener('pointerdown', (e) => {
      if (this.editing || this.atkId !== -1) return;
      this.atkId = e.pointerId;
      this.atkOx = e.clientX;
      this.atkOz = e.clientY;
      this.aimActive = false;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // 仅为便利
      }
      el.classList.add('down');
      e.preventDefault();
      this.atk = true;
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.atkId) return;
      const dx = e.clientX - this.atkOx;
      const dz = e.clientY - this.atkOz;
      const len = Math.hypot(dx, dz);
      if (len >= AIM_DEADZONE) {
        this.aimActive = true;
        this.aimX = dx / len;
        this.aimZ = dz / len;
        const k = Math.min(len, AIM_RADIUS) * 0.55;
        this.aimDot.style.transform = `translate(calc(-50% + ${this.aimX * k}px), calc(-50% + ${this.aimZ * k}px))`;
      } else {
        this.aimActive = false;
        this.aimDot.style.transform = 'translate(-50%, -50%)';
      }
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== this.atkId) return;
      this.atkId = -1;
      el.classList.remove('down');
      if (this.atk && this.category === 'ranged' && this.canRanged()) this.throwReleased = true;
      this.atk = false;
      this.aimDot.style.transform = 'translate(-50%, -50%)';
      // 松手后保留一帧方向，让投掷用到正确的瞄准；下一次按下前清掉。
      window.setTimeout(() => {
        if (this.atkId === -1) this.aimActive = false;
      }, 60);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  private bindStick(zone: HTMLElement): void {
    zone.addEventListener('pointerdown', (e) => {
      if (this.editing || this.stickId !== -1) return;
      this.stickId = e.pointerId;
      this.stickOx = e.clientX;
      this.stickOz = e.clientY;
      try {
        zone.setPointerCapture(e.pointerId);
      } catch {
        // 仅为便利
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

  /** 「近」「远」键：点按 = 切换类别；按住 → 轮盘。 */
  private bindCategory(el: HTMLButtonElement, cat: Category): void {
    let holdTimer = 0;
    let pid = -1;
    el.addEventListener('pointerdown', (e) => {
      if (this.editing || pid !== -1) return;
      pid = e.pointerId;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // 仅为便利
      }
      el.classList.add('down');
      e.preventDefault();
      holdTimer = window.setTimeout(() => {
        holdTimer = 0;
        const opts = this.optionsFor(cat);
        if (opts.length >= 2) this.openWheel(el, opts, e.pointerId);
      }, HOLD_MS);
    });
    el.addEventListener('pointermove', (e) => {
      if (this.wheelOpen && e.pointerId === this.wheelPointer) this.updateWheelHot(e.clientX, e.clientY);
    });
    const finish = (e: PointerEvent, apply: boolean) => {
      if (e.pointerId !== pid) return;
      pid = -1;
      el.classList.remove('down');
      if (holdTimer) {
        window.clearTimeout(holdTimer);
        holdTimer = 0;
        if (apply) this.category = cat; // 点按：只切换类别
        this.lastKey = '';
        return;
      }
      if (this.wheelOpen) {
        if (apply && this.wheelHot >= 0) {
          this.wheelOptions[this.wheelHot].apply();
          this.category = cat;
        }
        this.closeWheel();
        this.lastKey = '';
      }
    };
    el.addEventListener('pointerup', (e) => finish(e, true));
    el.addEventListener('pointercancel', (e) => finish(e, false));
  }

  private openWheel(anchor: HTMLElement, options: WheelOption[], pointerId: number): void {
    this.wheelOpen = true;
    this.wheelPointer = pointerId;
    this.wheelOptions = options;
    this.wheelHot = -1;
    const r = anchor.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const radius = Math.max(86, r.width * 1.35);
    // 在按键左侧 / 上方展开成一段弧（向屏幕内侧）。
    const start = (200 * Math.PI) / 180;
    const end = (290 * Math.PI) / 180;
    this.wheelCenters = options.map((_, i) => {
      const t = options.length === 1 ? 0.5 : i / (options.length - 1);
      const a = start + (end - start) * t;
      return { x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius };
    });
    this.wheel.innerHTML = options
      .map((o, i) => {
        const c = this.wheelCenters[i];
        return `<div class="t-wheel-item" style="left:${c.x}px;top:${c.y}px">${o.label}</div>`;
      })
      .join('');
    this.wheel.hidden = false;
  }

  private closeWheel(): void {
    this.wheelOpen = false;
    this.wheelPointer = -1;
    this.wheelHot = -1;
    this.wheel.hidden = true;
  }

  private updateWheelHot(x: number, y: number): void {
    let hot = -1;
    let best = 46;
    this.wheelCenters.forEach((c, i) => {
      const d = Math.hypot(x - c.x, y - c.y);
      if (d < best) {
        best = d;
        hot = i;
      }
    });
    this.wheelHot = hot;
    this.wheel.querySelectorAll('.t-wheel-item').forEach((el, i) => el.classList.toggle('hot', i === hot));
  }

  // ---------------------------------------------------------------------------
  // 自定义布局
  // ---------------------------------------------------------------------------

  private applyLayout(): void {
    this.root.style.setProperty('--t-scale', String(settings.touchScale));
    for (const id of BUTTON_IDS) {
      const o = settings.layout[id];
      this.btn[id].style.translate = o ? `${o.x}px ${o.y}px` : '';
    }
  }

  private bindEditing(): void {
    for (const id of BUTTON_IDS) {
      const el = this.btn[id];
      let pid = -1;
      let sx = 0;
      let sy = 0;
      let ox = 0;
      let oy = 0;
      el.addEventListener('pointerdown', (e) => {
        if (!this.editing) return;
        pid = e.pointerId;
        sx = e.clientX;
        sy = e.clientY;
        ox = settings.layout[id]?.x ?? 0;
        oy = settings.layout[id]?.y ?? 0;
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // 仅为便利
        }
        e.preventDefault();
      });
      el.addEventListener('pointermove', (e) => {
        if (!this.editing || e.pointerId !== pid) return;
        const r = el.getBoundingClientRect();
        const nx = ox + (e.clientX - sx);
        const ny = oy + (e.clientY - sy);
        // 不允许拖出屏幕。
        const curX = settings.layout[id]?.x ?? 0;
        const curY = settings.layout[id]?.y ?? 0;
        const left = r.left - curX + nx;
        const top = r.top - curY + ny;
        if (left < 0 || top < 0 || left + r.width > window.innerWidth || top + r.height > window.innerHeight) return;
        settings.layout[id] = { x: nx, y: ny };
        this.btn[id].style.translate = `${nx}px ${ny}px`;
      });
      const end = (e: PointerEvent) => {
        if (e.pointerId !== pid) return;
        pid = -1;
        saveSettings();
      };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
    }
  }
}
