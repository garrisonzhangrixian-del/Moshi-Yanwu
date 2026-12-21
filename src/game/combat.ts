import { clamp, smoothstep } from './math';
import { attackPhase, attackPhaseProgress, type AttackDef } from './weapons';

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
