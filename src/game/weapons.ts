import { TUNING } from './tuning';

/** 所有近战统一前摇（见 tuning.ts → melee.windup）；某个招式需要例外时，直接把该招式的 windup 改成数字。 */
export const MELEE_WINDUP = TUNING.melee.windup;

export type WeaponId = 'katana' | 'spear' | 'dagger' | 'shield' | 'rope' | 'knives' | 'none';

export type AttackKind = 'slash' | 'thrust' | 'sweep' | 'lash' | 'push' | 'bash';

export interface AttackDef {
  id: string;
  label: string;
  kind: AttackKind;
  windup: number;
  active: number;
  recovery: number;
  /** Maximum distance from the fighter centre to the tip of the weapon. */
  reach: number;
  /** Full cone angle in degrees. Used by the swing path and visual trail. */
  arcDeg: number;
  /** Where the damaging part of the weapon begins, measured from the centre. */
  bladeStart: number;
  /** Thickness of the swept weapon capsule used for contact tests. */
  bladeRadius: number;
  /** 1 or -1: which way a slash/sweep travels around the aim direction. */
  swingDir: 1 | -1;
  damage: number;
  hitStun: number;
  knockback: boolean;
  knockbackSpeed: number;
  knockbackTime: number;
  /** Movement multipliers while winding up, swinging and recovering. */
  moveWindup: number;
  moveActive: number;
  moveRecovery: number;
  hitstop: number;
}

export interface ShieldReturnDef {
  returnSpeed: number;
  arcTurnRate: number;
  ricochetTurnRate: number;
  bounceDelay: number;
  returnDamage: number;
  returnKnockback: number;
  catchRadius: number;
  /** Straight-throw mode: bounces keep going for this long... */
  bounceWindow?: number;
  /** ...and stop after this many reflections. */
  maxBounces?: number;
}

export type ThrowMode = 'normal' | 'shield' | 'knife' | 'rope';

export interface ThrowDef {
  mode: ThrowMode;
  /** Launch speed in metres per second. */
  v0: number;
  /** Launch elevation in degrees above the horizon. */
  angleDeg: number;
  /** Time constant of the inverse speed decay. Larger = slower decay. */
  tau: number;
  gravityScale: number;
  maxRange: number;
  damage: number;
  hitStun: number;
  hitRadius: number;
  spin: boolean;
  throwRecover: number;
  hitstop: number;
  shieldReturn?: ShieldReturnDef;
}

export interface WeaponRatings {
  speed: string;
  power: string;
  range: string;
  recovery: string;
}

export interface WeaponDef {
  id: WeaponId;
  name: string;
  description: string;
  controls: string[];
  ratings: WeaponRatings;
  carrySpeed: number;
  melee: AttackDef;
  /** Optional second melee mode, selected with F. */
  special?: AttackDef;
  throwDef?: ThrowDef;
  shieldReturn?: ShieldReturnDef;
  guard?: boolean;
  ammo?: number;
  knifeCarrySpeeds?: number[];
}

export const WEAPON_ORDER: WeaponId[] = ['katana', 'spear', 'dagger', 'shield', 'rope', 'knives'];

export const MAX_KNIVES = 5;
export const GRAVITY = 14;
export const DAMAGE_FLOOR = 0.45;
export const BASE_MOVE_SPEED = 6.1;

const PUSH: AttackDef = {
  id: 'push',
  label: '推击',
  kind: 'push',
  windup: MELEE_WINDUP,
  active: 0.1,
  recovery: 0.28,
  reach: 1.35,
  arcDeg: 86,
  bladeStart: 0.1,
  bladeRadius: 0.42,
  swingDir: 1,
  damage: 0,
  hitStun: 0.36,
  knockback: true,
  knockbackSpeed: 10.5,
  knockbackTime: 0.5,
  moveWindup: 0.62,
  moveActive: 0.52,
  moveRecovery: 0.55,
  hitstop: 0.035,
};

export const WEAPON_DEFS: Record<WeaponId, WeaponDef> = {
  none: {
    id: 'none',
    name: '空手',
    description: '没有武器时仍可用推击制造大击退；推击也能引爆对手身上的飞刀伤害。',
    controls: ['左键：推击（大击退）', '无投掷', '空格：闪避'],
    ratings: { speed: '1.18×', power: '无', range: '贴身', recovery: '短' },
    carrySpeed: 1.18,
    melee: PUSH,
  },

  katana: {
    id: 'katana',
    name: '打刀',
    description:
      '单刃微弯的日本打刀，现代常称武士刀。打刀由太刀演化而来：太刀多悬佩腰侧、刃朝下，弧度近刀柄（腰反）；打刀多插腰、刃朝上，弧度集中在刀尖附近（先反）。横斩扫面，突刺够远。',
    controls: ['左键：横斩 / 突刺（F 切换）', '右键：旋刃投掷', '空格：闪避'],
    ratings: { speed: '0.96×', power: '中高', range: '中', recovery: '中' },
    carrySpeed: 0.96,
    melee: {
      id: 'katana_slash',
      label: '横斩',
      kind: 'slash',
      windup: MELEE_WINDUP,
      active: 0.15,
      recovery: 0.34,
      reach: 2.25,
      arcDeg: 112,
      bladeStart: 0.42,
      bladeRadius: 0.2,
      swingDir: 1,
      damage: 21,
      hitStun: 0.26,
      knockback: true,
      knockbackSpeed: 4.6,
      knockbackTime: 0.28,
      moveWindup: 0.44,
      moveActive: 0.28,
      moveRecovery: 0.46,
      hitstop: 0.055,
    },
    special: {
      id: 'katana_thrust',
      label: '突刺',
      kind: 'thrust',
      windup: MELEE_WINDUP,
      active: 0.1,
      recovery: 0.38,
      reach: 2.5,
      arcDeg: 14,
      bladeStart: 0.42,
      bladeRadius: 0.16,
      swingDir: 1,
      damage: 18,
      hitStun: 0.24,
      knockback: true,
      knockbackSpeed: 5,
      knockbackTime: 0.28,
      moveWindup: 0.34,
      moveActive: 0.22,
      moveRecovery: 0.4,
      hitstop: 0.055,
    },
    throwDef: {
      mode: 'normal',
      v0: 11.5,
      angleDeg: 18,
      tau: 1.2,
      gravityScale: 1,
      maxRange: 6.5,
      damage: 28,
      hitStun: 0.28,
      hitRadius: 0.52,
      spin: true,
      throwRecover: 0.25,
      hitstop: 0.07,
    },
  },

  spear: {
    id: 'spear',
    name: '长枪',
    description: '最远的近战武器。直刺窄而长，横扫宽且带强击退；出手慢、收招长，掷出后需自行拾回。',
    controls: ['左键：直刺 / 横扫（F 切换）', '右键：掷枪', '空格：闪避'],
    ratings: { speed: '0.88×', power: '高', range: '最远', recovery: '长' },
    carrySpeed: 0.88,
    melee: {
      id: 'spear_thrust',
      label: '直刺',
      kind: 'thrust',
      windup: MELEE_WINDUP,
      active: 0.13,
      recovery: 0.48,
      reach: 3.7,
      arcDeg: 16,
      bladeStart: 0.55,
      bladeRadius: 0.15,
      swingDir: 1,
      damage: 25,
      hitStun: 0.28,
      knockback: true,
      knockbackSpeed: 5.2,
      knockbackTime: 0.3,
      moveWindup: 0.3,
      moveActive: 0.2,
      moveRecovery: 0.34,
      hitstop: 0.07,
    },
    special: {
      id: 'spear_sweep',
      label: '横扫',
      kind: 'sweep',
      windup: MELEE_WINDUP,
      active: 0.17,
      recovery: 0.62,
      reach: 2.85,
      arcDeg: 158,
      bladeStart: 0.55,
      bladeRadius: 0.18,
      swingDir: -1,
      damage: 18,
      hitStun: 0.34,
      knockback: true,
      knockbackSpeed: 8.6,
      knockbackTime: 0.42,
      moveWindup: 0.25,
      moveActive: 0.16,
      moveRecovery: 0.3,
      hitstop: 0.075,
    },
    throwDef: {
      mode: 'normal',
      v0: 15.5,
      angleDeg: 16,
      tau: 1.4,
      gravityScale: 1,
      maxRange: 9.5,
      damage: 32,
      hitStun: 0.34,
      hitRadius: 0.45,
      spin: false,
      throwRecover: 0.32,
      hitstop: 0.085,
    },
  },

  dagger: {
    id: 'dagger',
    name: '小刀',
    description: '出手极快的短兵。近战伤害低，但前摇与收招都很短；轻巧，持有时移动明显更快。',
    controls: ['左键：短刺 / 削切（F 切换）', '右键：投掷', '空格：闪避'],
    ratings: { speed: '1.10×', power: '低', range: '短', recovery: '极短' },
    carrySpeed: 1.1,
    melee: {
      id: 'dagger_stab',
      label: '短刺',
      kind: 'thrust',
      windup: MELEE_WINDUP,
      active: 0.07,
      recovery: 0.21,
      reach: 1.38,
      arcDeg: 58,
      bladeStart: 0.18,
      bladeRadius: 0.12,
      swingDir: 1,
      damage: 9,
      hitStun: 0.15,
      knockback: true,
      knockbackSpeed: 3,
      knockbackTime: 0.18,
      moveWindup: 0.68,
      moveActive: 0.48,
      moveRecovery: 0.64,
      hitstop: 0.035,
    },
    special: {
      id: 'dagger_slash',
      label: '削切',
      kind: 'slash',
      windup: MELEE_WINDUP,
      active: 0.13,
      recovery: 0.25,
      reach: 1.5,
      arcDeg: 96,
      bladeStart: 0.18,
      bladeRadius: 0.12,
      swingDir: 1,
      damage: 8,
      hitStun: 0.16,
      knockback: true,
      knockbackSpeed: 3.4,
      knockbackTime: 0.2,
      moveWindup: 0.6,
      moveActive: 0.42,
      moveRecovery: 0.58,
      hitstop: 0.035,
    },
    throwDef: {
      mode: 'normal',
      v0: 10.5,
      angleDeg: 12,
      tau: 0.8,
      gravityScale: 1,
      maxRange: 4.5,
      damage: 14,
      hitStun: 0.18,
      hitRadius: 0.44,
      spin: true,
      throwRecover: 0.16,
      hitstop: 0.045,
    },
  },

  shield: {
    id: 'shield',
    name: '盾牌',
    description:
      '正面窄角格挡与盾击。Q 切换掷盾方式：弧返撞到物体就停住，弹射则直线飞出并在墙上反弹。盾不在手时无法格挡。',
    controls: [
      '左键：盾击 / 盾撞（F 切换）',
      'Shift：正面窄角格挡',
      'Q：切换弧返 / 弹射',
      '右键：掷盾',
    ],
    ratings: { speed: '0.80×', power: '低', range: '中', recovery: '中' },
    carrySpeed: 0.8,
    guard: true,
    melee: {
      id: 'shield_bash',
      label: '盾击',
      kind: 'bash',
      windup: MELEE_WINDUP,
      active: 0.11,
      recovery: 0.42,
      reach: 1.55,
      arcDeg: 80,
      bladeStart: 0.25,
      bladeRadius: 0.5,
      swingDir: 1,
      damage: 12,
      hitStun: 0.26,
      knockback: true,
      knockbackSpeed: 7.2,
      knockbackTime: 0.38,
      moveWindup: 0.38,
      moveActive: 0.22,
      moveRecovery: 0.36,
      hitstop: 0.065,
    },
    special: {
      id: 'shield_ram',
      label: '盾撞',
      kind: 'bash',
      windup: MELEE_WINDUP,
      active: 0.12,
      recovery: 0.55,
      reach: 1.9,
      arcDeg: 50,
      bladeStart: 0.25,
      bladeRadius: 0.56,
      swingDir: 1,
      damage: 17,
      hitStun: 0.32,
      knockback: true,
      knockbackSpeed: 9.6,
      knockbackTime: 0.46,
      moveWindup: 0.32,
      moveActive: 0.2,
      moveRecovery: 0.3,
      hitstop: 0.08,
    },
    throwDef: {
      mode: 'shield',
      v0: 12.8,
      angleDeg: 18,
      tau: 1.3,
      gravityScale: 1,
      maxRange: 7.0,
      damage: 16,
      hitStun: 0.22,
      hitRadius: 0.68,
      spin: true,
      throwRecover: 0.28,
      hitstop: 0.06,
    },
    shieldReturn: {
      returnSpeed: 11.8,
      arcTurnRate: 7.2,
      ricochetTurnRate: 9.5,
      bounceDelay: 0.22,
      returnDamage: 12,
      returnKnockback: 4.4,
      catchRadius: 0.85,
      bounceWindow: 0.85,
      maxBounces: 3,
    },
  },

  rope: {
    id: 'rope',
    name: '双头绳刃',
    description:
      '一根绳索两端各系短刃。近身可横扫；切换到长甩或按右键，只让一端短刃飞出很长距离，收绳很慢。绳索不可整体掷出，也不会展开成旋转刃区。',
    controls: ['左键：横扫 / 单端长甩（F 切换）', '右键：单端长甩（不可整体掷出）', '空格：闪避'],
    ratings: { speed: '1.02×', power: '中', range: '最远（长甩）', recovery: '长甩极长' },
    carrySpeed: 1.02,
    melee: {
      id: 'rope_sweep',
      label: '近身横扫',
      kind: 'sweep',
      windup: MELEE_WINDUP,
      active: 0.15,
      recovery: 0.34,
      reach: 2.6,
      arcDeg: 170,
      bladeStart: 0.25,
      bladeRadius: 0.16,
      swingDir: 1,
      damage: 14,
      hitStun: 0.2,
      knockback: true,
      knockbackSpeed: 3.8,
      knockbackTime: 0.22,
      moveWindup: 0.48,
      moveActive: 0.28,
      moveRecovery: 0.46,
      hitstop: 0.045,
    },
    special: {
      id: 'rope_lash',
      label: '单端长甩',
      kind: 'lash',
      windup: MELEE_WINDUP,
      active: 0.2,
      recovery: 1.05,
      reach: 6.4,
      arcDeg: 16,
      bladeStart: 0.2,
      bladeRadius: 0.18,
      swingDir: 1,
      damage: 22,
      hitStun: 0.28,
      knockback: true,
      knockbackSpeed: 7.4,
      knockbackTime: 0.34,
      moveWindup: 0.3,
      moveActive: 0.16,
      moveRecovery: 0.02,
      hitstop: 0.075,
    },
  },

  knives: {
    id: 'knives',
    name: '飞刀',
    description: '最多携带五把。鼠标指向直投，不旋转、不反弹；扎入越多移速越慢，闪避与被击退都会撕扯伤口。',
    controls: ['左键：短刺 / 削切（F 切换）', '右键：朝指针投出飞刀', 'R：拔刀（流血）', 'E：拾取飞刀（靠近会自动拾取）', '空格：闪避（额外扣血）'],
    ratings: { speed: '1.04–1.14×', power: '中低', range: '中远', recovery: '极短' },
    carrySpeed: 1.14,
    ammo: 5,
    knifeCarrySpeeds: [1.14, 1.115, 1.09, 1.065, 1.04],
    melee: {
      id: 'knife_stab',
      label: '短刺',
      kind: 'thrust',
      windup: MELEE_WINDUP,
      active: 0.06,
      recovery: 0.19,
      reach: 1.4,
      arcDeg: 72,
      bladeStart: 0.18,
      bladeRadius: 0.12,
      swingDir: 1,
      damage: 7,
      hitStun: 0.12,
      knockback: true,
      knockbackSpeed: 2.2,
      knockbackTime: 0.14,
      moveWindup: 0.78,
      moveActive: 0.55,
      moveRecovery: 0.74,
      hitstop: 0.03,
    },
    special: {
      id: 'knife_slash',
      label: '削切',
      kind: 'slash',
      windup: MELEE_WINDUP,
      active: 0.11,
      recovery: 0.21,
      reach: 1.5,
      arcDeg: 96,
      bladeStart: 0.18,
      bladeRadius: 0.12,
      swingDir: -1,
      damage: 6,
      hitStun: 0.13,
      knockback: true,
      knockbackSpeed: 2.6,
      knockbackTime: 0.16,
      moveWindup: 0.7,
      moveActive: 0.5,
      moveRecovery: 0.68,
      hitstop: 0.03,
    },
    throwDef: {
      mode: 'knife',
      v0: 17,
      angleDeg: 4.5,
      tau: 1.25,
      gravityScale: 0.7,
      maxRange: 8.0,
      damage: 8,
      hitStun: 0,
      hitRadius: 0.4,
      spin: false,
      throwRecover: 0.2,
      hitstop: 0.0,
    },
  },
};

export function weaponDef(id: WeaponId): WeaponDef {
  return WEAPON_DEFS[id];
}

export function isKnifeUser(id: WeaponId): boolean {
  return id === 'knives';
}

/** All selectable melee modes for a weapon, primary first. */
export function attackModes(def: WeaponDef): AttackDef[] {
  return def.special ? [def.melee, def.special] : [def.melee];
}

export function attackModeCount(def: WeaponDef): number {
  return def.special ? 2 : 1;
}

export function attackModeDef(def: WeaponDef, index: number): AttackDef {
  return def.special && Math.round(index) === 1 ? def.special : def.melee;
}

export type AttackPhase = 'windup' | 'active' | 'recovery' | 'done';

export function attackPhase(def: AttackDef, elapsed: number): AttackPhase {
  if (elapsed < def.windup) return 'windup';
  if (elapsed < def.windup + def.active) return 'active';
  if (elapsed < def.windup + def.active + def.recovery) return 'recovery';
  return 'done';
}

export function attackPhaseProgress(def: AttackDef, elapsed: number): number {
  if (elapsed < def.windup) return def.windup > 0 ? elapsed / def.windup : 1;
  if (elapsed < def.windup + def.active) {
    return def.active > 0 ? (elapsed - def.windup) / def.active : 1;
  }
  return def.recovery > 0
    ? Math.min(1, (elapsed - def.windup - def.active) / def.recovery)
    : 1;
}

export function attackTotal(def: AttackDef): number {
  return def.windup + def.active + def.recovery;
}

export function knifeCarrySpeed(ammo: number): number {
  const arr = WEAPON_DEFS.knives.knifeCarrySpeeds ?? [1.14, 1.115, 1.09, 1.065, 1.04];
  return arr[Math.max(0, Math.min(arr.length - 1, ammo - 1))];
}

/** Horizontal speed decay: v(t) = v0 * tau / (t + tau). */
export function throwSpeedRatio(tau: number, t: number): number {
  return tau / (Math.max(0, t) + tau);
}

/** Thrown weapon damage multiplier, clamped so late hits never become worthless. */
export function throwDamageMultiplier(tau: number, t: number): number {
  return Math.max(DAMAGE_FLOOR, Math.min(1, throwSpeedRatio(tau, t)));
}

export function maxThrowRange(id: WeaponId): number {
  return WEAPON_DEFS[id].throwDef?.maxRange ?? 0;
}

/** Loadout to throw-mode label. */
export function getShieldModeLabel(mode: 'arc' | 'ricochet'): string {
  return mode === 'arc' ? '弧返' : '弹射';
}
