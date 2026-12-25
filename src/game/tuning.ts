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
    /** 每秒恢复量（旧版 28，上一版 14）。 */
    regenPerSec: 9,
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

  /** 流血：大幅度动作命中后附加流血（每层伤害与时长见 types.ts 的 BLEED_DPS / BLEED_TIME）。 */
  bleed: {
    largeMotion: {
      enabled: true,
      /** 挥动摆幅 ≥ 该角度，且末端均速 ≥ minTipSpeed，视为大幅度动作。 */
      minArcDeg: 100,
      minTipSpeed: 25,
      /** 无论摆幅，这些类型的招式命中也会流血。 */
      alsoKinds: ['lash'] as string[],
      /** 每次命中叠加的层数与上限。 */
      stacks: 1,
      maxStacks: 4,
    },
  },

  /** 盾牌：盾撞（持盾冲刺）与掷盾飞行。 */
  shield: {
    charge: {
      /** 冲刺速度（米/秒）。 */
      speed: 8.6,
      /** 最长冲刺时间。 */
      maxTime: 1.6,
      /** 冲刺中的最大转向速度（弧度/秒），明显慢于平时。 */
      turnRate: 1.1,
      /** 冲刺期间每秒消耗体力（远高于持续格挡的 9/秒）。 */
      staminaPerSec: 42,
      /** 盾面碰撞：从身体向前 reach 米，半径 hitRadius 米。 */
      reach: 1.15,
      hitRadius: 0.62,
      damage: 17,
      hitStun: 0.4,
      knockSpeed: 9.6,
      knockTime: 0.46,
      /** 冲刺结束后的收招（空窗）。 */
      recover: 0.35,
    },
    flight: {
      /** 落地高度。 */
      groundHeight: 0.12,
      /** 速度低于它时，对手的格挡 / 攻击可以把盾击落。 */
      knockdownSpeed: 6.5,
      /** 速度低于它时盾牌失去动能，直接落地。 */
      minSpeed: 2.5,
      /** 出手后经过多久才允许主人接住，以及接住半径。 */
      catchDelay: 0.45,
      catchRadius: 0.85,
      /** 伤害 = 满伤害 × clamp(速度 / refSpeed, damageFloor, 1)：越慢越轻。 */
      refSpeed: 12,
      damageFloor: 0.3,
      /** 击落时被击落方判定半径（盾牌自身半径）。 */
      shieldRadius: 0.55,
    },
    /** 弧返：先向外划弧，再收进一个正圆（半径固定），转一圈多、不足一圈半。 */
    arc: {
      speed: 12,
      /** 正圆半径（米）。 */
      radius: 2.4,
      /** 曲率从 0 增长到 1/radius 的距离常数（米）：越大，入圆前的外摆弧线越长。 */
      entryDistance: 2.2,
      /** 飞行高度每秒下降量；起始高度固定为出手高度，决定圈数。 */
      descent: 0.55,
      /** 1 = 逆时针，-1 = 顺时针。 */
      turnSide: 1,
      bounce: { minSpeed: 7.5, minHeight: 0.35, speedKeep: 0.72, heightKeep: 0.7, max: 3 },
    },
    /** 弹射：直线高速飞行，撞到物体反射，折射次数更多。 */
    ricochet: {
      speed: 17,
      descent: 0.5,
      bounce: { minSpeed: 5, minHeight: 0.2, speedKeep: 0.86, heightKeep: 0.85, max: 7 },
    },
  },

  /** 双头绳刃。 */
  rope: {
    /** 持握时下垂的绳长（视觉）。 */
    idleLength: 1.7,
    /** 长甩时向后跑动可以让绳子继续变长：每米位移增长 gainPerMeter 米，最多 max 米，不甩时每秒回缩 decayPerSec。 */
    stretch: { max: 1.6, gainPerMeter: 0.9, decayPerSec: 1.6 },
    /** 收绳（长甩收招）期间可以闪避，闪避距离与速度乘以该系数。 */
    recallDodgeMul: 0.6,
    /** 伸长超过该比例时，绳头开始随挥动摆动（视觉）。 */
    swingFollowAt: 0.85,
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
