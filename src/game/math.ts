export const TAU = Math.PI * 2;

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

export function distance(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(bx - ax, bz - az);
}

export function normalize2(x: number, z: number, fallbackX = 1, fallbackZ = 0): [number, number] {
  const len = Math.hypot(x, z);
  if (len < 1e-6) return [fallbackX, fallbackZ];
  return [x / len, z / len];
}

export function dot2(ax: number, az: number, bx: number, bz: number): number {
  return ax * bx + az * bz;
}

export function reflect2(dx: number, dz: number, nx: number, nz: number): [number, number] {
  const d = dot2(dx, dz, nx, nz);
  return [dx - 2 * d * nx, dz - 2 * d * nz];
}

export function angleBetween(ax: number, az: number, bx: number, bz: number): number {
  const [axn, azn] = normalize2(ax, az, 1, 0);
  const [bxn, bzn] = normalize2(bx, bz, 1, 0);
  return Math.acos(clamp(axn * bxn + azn * bzn, -1, 1));
}

export interface Obstacle {
  x: number;
  z: number;
  hx: number;
  hz: number;
  name?: string;
}

export interface HitNormal {
  t: number;
  nx: number;
  nz: number;
}

export const ARENA_HALF_W = 13.2;
export const ARENA_HALF_D = 8.2;
/** Distance from the centre where each fighter starts. */
export const SPAWN_X = 8.8;

export const OBSTACLES: Obstacle[] = [
  { x: -7.2, z: -4.7, hx: 0.68, hz: 0.68, name: '西上石灯' },
  { x: 7.2, z: -4.7, hx: 0.68, hz: 0.68, name: '东上石灯' },
  { x: -7.2, z: 4.7, hx: 0.68, hz: 0.68, name: '西下石灯' },
  { x: 7.2, z: 4.7, hx: 0.68, hz: 0.68, name: '东下石灯' },
];

export function resolveCircleAgainstObstacle(
  x: number,
  z: number,
  radius: number,
  obs: Obstacle,
): { x: number; z: number; hit: boolean } {
  const closestX = clamp(x, obs.x - obs.hx, obs.x + obs.hx);
  const closestZ = clamp(z, obs.z - obs.hz, obs.z + obs.hz);
  let dx = x - closestX;
  let dz = z - closestZ;
  const d = Math.hypot(dx, dz);
  if (d >= radius) return { x, z, hit: false };
  if (d > 1e-6) {
    const push = radius - d;
    return { x: x + (dx / d) * push, z: z + (dz / d) * push, hit: true };
  }
  // Center is inside the rectangle: push along the axis with the smallest penetration.
  const penX = Math.min(x - (obs.x - obs.hx), obs.x + obs.hx - x);
  const penZ = Math.min(z - (obs.z - obs.hz), obs.z + obs.hz - z);
  if (penX < penZ) {
    dx = x < obs.x ? -1 : 1;
    return { x: obs.x + (obs.hx + radius) * (x < obs.x ? -1 : 1), z, hit: true };
  }
  return { x, z: obs.z + (obs.hz + radius) * (z < obs.z ? -1 : 1), hit: true };
}

export function constrainFighter(x: number, z: number, radius: number): { x: number; z: number } {
  let px = clamp(x, -ARENA_HALF_W + radius, ARENA_HALF_W - radius);
  let pz = clamp(z, -ARENA_HALF_D + radius, ARENA_HALF_D - radius);
  for (const obs of OBSTACLES) {
    const r = resolveCircleAgainstObstacle(px, pz, radius, obs);
    px = r.x;
    pz = r.z;
  }
  px = clamp(px, -ARENA_HALF_W + radius, ARENA_HALF_W - radius);
  pz = clamp(pz, -ARENA_HALF_D + radius, ARENA_HALF_D - radius);
  return { x: px, z: pz };
}

function segmentAabb(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
): HitNormal | null {
  const dx = x2 - x1;
  const dz = z2 - z1;
  let tmin = 0;
  let tmax = 1;
  let normalX = 0;
  let normalZ = 0;

  if (Math.abs(dx) < 1e-9) {
    if (x1 < minX || x1 > maxX) return null;
  } else {
    let t1 = (minX - x1) / dx;
    let t2 = (maxX - x1) / dx;
    let nx = -1;
    if (t1 > t2) {
      [t1, t2] = [t2, t1];
      nx = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      normalX = nx;
      normalZ = 0;
    }
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  if (Math.abs(dz) < 1e-9) {
    if (z1 < minZ || z1 > maxZ) return null;
  } else {
    let t1 = (minZ - z1) / dz;
    let t2 = (maxZ - z1) / dz;
    let nz = -1;
    if (t1 > t2) {
      [t1, t2] = [t2, t1];
      nz = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      normalX = 0;
      normalZ = nz;
    }
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  if (tmin < 0 || tmin > 1) return null;
  return { t: tmin, nx: normalX, nz: normalZ };
}

/** Segment from (x1,z1) to (x2,z2) against all pillars, expanded by radius. */
export function segmentObstacleHit(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  radius = 0,
): (HitNormal & { obstacle: Obstacle }) | null {
  let best: (HitNormal & { obstacle: Obstacle }) | null = null;
  for (const obs of OBSTACLES) {
    const hit = segmentAabb(
      x1,
      z1,
      x2,
      z2,
      obs.x - obs.hx - radius,
      obs.x + obs.hx + radius,
      obs.z - obs.hz - radius,
      obs.z + obs.hz + radius,
    );
    if (hit && (!best || hit.t < best.t)) {
      best = { ...hit, obstacle: obs };
    }
  }
  return best;
}

/** Segment against the four arena walls. Returns an inward-pointing normal. */
export function segmentArenaHit(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  radius = 0,
): HitNormal | null {
  const dx = x2 - x1;
  const dz = z2 - z1;
  let best: HitNormal | null = null;
  const consider = (t: number, nx: number, nz: number) => {
    if (t >= 0 && t <= 1 && (!best || t < best.t)) best = { t, nx, nz };
  };
  const hw = ARENA_HALF_W - radius;
  const hd = ARENA_HALF_D - radius;
  if (dx > 1e-9) consider((hw - x1) / dx, -1, 0);
  if (dx < -1e-9) consider((-hw - x1) / dx, 1, 0);
  if (dz > 1e-9) consider((hd - z1) / dz, 0, -1);
  if (dz < -1e-9) consider((-hd - z1) / dz, 0, 1);
  return best;
}

export function segmentAnyHit(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  radius = 0,
): (HitNormal & { kind: 'wall' | 'pillar'; obstacle?: Obstacle }) | null {
  const wall = segmentArenaHit(x1, z1, x2, z2, radius);
  const pillar = segmentObstacleHit(x1, z1, x2, z2, radius);
  if (wall && pillar) {
    return wall.t <= pillar.t
      ? { ...wall, kind: 'wall' }
      : { ...pillar, kind: 'pillar' };
  }
  if (wall) return { ...wall, kind: 'wall' };
  if (pillar) return { ...pillar, kind: 'pillar' };
  return null;
}

/** True when something solid blocks the straight line between two points. */
export function lineBlocked(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  radius = 0.12,
): boolean {
  return segmentAnyHit(x1, z1, x2, z2, radius) !== null;
}

export function segmentCircleHit(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  cx: number,
  cz: number,
  radius: number,
): { t: number; x: number; z: number } | null {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const fx = x1 - cx;
  const fz = z1 - cz;
  const a = dx * dx + dz * dz;
  if (a < 1e-9) return null;
  const b = 2 * (fx * dx + fz * dz);
  const c = fx * fx + fz * fz - radius * radius;
  if (c <= 0) return { t: 0, x: x1, z: z1 };
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const root = Math.sqrt(disc);
  const t = (-b - root) / (2 * a);
  if (t < 0 || t > 1) return null;
  return { t, x: x1 + dx * t, z: z1 + dz * t };
}

export function rotateTowards(
  currentX: number,
  currentZ: number,
  targetX: number,
  targetZ: number,
  maxRadians: number,
): [number, number] {
  const currentAngle = Math.atan2(currentX, currentZ);
  const targetAngle = Math.atan2(targetX, targetZ);
  let delta = targetAngle - currentAngle;
  while (delta > Math.PI) delta -= TAU;
  while (delta < -Math.PI) delta += TAU;
  const step = clamp(delta, -maxRadians, maxRadians);
  const angle = currentAngle + step;
  return [Math.sin(angle), Math.cos(angle)];
}

export function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}
