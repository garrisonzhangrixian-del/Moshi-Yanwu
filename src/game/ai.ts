import {
  ARENA_HALF_D,
  ARENA_HALF_W,
  OBSTACLES,
  clamp,
  constrainFighter,
  distance,
  lineBlocked,
  normalize2,
  type HitNormal,
} from './math';
import {
  WEAPON_DEFS,
  attackModeCount,
  attackModeDef,
  attackPhase,
  maxThrowRange,
  type AttackDef,
  type WeaponId,
} from './weapons';
import {
  DODGE_COST,
  MAX_STUCK_KNIVES,
  emptyControl,
  type Difficulty,
  type Fighter,
  type FighterControl,
  type Pickup,
} from './types';
import type { Sim } from './sim';

export interface AIParams {
  thinkInterval: number;
  aimError: number;
  dodgeChance: number;
  guardChance: number;
  throwChance: number;
  lead: number;
  prepMin: number;
  prepMax: number;
  /** 看到威胁之后多久才开始反应（秒）。 */
  reaction: number;
  /** 瞄准 / 面向的最大转速（弧度/秒）：低 = 容易被绕后、被骗。 */
  turnRate: number;
  /** 自己出手结束后，后撤休整的概率与时长（给玩家反击空间）。 */
  retreatChance: number;
  retreatTime: number;
  /** 满足进攻条件时，实际出手的意愿。 */
  willing: number;
  /** 能否用任意武器格挡。 */
  guardAny: boolean;
  /** 抓玩家空窗（收招、硬直）发起压制的概率。 */
  exploit: number;
  /** 各姿态权重：逼近 / 绕圈 / 诱敌 / 游走。 */
  stanceWeights: [number, number, number, number];
}

export const AI_PARAMS: Record<Difficulty, AIParams> = {
  easy: {
    thinkInterval: 0.28,
    aimError: 0.46,
    dodgeChance: 0.34,
    guardChance: 0.48,
    throwChance: 0.35,
    lead: 0.04,
    prepMin: 0.2,
    prepMax: 0.38,
    reaction: 0.34,
    turnRate: 2.1,
    retreatChance: 0.8,
    retreatTime: 0.95,
    willing: 0.45,
    guardAny: false,
    exploit: 0.08,
    stanceWeights: [2.4, 1.6, 0.8, 1.6],
  },
  normal: {
    thinkInterval: 0.16,
    aimError: 0.2,
    dodgeChance: 0.64,
    guardChance: 0.82,
    throwChance: 0.6,
    lead: 0.15,
    prepMin: 0.14,
    prepMax: 0.28,
    reaction: 0.18,
    turnRate: 4.4,
    retreatChance: 0.55,
    retreatTime: 0.55,
    willing: 0.72,
    guardAny: true,
    exploit: 0.35,
    stanceWeights: [3, 2, 1.6, 0.6],
  },
  hard: {
    thinkInterval: 0.09,
    aimError: 0.07,
    dodgeChance: 0.9,
    guardChance: 0.95,
    throwChance: 0.86,
    lead: 0.24,
    prepMin: 0.1,
    prepMax: 0.2,
    reaction: 0.07,
    turnRate: 9,
    retreatChance: 0.3,
    retreatTime: 0.3,
    willing: 0.94,
    guardAny: true,
    exploit: 0.75,
    stanceWeights: [3.2, 2.2, 2.2, 0.15],
  },
};

interface ThreatInfo {
  active: boolean;
  melee: boolean;
  projectile: boolean;
  guardable: boolean;
  dirX: number;
  dirZ: number;
}

type Stance = 'approach' | 'pressure' | 'circle' | 'bait' | 'retreat' | 'wander';

export class AIController {
  private stance: Stance = 'approach';
  private stanceT = 0.8;
  private wasBusy = false;
  private aimAngle = 0;
  private aimInit = false;
  private attackOk = true;
  private threatSince = -1;
  private strafeDir = 1;
  private wanderDir = 0;
  private baitGuardUntil = 0;
  private params: AIParams = AI_PARAMS.normal;
  private difficulty: Difficulty = 'normal';
  private thinkTimer = 0;
  private aimErrX = 0;
  private aimErrZ = 0;
  private throwPrep = 0;
  private throwWeapon: WeaponId | null = null;
  private throwCooldown = 0;
  private modeCooldown = 0;
  private pullCooldown = 0;
  private time = 0;
  private strafeSeed = Math.random() * 10;
  private lastThreat = false;
  private threatDodge = false;
  private threatGuard = false;
  private threatDodged = false;

  reset(difficulty: Difficulty): void {
    this.difficulty = difficulty;
    this.params = AI_PARAMS[difficulty];
    this.thinkTimer = 0;
    this.aimErrX = 0;
    this.aimErrZ = 0;
    this.throwPrep = 0;
    this.throwWeapon = null;
    this.throwCooldown = 0.3;
    this.modeCooldown = 0.2;
    this.pullCooldown = 0.6;
    this.time = 0;
    this.strafeSeed = Math.random() * 10;
    this.lastThreat = false;
    this.threatDodge = false;
    this.threatGuard = false;
    this.threatDodged = false;
    this.stance = 'approach';
    this.stanceT = 0.6 + Math.random() * 0.8;
    this.wasBusy = false;
    this.aimInit = false;
    this.attackOk = true;
    this.threatSince = -1;
    this.strafeDir = Math.random() < 0.5 ? 1 : -1;
    this.baitGuardUntil = 0;
  }

  update(dt: number, sim: Sim): FighterControl {
    this.time += dt;
    this.thinkTimer -= dt;
    this.throwCooldown = Math.max(0, this.throwCooldown - dt);
    this.modeCooldown = Math.max(0, this.modeCooldown - dt);
    this.pullCooldown = Math.max(0, this.pullCooldown - dt);

    let freshThink = false;
    if (this.thinkTimer <= 0) {
      freshThink = true;
      this.thinkTimer = this.params.thinkInterval * (0.82 + Math.random() * 0.36);
      this.aimErrX = (Math.random() * 2 - 1) * this.params.aimError;
      this.aimErrZ = (Math.random() * 2 - 1) * this.params.aimError;
    }

    const ctrl = emptyControl();
    const own = sim.fighters[1];
    const enemy = sim.fighters[0];

    if (!own.alive || sim.state.phase !== 'active') {
      this.throwPrep = 0;
      this.throwWeapon = null;
      this.lastThreat = false;
      this.threatDodge = false;
      this.threatGuard = false;
      this.threatDodged = false;
      return ctrl;
    }

    const dist = distance(own.x, own.z, enemy.x, enemy.z);
    this.updateStance(dt, own, enemy, dist, freshThink);

    const aimX = enemy.x + enemy.velocityX * this.params.lead + this.aimErrX;
    const aimZ = enemy.z + enemy.velocityZ * this.params.lead + this.aimErrZ;
    this.setAim(ctrl, own, aimX, aimZ, dt);

    // 盾撞：冲刺期间一直按住攻击键，朝向对手（转向由规则限制得很慢）。
    if (own.charge) {
      ctrl.attackHeld = true;
      return ctrl;
    }

    const threat = this.analyzeThreat(sim, own, enemy, dist);
    this.updateThreatLatch(threat, own);
    if (threat.active && this.threatSince < 0) this.threatSince = this.time;
    if (!threat.active) this.threatSince = -1;
    const noticed = threat.active && this.time - this.threatSince >= this.params.reaction;

    const baitGuard =
      this.params.guardAny &&
      this.stance === 'bait' &&
      own.stamina > 40 &&
      this.time < this.baitGuardUntil &&
      dist < 3.6 &&
      own.weapon !== 'knives';
    const guardNow =
      (noticed &&
        threat.guardable &&
        this.threatGuard &&
        (own.weapon === 'shield' || this.params.guardAny)) ||
      baitGuard;

    let dodgeStarted = false;

    if (!guardNow && noticed && this.threatDodge && !this.threatDodged) {
      const canDodge =
        own.stamina > 1 &&
        !own.attack &&
        !own.dodge &&
        own.pullElapsed === null &&
        own.stunTimer <= 0;
      if (canDodge) {
        const [ddx, ddz] = this.chooseDodgeDirection(sim, own, enemy, threat);
        ctrl.dodgePressed = true;
        ctrl.moveX = ddx;
        ctrl.moveZ = ddz;
        ctrl.guardHeld = false;
        dodgeStarted = true;
        this.threatDodged = true;
        this.throwPrep = 0;
        this.throwWeapon = null;
      }
    }

    if (guardNow) {
      ctrl.guardHeld = true;
      this.throwPrep = 0;
      this.throwWeapon = null;
    }

    if (dodgeStarted) return ctrl;

    // Pulling a knife locks the AI in place.
    if (own.pullElapsed !== null) {
      return ctrl;
    }
    if (own.dodge) {
      return ctrl;
    }

    if (own.attack || own.throwRecover > 0 || own.stunTimer > 0) {
      this.throwPrep = 0;
      this.throwWeapon = null;
      if (!guardNow) ctrl.guardHeld = false;
      else ctrl.guardHeld = true;
      this.applyMovement(sim, own, enemy, ctrl, null);
      return ctrl;
    }

    // Continue an already-started throw windup.
    if (this.throwPrep > 0) {
      if (this.throwWeapon !== own.weapon) {
        this.throwPrep = 0;
        this.throwWeapon = null;
      } else {
        ctrl.throwHeld = true;
        this.throwPrep -= dt;
        if (this.throwPrep <= 0) {
          ctrl.throwHeld = false;
          ctrl.throwReleased = true;
          this.throwPrep = 0;
          this.throwWeapon = null;
        }
        this.applyMovement(sim, own, enemy, ctrl, null);
        return ctrl;
      }
    }

    if (guardNow) {
      ctrl.guardHeld = true;
      this.applyMovement(sim, own, enemy, ctrl, null);
      return ctrl;
    }

    // A shield in flight should be allowed to come home.
    const shieldInFlight = sim.projectiles.some(
      (p) => p.alive && p.ownerIndex === own.index && p.mode === 'shield',
    );

    // Pickups: fetch loose thrown knives or a replacement weapon.
    const pickup = this.findPickup(sim, own, enemy, dist, shieldInFlight);
    const canAct = sim.canStartAction(own);
    if (pickup) {
      const pd = distance(own.x, own.z, pickup.x, pickup.z);
      if (pd <= 0.92 && canAct) ctrl.interactPressed = true;
    }

    // Remove knives when it is safe enough to pay the bleed cost.
    if (
      own.stuckKnives > 0 &&
      this.pullCooldown <= 0 &&
      safeToPull(own, enemy, dist, threat)
    ) {
      ctrl.pullPressed = true;
      this.pullCooldown = 1.05;
      this.applyMovement(sim, own, enemy, ctrl, null);
      return ctrl;
    }

    const desiredMode = this.desiredAttackMode(own, enemy, dist);
    const modeCount = attackModeCount(WEAPON_DEFS[own.weapon]);
    if (modeCount > 1 && canAct && own.attackModeIndex !== desiredMode && this.modeCooldown <= 0) {
      ctrl.modePressed = true;
      this.modeCooldown = 0.2;
    }
    const meleeDef = this.meleeDefFor(own, desiredMode);
    const clearSwing = meleeDef ? !lineBlocked(own.x, own.z, enemy.x, enemy.z, 0.08) : false;

    // Unarmed push as self-defence while fetching.
    if (pickup && meleeDef && clearSwing && dist <= meleeDef.reach + 0.1 && canAct) {
      ctrl.attackHeld = true;
    }

    // Start a throw windup.
    if (
      !guardNow &&
      !pickup &&
      freshThink &&
      this.throwCooldown <= 0 &&
      !threat.active &&
      canAct &&
      this.shouldThrow(own, enemy, dist)
    ) {
      const td = WEAPON_DEFS[own.weapon].throwDef;
      if (td) {
        this.throwPrep = this.params.prepMin + Math.random() * (this.params.prepMax - this.params.prepMin);
        this.throwWeapon = own.weapon;
        this.throwCooldown = own.weapon === 'knives' ? 0.3 : 1.0;
        ctrl.throwHeld = true;
        this.applyMovement(sim, own, enemy, ctrl, null);
        return ctrl;
      }
    }

    // Melee: use the currently desired stance and only swing with line of sight.
    if (
      canAct &&
      !pickup &&
      meleeDef &&
      clearSwing &&
      this.attackOk &&
      dist <= meleeDef.reach + 0.2 &&
      dist > 0.2
    ) {
      ctrl.attackHeld = true;
    }

    this.applyMovement(sim, own, enemy, ctrl, pickup);
    return ctrl;
  }

  private analyzeThreat(sim: Sim, own: Fighter, enemy: Fighter, dist: number): ThreatInfo {
    const info: ThreatInfo = {
      active: false,
      melee: false,
      projectile: false,
      guardable: false,
      dirX: 0,
      dirZ: 1,
    };

    const [ex, ez] = normalize2(own.x - enemy.x, own.z - enemy.z, enemy.facingX, enemy.facingZ);

    if (enemy.attack) {
      const phase = attackPhase(enemy.attack.def, enemy.attack.elapsed);
      if (phase === 'windup' || phase === 'active') {
        if (dist <= enemy.attack.def.reach + 1.0) {
          info.melee = true;
          info.dirX = ex;
          info.dirZ = ez;
        }
      }
    }

    for (const p of sim.projectiles) {
      if (!p.alive || p.ownerIndex === own.index) continue;
      let vx = 0;
      let vz = 0;
      if (p.mode === 'shield') {
        vx = p.dirX * p.speed;
        vz = p.dirZ * p.speed;
      } else {
        const speed = p.v0h * (p.tau / (p.age + p.tau));
        vx = p.dirX * speed;
        vz = p.dirZ * speed;
      }
      const vlen2 = vx * vx + vz * vz;
      if (vlen2 < 0.01) continue;
      const rx = own.x - p.x;
      const rz = own.z - p.z;
      const t = (rx * vx + rz * vz) / vlen2;
      if (t < 0 || t > 0.8) continue;
      const closestX = p.x + vx * t;
      const closestZ = p.z + vz * t;
      const closest = distance(closestX, closestZ, own.x, own.z);
      if (closest <= 1.0 + own.radius) {
        info.projectile = true;
        const [vxn, vzn] = normalize2(vx, vz, ex, ez);
        if (!info.melee) {
          info.dirX = vxn;
          info.dirZ = vzn;
        }
      }
    }

    info.guardable = info.melee || info.projectile;
    info.active = info.melee || info.projectile;
    return info;
  }

  /** 平滑转向的瞄准：AI 不会瞬间转到玩家身上；后撤 / 游走时可以不看玩家。 */
  private setAim(ctrl: FighterControl, own: Fighter, tx: number, tz: number, dt: number): void {
    let want = Math.atan2(tz - own.z, tx - own.x);
    if (this.stance === 'wander' || (this.stance === 'retreat' && this.difficulty !== 'hard')) {
      want = this.wanderDir;
    }
    if (!this.aimInit) {
      this.aimAngle = want;
      this.aimInit = true;
    }
    let diff = want - this.aimAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const maxTurn = this.params.turnRate * dt;
    this.aimAngle += clamp(diff, -maxTurn, maxTurn);
    ctrl.aimX = own.x + Math.cos(this.aimAngle) * 6;
    ctrl.aimZ = own.z + Math.sin(this.aimAngle) * 6;
  }

  private setStance(next: Stance, duration: number): void {
    this.stance = next;
    this.stanceT = duration;
    if (next === 'circle') this.strafeDir = Math.random() < 0.5 ? 1 : -1;
    if (next === 'bait') this.baitGuardUntil = this.time + duration * (0.5 + Math.random() * 0.4);
  }

  /** 博弈节奏：试探、绕圈、诱敌、后撤、游走，而不是一直贴着玩家。 */
  private updateStance(dt: number, own: Fighter, enemy: Fighter, dist: number, freshThink: boolean): void {
    const P = this.params;
    this.stanceT -= dt;
    const busy = !!own.attack || own.throwRecover > 0 || !!own.charge;
    if (this.wasBusy && !busy && own.stunTimer <= 0 && Math.random() < P.retreatChance) {
      this.setStance('retreat', P.retreatTime * (0.7 + Math.random() * 0.6));
    }
    this.wasBusy = busy;

    const enemyOpen =
      enemy.stunTimer > 0.05 ||
      (!!enemy.attack && attackPhase(enemy.attack.def, enemy.attack.elapsed) === 'recovery') ||
      enemy.throwRecover > 0.05;
    if (freshThink && enemyOpen && dist < 3.6 && this.stance !== 'pressure' && Math.random() < P.exploit) {
      this.setStance('pressure', 0.9 + Math.random() * 0.5);
    }

    if (this.stanceT <= 0) {
      const w = P.stanceWeights;
      const total = w[0] + w[1] + w[2] + w[3];
      let r = Math.random() * total;
      const picks: Stance[] = ['approach', 'circle', 'bait', 'wander'];
      let chosen: Stance = 'approach';
      for (let i = 0; i < 4; i++) {
        r -= w[i];
        if (r <= 0) {
          chosen = picks[i];
          break;
        }
      }
      const dur = chosen === 'wander' ? 0.7 + Math.random() * 0.9 : 0.9 + Math.random() * 1.6;
      this.setStance(chosen, dur);
      if (chosen === 'wander') this.wanderDir = Math.random() * Math.PI * 2;
    }

    if (freshThink) {
      const w = P.willing;
      if (this.stance === 'approach' || this.stance === 'pressure') this.attackOk = Math.random() < w;
      else if (this.stance === 'circle') this.attackOk = Math.random() < w * 0.3;
      else if (this.stance === 'bait') this.attackOk = enemyOpen ? Math.random() < w : Math.random() < w * 0.08;
      else this.attackOk = false;
    }
  }

  private updateThreatLatch(threat: ThreatInfo, own: Fighter): void {
    if (threat.active) {
      if (!this.lastThreat) {
        this.threatDodge = false;
        this.threatGuard = false;
        this.threatDodged = false;
        const canGuard = (own.weapon === 'shield' || this.params.guardAny) && threat.guardable;
        if (canGuard && Math.random() < this.params.guardChance) {
          this.threatGuard = true;
        } else if (Math.random() < this.params.dodgeChance) {
          this.threatDodge = true;
        } else if (canGuard) {
          this.threatGuard = true;
        }
      }
      this.lastThreat = true;
    } else {
      this.lastThreat = false;
      this.threatDodge = false;
      this.threatGuard = false;
      this.threatDodged = false;
    }
  }

  private chooseDodgeDirection(
    sim: Sim,
    own: Fighter,
    enemy: Fighter,
    threat: ThreatInfo,
  ): [number, number] {
    const awayX = -threat.dirX;
    const awayZ = -threat.dirZ;
    const perpAX = -threat.dirZ;
    const perpAZ = threat.dirX;
    const perpBX = threat.dirZ;
    const perpBZ = -threat.dirX;
    const candidates: [number, number][] = [
      [perpAX, perpAZ],
      [perpBX, perpBZ],
      [awayX, awayZ],
      [perpAX * 0.7 + awayX * 0.7, perpAZ * 0.7 + awayZ * 0.7],
      [perpBX * 0.7 + awayX * 0.7, perpBZ * 0.7 + awayZ * 0.7],
    ];

    let best: [number, number] = [perpAX, perpAZ];
    let bestScore = -Infinity;
    for (const c of candidates) {
      const [dx, dz] = normalize2(c[0], c[1], awayX, awayZ);
      const test = constrainFighter(own.x + dx * 3.0, own.z + dz * 3.0, own.radius);
      let score = distance(own.x, own.z, test.x, test.z) * 1.4;
      score += distance(test.x, test.z, enemy.x, enemy.z) * 0.25;
      score += (dx * awayX + dz * awayZ) * 0.5;
      if (score > bestScore) {
        bestScore = score;
        best = [dx, dz];
      }
    }
    return best;
  }

  private meleeDefFor(own: Fighter, modeIndex: number): AttackDef | null {
    if (own.weapon === 'none' || (own.weapon === 'knives' && own.ammo <= 0)) {
      return WEAPON_DEFS.none.melee;
    }
    const def = WEAPON_DEFS[own.weapon];
    return attackModeDef(def, Math.max(0, Math.min(attackModeCount(def) - 1, modeIndex)));
  }

  private desiredAttackMode(own: Fighter, enemy: Fighter, dist: number): number {
    const def = WEAPON_DEFS[own.weapon];
    if (attackModeCount(def) <= 1) return 0;
    switch (own.weapon) {
      case 'spear':
        return dist <= 2.6 ? 1 : 0;
      case 'rope':
        return dist >= 2.55 && dist <= 6.2 ? 1 : 0;
      case 'katana':
        return dist > 1.9 ? 1 : 0;
      case 'dagger':
        return dist > 1.25 ? 1 : 0;
      case 'shield':
        return dist > 1.35 && !own.guarding ? 1 : 0;
      case 'knives':
        return dist > 1.25 ? 1 : 0;
      default:
        return 0;
    }
  }

  private shouldThrow(own: Fighter, enemy: Fighter, dist: number): boolean {
    const wdef = WEAPON_DEFS[own.weapon];
    const td = wdef.throwDef;
    if (!td) return false;
    if (own.weapon === 'rope') {
      if (dist < 2.5 || dist > 5.45) return false;
    } else {
      const range = maxThrowRange(own.weapon);
      const minByWeapon: Record<string, [number, number]> = {
        katana: [3.0, 6.1],
        spear: [3.9, 8.9],
        dagger: [2.2, 4.15],
        shield: [3.5, 6.55],
        knives: [1.8, 7.4],
      };
      const bounds = minByWeapon[own.weapon];
      if (!bounds) return false;
      if (dist < bounds[0] || dist > Math.min(bounds[1], range + 0.1)) return false;
    }
    if (own.weapon === 'knives' && own.ammo <= 0) return false;
    if (enemy.stunTimer <= 0 && lineBlocked(own.x, own.z, enemy.x, enemy.z, 0.12)) return false;

    const weaponChance: Record<string, number> = {
      katana: 0.55,
      spear: 0.5,
      dagger: 0.55,
      shield: 0.32,
      rope: 0.58,
      knives: 0.9,
    };
    let chance = this.params.throwChance * (weaponChance[own.weapon] ?? 0.4);
    if (enemy.stunTimer > 0.15) chance *= 1.25;
    if (enemy.attack) {
      const phase = attackPhase(enemy.attack.def, enemy.attack.elapsed);
      if (phase === 'recovery') chance *= 1.35;
      else chance *= 0.4;
    }
    if (own.weapon !== 'knives' && dist < 2.3) chance *= 0.25;
    if (own.weapon === 'shield' && threatIsClose(enemy, own)) chance *= 0.35;
    return Math.random() < clamp(chance, 0, 0.96);
  }

  private findPickup(
    sim: Sim,
    own: Fighter,
    enemy: Fighter,
    distToEnemy: number,
    shieldInFlight: boolean,
  ): Pickup | null {
    if (shieldInFlight) return null;
    const ownShieldInFlight = shieldInFlight;
    if (ownShieldInFlight) return null;
    if (own.weapon === 'knives') {
      if (own.ammo >= 5) return null;
      let best: Pickup | null = null;
      let bestD = Infinity;
      for (const p of sim.pickups) {
        if (p.weapon !== 'knives') continue;
        const d = distance(own.x, own.z, p.x, p.z);
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      }
      if (!best) return null;
      const urgent = own.ammo === 0 || (own.ammo <= 2 && bestD < 4.2);
      const safe = distToEnemy > 2.8 && bestD < 2.6;
      if (urgent || safe) return best;
      return null;
    }
    if (own.weapon === 'none') {
      let best: Pickup | null = null;
      let bestD = Infinity;
      for (const p of sim.pickups) {
        if (p.weapon === 'knives' || p.weapon === 'none') continue;
        const d = distance(own.x, own.z, p.x, p.z);
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      }
      return best;
    }
    return null;
  }

  private applyMovement(
    sim: Sim,
    own: Fighter,
    enemy: Fighter,
    ctrl: FighterControl,
    pickup: Pickup | null,
  ): void {
    if (own.dodge || own.pullElapsed !== null) return;

    let dx = 0;
    let dz = 0;

    if (pickup) {
      const tx = pickup.x - own.x;
      const tz = pickup.z - own.z;
      const pd = Math.hypot(tx, tz);
      if (pd > 0.6) {
        const [ux, uz] = normalize2(tx, tz, 0, 1);
        dx = ux;
        dz = uz;
      }
    } else {
      const dxE = enemy.x - own.x;
      const dzE = enemy.z - own.z;
      const dist = Math.hypot(dxE, dzE);
      const [ux, uz] = normalize2(dxE, dzE, 0, 1);
      let ideal = 1.9;
      if (own.weapon === 'none') ideal = 1.0;
      else if (own.weapon === 'katana') ideal = 1.85;
      else if (own.weapon === 'spear') ideal = dist <= 2.3 ? 2.45 : 3.0;
      else if (own.weapon === 'dagger') ideal = 1.05;
      else if (own.weapon === 'shield') ideal = 1.15;
      else if (own.weapon === 'rope') {
        ideal = this.desiredAttackMode(own, enemy, dist) === 1 ? 4.2 : 2.25;
      } else if (own.weapon === 'knives') {
        ideal = own.ammo > 0 ? 4.1 : 1.0;
      }

      if (own.weapon === 'shield' && own.guarding) ideal = 1.85;

      const shieldInFlightNow = sim.projectiles.some(
        (p) => p.alive && p.ownerIndex === own.index && p.mode === 'shield',
      );
      if (shieldInFlightNow) ideal = 3.0;

      if (this.stance === 'circle') ideal += 1.0;
      else if (this.stance === 'bait') ideal += 1.7;
      else if (this.stance === 'retreat') ideal += 3.2;

      let radial = 0;
      if (dist > ideal + 0.32) radial = clamp((dist - ideal) / 1.55, 0.25, 1);
      else if (dist < ideal - 0.32) radial = -clamp((ideal - dist) / 1.25, 0.25, 1);
      if (this.stance === 'retreat') radial = -1;

      let strafe = Math.sin(this.time * 1.05 + this.strafeSeed) * 0.42;
      if (this.stance === 'circle') strafe = this.strafeDir * 0.95;
      else if (this.stance === 'bait') strafe *= 0.25;
      if (this.stance === 'wander') {
        radial = 0;
        strafe = 0;
        dx = Math.cos(this.wanderDir) * 0.8;
        dz = Math.sin(this.wanderDir) * 0.8;
      }
      if (this.stance !== 'wander') {
        dx = ux * radial - uz * strafe;
        dz = uz * radial + ux * strafe;
      }

      // If we are not guarding, back away a little from a telegraphed attack.
      if (this.lastThreat && this.threatDodge && own.weapon !== 'shield') {
        dx -= ux * 0.42;
        dz -= uz * 0.42;
      }
    }

    // Avoid pillars; the push is computed from the nearest point on the box.
    for (const obs of OBSTACLES) {
      const cx = clamp(own.x, obs.x - obs.hx, obs.x + obs.hx);
      const cz = clamp(own.z, obs.z - obs.hz, obs.z + obs.hz);
      let ox = own.x - cx;
      let oz = own.z - cz;
      let od = Math.hypot(ox, oz);
      if (od < 1.05) {
        if (od < 0.02) {
          ox = own.x - obs.x;
          oz = own.z - obs.z;
          od = Math.hypot(ox, oz) || 1;
        }
        const push = (1.05 - od) / 1.05;
        dx += (ox / od) * push * 2.4;
        dz += (oz / od) * push * 2.4;
      }
    }

    // Keep away from the arena edges.
    const margin = 1.05;
    if (own.x > ARENA_HALF_W - margin) dx -= (own.x - (ARENA_HALF_W - margin)) * 2.2;
    if (own.x < -ARENA_HALF_W + margin) dx += (-ARENA_HALF_W + margin - own.x) * 2.2;
    if (own.z > ARENA_HALF_D - margin) dz -= (own.z - (ARENA_HALF_D - margin)) * 2.2;
    if (own.z < -ARENA_HALF_D + margin) dz += (-ARENA_HALF_D + margin - own.z) * 2.2;

    const len = Math.hypot(dx, dz);
    if (len > 0.001) {
      const scale = len > 1 ? 1 / len : 1;
      ctrl.moveX = dx * scale;
      ctrl.moveZ = dz * scale;
    }
  }
}

function safeToPull(
  own: Fighter,
  enemy: Fighter,
  dist: number,
  threat: ThreatInfo,
): boolean {
  if (own.hp <= 8) return false;
  if (own.bleedStacks.length >= 2) return false;
  if (own.weapon === 'knives' && own.ammo === 0 && own.stuckKnives >= 3 && dist > 2.2) {
    // Still pull out in this case; otherwise the knife fighter is nearly immobile.
  }
  if (threat.active) return false;
  if (dist < 2.7 && enemy.stunTimer < 0.35) return false;
  return true;
}

function threatIsClose(enemy: Fighter, own: Fighter): boolean {
  if (!enemy.attack) return false;
  return distance(enemy.x, enemy.z, own.x, own.z) < enemy.attack.def.reach + 0.6;
}
