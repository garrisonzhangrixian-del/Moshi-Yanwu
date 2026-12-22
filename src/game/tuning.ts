/**
 * 集中调参文件：体力、格挡、力竭、近战判定。
 * 武器自身的数值（伤害、距离、前后摇、投掷）在 weapons.ts；
 * 这里只放跨武器的全局规则。时间单位秒，距离单位米（场景单位）。
 * 完整说明见 CONFIG.md。
 */

export interface GuardWeaponTuning {
  /** 格挡扇区：攻击来向与面向的点积下限（0.5 ≈ 前方 120°，0.35 ≈ 前方 140°）。 */
  arcDot: number;
  /** 格挡消耗体力的倍率。 */
  costMul: number;
  /** 持续格挡的体力消耗倍率。 */
  drainMul: number;
  /** 攻击者被格挡后损失体力的倍率（越大惩罚越重）。 */
  penaltyMul: number;
}

export const TUNING = {
  stamina: {
    /** 体力上限（旧版 100）。 */
    max: 150,
    /** 每秒恢复量（旧版 28）。 */
    regenPerSec: 14,
    /** 最后一次消耗体力之后，等待多久才开始恢复（旧版 0.6，仅闪避后）。 */
    regenDelay: 0.8,
    /** 闪避体力消耗。 */
    dodgeCost: 35,
    /** 每次近战出手额外消耗，默认 0。 */
    meleeCost: 0,
    /** 每次投掷额外消耗，默认 0。 */
    throwCost: 0,
    /** 体力 ≤ 该值视为「体力为零」。 */
    zeroEpsilon: 0.001,
  },

  melee: {
    /** 所有近战招式的统一前摇（启动）时间。 */
    windup: 0.1,
    /** 武器末端的最低运动速度（米/秒）；低于它的接触不造成伤害。 */
    minWeaponSpeed: 2,
  },

  guard: {
    /** 格挡启动（举起）时间。启动期间不能格挡，也不能出招。 */
    startup: 0.3,
    /** 停止格挡（放下）时间。放下期间不能格挡，也不能出招。 */
    release: 0.2,
    /** 持续格挡每秒消耗体力。 */
    drainPerSec: 9,
    /** 成功格挡消耗体力 = base + perDamage × 来袭伤害（少量）。 */
    blockCostBase: 4,
    blockCostPerDamage: 0.25,
    /** 近战攻击被格挡后，攻击者受到的反制。 */
    attackerKnockSpeed: 7,
    attackerKnockTime: 0.32,
    attackerStun: 0.45,
    /** 攻击者被格挡后损失的体力（大量）。 */
    attackerStaminaPenalty: 32,
    /** 各阶段的移动速度倍率。 */
    moveStartup: 0.55,
    moveActive: 0.32,
    moveRelease: 0.6,
    /** 默认格挡扇区、体力倍率；单个武器可在 byWeapon 覆盖。 */
    default: { arcDot: 0.5, costMul: 1, drainMul: 1, penaltyMul: 1 } as GuardWeaponTuning,
    byWeapon: {
      shield: { arcDot: 0.35, costMul: 0.5, drainMul: 0.5, penaltyMul: 1.3 },
    } as Record<string, Partial<GuardWeaponTuning>>,
  },

  /** 体力为零时的惩罚。 */
  exhausted: {
    /** 近战启动时间（正常为 melee.windup）。 */
    attackWindup: 0.3,
    /** 格挡启动时间（正常为 guard.startup）。 */
    guardStartup: 0.5,
    /** 判定与收招时长倍率（攻击总时长拖长）。 */
    attackDurationMul: 1.5,
    /** 伤害倍率。 */
    damageMul: 0.6,
    /** 击退速度倍率（击退距离变短）。 */
    knockbackMul: 0.55,
    /** 力竭时仍然格挡：受到来袭伤害的这个比例。 */
    guardChipDamage: 0.2,
    /** 体力为零时是否禁止投掷。 */
    blockThrow: true,
  },
};

export function guardTuning(weapon: string): GuardWeaponTuning {
  return { ...TUNING.guard.default, ...(TUNING.guard.byWeapon[weapon] ?? {}) };
}

export function isExhausted(stamina: number): boolean {
  return stamina <= TUNING.stamina.zeroEpsilon;
}
