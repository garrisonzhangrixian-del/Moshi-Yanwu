import { clamp, smoothstep } from './math';
import { attackPhase, attackPhaseProgress, type AttackDef } from './weapons';
import { TUNING } from './tuning';

export type MeleePosePhase = 'windup' | 'active' | 'recovery' | 'done';

export interface MeleePose {
  phase: MeleePosePhase;
  phaseProgress: number;
  activeProgress: number;
  angle: number;
  extension: number;
  damaging: boolean;
}

export interface BladeSegment {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
}

/** The blade is swept as a capsule along this path. */
export function attackHalfArc(def: AttackDef): number {
  return (def.arcDeg * Math.PI) / 360;
}

export function attackIsSwept(def: AttackDef): boolean {
  return def.kind === 'slash' || def.kind === 'sweep';
}

function swingStartAngle(def: AttackDef, aimAngle: number): number {
  return aimAngle - def.swingDir * attackHalfArc(def);
}

function swingEndAngle(def: AttackDef, aimAngle: number): number {
  return aimAngle + def.swingDir * attackHalfArc(def);
}

function swingAngleAtActive(def: AttackDef, activeProgress: number, aimAngle: number): number {
  const p = smoothstep(clamp(activeProgress, 0, 1));
  return swingStartAngle(def, aimAngle) + (swingEndAngle(def, aimAngle) - swingStartAngle(def, aimAngle)) * p;
}

function restExtension(def: AttackDef): number {
  if (def.kind === 'bash') return def.bladeStart * 0.9;
  if (def.kind === 'push') return def.bladeStart * 0.8;
  return def.bladeStart * 0.9;
}

function extensionAtActive(def: AttackDef, activeProgress: number): number {
  const start = def.bladeStart * 0.75;
  return start + (def.reach - start) * smoothstep(clamp(activeProgress, 0, 1));
}

/** 武器末端相对身体中心的位置（活跃段内，progress 0..1）。 */
export function weaponTipOffset(def: AttackDef, activeProgress: number, aimAngle: number): [number, number] {
  if (attackIsSwept(def)) {
    const a = swingAngleAtActive(def, activeProgress, aimAngle);
    return [Math.cos(a) * def.reach, Math.sin(a) * def.reach];
  }
  const e = Math.max(def.bladeStart, extensionAtActive(def, activeProgress));
  return [Math.cos(aimAngle) * e, Math.sin(aimAngle) * e];
}

/** 招式在判定段内末端的平均运动速度（米/秒）。 */
export function attackTipSpeed(def: AttackDef): number {
  const a = weaponTipOffset(def, 0, 0);
  const b = weaponTipOffset(def, 1, 0);
  const swept = attackIsSwept(def);
  const path = swept ? ((def.arcDeg * Math.PI) / 180) * def.reach : Math.hypot(b[0] - a[0], b[1] - a[1]);
  return path / Math.max(1e-6, def.active);
}

/** 绳刃长甩伸长后的有效招式（只改 reach）。 */
export function effectiveReachDef(def: AttackDef, bonus: number): AttackDef {
  return bonus > 0.001 ? { ...def, reach: def.reach + bonus } : def;
}

const exhaustedCache = new Map<AttackDef, AttackDef>();

/**
 * 体力为零时的招式变体：启动 0.3s、判定与收招拖长、伤害与击退降低。
 * id 不变；是否为力竭版由 AttackState.exhausted 标记。
 */
export function exhaustedAttackDef(def: AttackDef): AttackDef {
  let out = exhaustedCache.get(def);
  if (out) return out;
  const ex = TUNING.exhausted;
  out = {
    ...def,
    windup: ex.attackWindup,
    active: def.active * ex.attackDurationMul,
    recovery: def.recovery * ex.attackDurationMul,
    damage: def.damage * ex.damageMul,
    knockbackSpeed: def.knockbackSpeed * ex.knockbackMul,
  };
  exhaustedCache.set(def, out);
  return out;
}

/** Shared visual + collision pose. Time is measured from the start of the attack. */
export function attackPose(def: AttackDef, elapsed: number, aimAngle: number): MeleePose {
  const phase = attackPhase(def, elapsed);
  const activeProgress = clamp(def.active > 0 ? (elapsed - def.windup) / def.active : 1, 0, 1);
  const phaseProgress = attackPhaseProgress(def, elapsed);
  const windupProgress = def.windup > 0 ? clamp(elapsed / def.windup, 0, 1) : 1;
  const recoveryProgress =
    def.recovery > 0 ? clamp((elapsed - def.windup - def.active) / def.recovery, 0, 1) : 1;

  if (attackIsSwept(def)) {
    let angle = aimAngle;
    if (phase === 'windup') {
      angle = aimAngle + (swingStartAngle(def, aimAngle) - aimAngle) * smoothstep(windupProgress);
    } else if (phase === 'active') {
      angle = swingAngleAtActive(def, activeProgress, aimAngle);
    } else if (phase === 'recovery') {
      const end = swingEndAngle(def, aimAngle);
      angle = end + (aimAngle - end) * smoothstep(recoveryProgress);
    }
    return {
      phase,
      phaseProgress,
      activeProgress,
      angle,
      extension: def.reach,
      damaging: phase === 'active',
    };
  }

  const rest = restExtension(def);
  let extension = rest;
  if (phase === 'windup') {
    extension = rest + (def.bladeStart * 0.6 - rest) * smoothstep(windupProgress);
  } else if (phase === 'active') {
    extension = extensionAtActive(def, activeProgress);
  } else if (phase === 'recovery') {
    extension = def.reach + (rest - def.reach) * smoothstep(recoveryProgress);
  }
  return {
    phase,
    phaseProgress,
    activeProgress,
    angle: aimAngle,
    extension,
    damaging: phase === 'active',
  };
}

/**
 * Blade capsule samples for the slice of time between two simulation ticks.
 * Only the active window is considered; obstacles are checked by the caller.
 */
export function attackHitSegments(
  def: AttackDef,
  previousElapsed: number,
  elapsed: number,
  aimAngle: number,
  originX: number,
  originZ: number,
): BladeSegment[] {
  const activeStart = def.windup;
  const activeEnd = def.windup + def.active;
  if (elapsed <= activeStart || previousElapsed >= activeEnd) return [];

  const from = clamp(previousElapsed, activeStart, activeEnd);
  const to = clamp(elapsed, activeStart, activeEnd);
  const fromProgress = (from - activeStart) / def.active;
  const toProgress = (to - activeStart) / def.active;

  // 只有「正在运动」的武器才有伤害：武器末端在这一小段时间内的位移速度必须达到阈值。
  if (to - from > 1e-6) {
    const a = weaponTipOffset(def, fromProgress, aimAngle);
    const b = weaponTipOffset(def, toProgress, aimAngle);
    const speed = Math.hypot(b[0] - a[0], b[1] - a[1]) / (to - from);
    if (speed < TUNING.melee.minWeaponSpeed) return [];
  }

  if (attackIsSwept(def)) {
    const angleFrom = swingAngleAtActive(def, fromProgress, aimAngle);
    const angleTo = swingAngleAtActive(def, toProgress, aimAngle);
    const sweep = Math.abs(angleTo - angleFrom);
    const samples = Math.max(1, Math.ceil(sweep / 0.065));
    const segments: BladeSegment[] = [];
    for (let i = 1; i <= samples; i++) {
      const p = fromProgress + (toProgress - fromProgress) * (i / samples);
      const angle = swingAngleAtActive(def, p, aimAngle);
      const dx = Math.cos(angle);
      const dz = Math.sin(angle);
      segments.push({
        x1: originX + dx * def.bladeStart,
        z1: originZ + dz * def.bladeStart,
        x2: originX + dx * def.reach,
        z2: originZ + dz * def.reach,
      });
    }
    return segments;
  }

  const extension = Math.max(def.bladeStart, extensionAtActive(def, toProgress));
  const dx = Math.cos(aimAngle);
  const dz = Math.sin(aimAngle);
  return [
    {
      x1: originX + dx * def.bladeStart,
      z1: originZ + dz * def.bladeStart,
      x2: originX + dx * extension,
      z2: originZ + dz * extension,
    },
  ];
}
