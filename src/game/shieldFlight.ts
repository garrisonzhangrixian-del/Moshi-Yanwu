import { TUNING } from './tuning';

export type ShieldFlightMode = 'arc' | 'ricochet';

/** 盾牌飞行的最小状态（Projectile 的子集），模拟与瞄准预览共用同一套积分。 */
export interface ShieldFlight {
  x: number;
  z: number;
  y: number;
  dirX: number;
  dirZ: number;
  speed: number;
  travel: number;
  turnSide: number;
  bounceCount: number;
}

export interface ShieldStepResult {
  nx: number;
  nz: number;
  ny: number;
  ndx: number;
  ndz: number;
}

export function shieldCfg(mode: ShieldFlightMode) {
  return mode === 'arc' ? TUNING.shield.arc : TUNING.shield.ricochet;
}

export function shieldLaunchSpeed(mode: ShieldFlightMode): number {
  return shieldCfg(mode).speed;
}

/** 弧返的曲率：从 0 逐渐增长到 1/radius，入圆之后就是一个正圆。弹射恒为 0（直线）。 */
export function shieldCurvature(mode: ShieldFlightMode, travel: number): number {
  if (mode !== 'arc') return 0;
  const a = TUNING.shield.arc;
  return (1 / a.radius) * (1 - Math.exp(-travel / a.entryDistance));
}

/** 向前积分一小步（不提交），调用方负责碰撞检测后再提交。 */
export function advanceShield(s: ShieldFlight, mode: ShieldFlightMode, dt: number): ShieldStepResult {
  const heading = Math.atan2(s.dirZ, s.dirX);
  const turn = s.turnSide * shieldCurvature(mode, s.travel) * s.speed * dt;
  const mid = heading + turn * 0.5;
  const nh = heading + turn;
  const step = s.speed * dt;
  return {
    nx: s.x + Math.cos(mid) * step,
    nz: s.z + Math.sin(mid) * step,
    ny: s.y - shieldCfg(mode).descent * dt,
    ndx: Math.cos(nh),
    ndz: Math.sin(nh),
  };
}

export function commitShieldStep(s: ShieldFlight, r: ShieldStepResult, dt: number): void {
  s.travel += Math.hypot(r.nx - s.x, r.nz - s.z);
  s.x = r.nx;
  s.z = r.nz;
  s.y = r.ny;
  s.dirX = r.ndx;
  s.dirZ = r.ndz;
  void dt;
}

export function canShieldBounce(s: ShieldFlight, mode: ShieldFlightMode): boolean {
  const b = shieldCfg(mode).bounce;
  return s.speed >= b.minSpeed && s.y >= b.minHeight && s.bounceCount < b.max;
}

/** 折射反弹：沿法线反射，同时损失速度与高度。 */
export function bounceShieldFlight(s: ShieldFlight, mode: ShieldFlightMode, nx: number, nz: number): void {
  const b = shieldCfg(mode).bounce;
  const len = Math.hypot(nx, nz) || 1;
  const ux = nx / len;
  const uz = nz / len;
  const dot = s.dirX * ux + s.dirZ * uz;
  let rx = s.dirX - 2 * dot * ux;
  let rz = s.dirZ - 2 * dot * uz;
  const rl = Math.hypot(rx, rz) || 1;
  rx /= rl;
  rz /= rl;
  s.dirX = rx;
  s.dirZ = rz;
  s.speed *= b.speedKeep;
  s.y = Math.max(TUNING.shield.flight.groundHeight + 0.05, s.y * b.heightKeep);
  s.bounceCount += 1;
  // 稍微推离障碍，避免下一步又立刻判定为撞击。
  s.x += ux * 0.03;
  s.z += uz * 0.03;
}

/** 速度越慢伤害越低。 */
export function shieldDamageRatio(speed: number): number {
  const F = TUNING.shield.flight;
  return Math.min(1, Math.max(F.damageFloor, speed / F.refSpeed));
}

/**
 * 不被任何东西挡住时，弧返转了多少圈（用于文档与测试）。
 * 圈数由出手高度决定：越高，飞得越久，转得越多。
 */
export function shieldFreeLaps(startHeight: number): number {
  const a = TUNING.shield.arc;
  const time = Math.max(0, startHeight - TUNING.shield.flight.groundHeight) / a.descent;
  const distance = a.speed * time;
  const turn = distance / a.radius - (a.entryDistance / a.radius) * (1 - Math.exp(-distance / a.entryDistance));
  return turn / (Math.PI * 2);
}
