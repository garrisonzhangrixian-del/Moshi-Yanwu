import {
  ARENA_HALF_D,
  ARENA_HALF_W,
  OBSTACLES,
  SPAWN_X,
  clamp,
  constrainFighter,
  distance,
  lerp,
  normalize2,
  reflect2,
  rotateTowards,
  segmentAnyHit,
  segmentCircleHit,
  TAU,
} from './math';
import { attackHitSegments, attackTipSpeed, effectiveReachDef, exhaustedAttackDef, weaponTipOffset } from './combat';
import { TUNING, guardTuning, isExhausted } from './tuning';
import {
  type ShieldFlight,
  advanceShield,
  bounceShieldFlight,
  canShieldBounce,
  commitShieldStep,
  shieldDamageRatio,
  shieldLaunchSpeed,
} from './shieldFlight';
import {
  BASE_MOVE_SPEED,
  DAMAGE_FLOOR,
  GRAVITY,
  MAX_KNIVES,
  WEAPON_DEFS,
  WEAPON_ORDER,
  attackModeCount,
  attackModeDef,
  attackPhase,
  attackTotal,
  knifeCarrySpeed,
  type AttackDef,
  type ThrowDef,
  type WeaponId,
} from './weapons';
import {
  BLEED_DPS,
  BLEED_TIME,
  DODGE_COST,
  DODGE_DURATION,
  DODGE_IFRAME_END,
  DODGE_IFRAME_START,
  KNIFE_DODGE_HP,
  KNIFE_KNOCKBACK_HP,
  KNIFE_SLOW_PER_KNIFE,
  MAX_STUCK_KNIVES,
  PULL_TIME,
  ROUND_END_TIME,
  ROUND_INTRO_TIME,
  ROUND_TIME,
  WINS_NEEDED,
  emptyControl,
  type AttackState,
  type Difficulty,
  type DodgeState,
  type Fighter,
  type FighterControl,
  type MatchConfig,
  type MatchState,
  type Pickup,
  type Projectile,
  type SimEvent,
  type ThrowPreview,
  type ThrowPreviewPoint,
} from './types';

const PLAYER_NAMES = ['青岚', '赤霄'];
const ACCENTS = ['#32d6c8', '#ff5a4b'];
const DODGE_DISTANCE = 3.15;
const THROW_ORIGIN_OFFSET = 0.38;
const THROW_ORIGIN_Y = 1.08;
const KNIFE_REGEN_FLOOR = 0.45;
const AUTO_PICKUP_RADIUS = 0.72;
const MANUAL_PICKUP_RADIUS = 1.45;

export type HitResult = 'hit' | 'blocked' | 'ignored';

interface HitOptions {
  incomingX: number;
  incomingZ: number;
  hitStun: number;
  hitstop: number;
  knockback: boolean;
  knockSpeed: number;
  knockTime: number;
  sourceId?: number;
  weapon: WeaponId;
  kind: string;
  interrupt?: boolean;
  /** 近战命中：被格挡时攻击者会被击退并损失体力。 */
  melee?: boolean;
}

type ProjectilePhase = 'outbound' | 'bounce' | 'returning';

interface EndCandidate {
  t: number;
  reason: 'ground' | 'range';
}

export class Sim {
  state: MatchState;
  fighters: [Fighter, Fighter];
  projectiles: Projectile[] = [];
  pickups: Pickup[] = [];
  events: SimEvent[] = [];
  private nextId = 1;

  constructor() {
    this.state = {
      phase: 'menu',
      phaseTime: 0,
      round: 1,
      wins: [0, 0],
      timer: ROUND_TIME,
      roundWinner: null,
      matchWinner: null,
      roundReason: null,
      config: null,
      resolvedOpponent: null,
    };
    this.fighters = [this.makeFighter(0), this.makeFighter(1)];
    this.fighters[0].startWeapon = 'katana';
    this.fighters[1].startWeapon = 'spear';
    this.fighters[0].startAmmo = 0;
    this.fighters[1].startAmmo = 0;
    this.resetRound();
    this.state.phase = 'menu';
    this.state.phaseTime = 0;
    this.state.timer = ROUND_TIME;
    this.events = [];
  }

  private makeFighter(index: 0 | 1): Fighter {
    const x = index === 0 ? -SPAWN_X : SPAWN_X;
    const facingX = index === 0 ? 1 : -1;
    return {
      id: index + 1,
      index,
      name: PLAYER_NAMES[index],
      isAI: index === 1,
      accent: ACCENTS[index],
      accentCss: ACCENTS[index],
      x,
      z: 0,
      radius: 0.42,
      facingX,
      facingZ: 0,
      aimX: -facingX * 4,
      aimZ: 0,
      hp: 100,
      maxHp: 100,
      stamina: TUNING.stamina.max,
      staminaDelay: 0,
      alive: true,
      weapon: 'none',
      ammo: 0,
      startWeapon: 'katana',
      startAmmo: 0,
      shieldMode: 'arc',
      velocityX: 0,
      velocityZ: 0,
      stunTimer: 0,
      hitFlash: 0,
      attackModeIndex: 0,
      attack: null,
      dodge: null,
      pullElapsed: null,
      throwRecover: 0,
      throwHeld: false,
      aimHeld: false,
      guardHeld: false,
      guarding: false,
      guardPhase: 'idle',
      guardTimer: 0,
      guardStartDur: 0,
      blockFlash: 0,
      ropeZone: null,
      ropeEnd: 0,
      ropeStretch: 0,
      charge: null,
      ropeRetract: 0,
      ropePendingX: 0,
      ropePendingZ: 0,
      stuckKnives: 0,
      bleedStacks: [],
      knockVX: 0,
      knockVZ: 0,
      knockTime: 0,
      dodgeTrail: 0,
      bloodFlash: 0,
    };
  }

  // ---------------------------------------------------------------------------
  // Match / round lifecycle
  // ---------------------------------------------------------------------------

  startMatch(config: MatchConfig): void {
    const knifeCount = clamp(Math.round(config.knifeCount), 1, MAX_KNIVES);
    const opponentKnifeCount =
      config.opponentKnifeCount === undefined
        ? undefined
        : clamp(Math.round(config.opponentKnifeCount), 1, MAX_KNIVES);
    const cfg: MatchConfig = { ...config, knifeCount, opponentKnifeCount };
    const opponent: WeaponId =
      cfg.opponentWeapon === 'random'
        ? WEAPON_ORDER[Math.floor(Math.random() * WEAPON_ORDER.length)]
        : cfg.opponentWeapon;
    this.state = {
      phase: 'intro',
      phaseTime: 0,
      round: 1,
      wins: [0, 0],
      timer: ROUND_TIME,
      roundWinner: null,
      matchWinner: null,
      roundReason: null,
      config: cfg,
      resolvedOpponent: opponent,
    };
    const player = this.fighters[0];
    const ai = this.fighters[1];
    player.startWeapon = cfg.playerWeapon;
    player.startAmmo = cfg.playerWeapon === 'knives' ? knifeCount : 0;
    ai.startWeapon = opponent;
    ai.startAmmo =
      opponent === 'knives'
        ? opponentKnifeCount ?? this.aiKnifeCount(cfg.difficulty)
        : 0;
    player.shieldMode = 'arc';
    ai.shieldMode = 'arc';
    this.projectiles = [];
    this.pickups = [];
    this.resetRound();
    this.state.phase = 'intro';
    this.state.phaseTime = 0;
    this.events.push({
      type: 'matchStart',
      playerWeapon: cfg.playerWeapon,
      opponentWeapon: opponent,
      difficulty: cfg.difficulty,
    });
  }

  returnToMenu(): void {
    this.state.phase = 'menu';
    this.state.phaseTime = 0;
    this.state.round = 1;
    this.state.wins = [0, 0];
    this.state.roundWinner = null;
    this.state.matchWinner = null;
    this.state.roundReason = null;
    this.state.config = null;
    this.state.resolvedOpponent = null;
    this.state.timer = ROUND_TIME;
    this.fighters[0].startWeapon = 'katana';
    this.fighters[0].startAmmo = 0;
    this.fighters[1].startWeapon = 'spear';
    this.fighters[1].startAmmo = 0;
    this.fighters[0].shieldMode = 'arc';
    this.fighters[1].shieldMode = 'arc';
    this.projectiles = [];
    this.pickups = [];
    this.resetRound();
    this.state.phase = 'menu';
    this.state.phaseTime = 0;
    this.state.timer = ROUND_TIME;
    this.events = [];
  }

  private aiKnifeCount(difficulty: Difficulty): number {
    if (difficulty === 'easy') return 3;
    if (difficulty === 'normal') return 4;
    return 5;
  }

  private resetRound(): void {
    const f0 = this.fighters[0];
    const f1 = this.fighters[1];
    this.projectiles = [];
    this.pickups = [];
    for (const f of this.fighters) {
      f.x = f.index === 0 ? -SPAWN_X : SPAWN_X;
      f.z = 0;
      f.facingX = f.index === 0 ? 1 : -1;
      f.facingZ = 0;
      f.aimX = f.index === 0 ? -2 : 2;
      f.aimZ = 0;
      f.hp = f.maxHp;
      f.stamina = TUNING.stamina.max;
      f.staminaDelay = 0;
      f.alive = true;
      f.weapon = f.startWeapon;
      f.ammo = f.startAmmo;
      f.attackModeIndex = 0;
      f.velocityX = 0;
      f.velocityZ = 0;
      f.stunTimer = 0;
      f.hitFlash = 0;
      f.attack = null;
      f.dodge = null;
      f.pullElapsed = null;
      f.throwRecover = 0;
      f.throwHeld = false;
      f.aimHeld = false;
      f.guardHeld = false;
      f.guarding = false;
      f.guardPhase = 'idle';
      f.guardTimer = 0;
      f.guardStartDur = 0;
      f.blockFlash = 0;
      f.ropeZone = null;
      f.ropeEnd = 0;
      f.ropeStretch = 0;
      f.charge = null;
      f.ropeRetract = 0;
      f.ropePendingX = 0;
      f.ropePendingZ = 0;
      f.stuckKnives = 0;
      f.bleedStacks = [];
      f.knockVX = 0;
      f.knockVZ = 0;
      f.knockTime = 0;
      f.dodgeTrail = 0;
      f.bloodFlash = 0;
    }
    f0.aimX = -2;
    f0.aimZ = 0;
    f1.aimX = 2;
    f1.aimZ = 0;
    this.state.timer = ROUND_TIME;
    this.state.roundWinner = null;
    this.state.roundReason = null;
    this.state.phaseTime = 0;
    this.events.push({ type: 'roundIntro', round: this.state.round });
  }

  update(dt: number, controls: [FighterControl, FighterControl]): void {
    if (dt <= 0) return;
    this.state.phaseTime += dt;

    if (this.state.phase === 'intro') {
      if (this.state.phaseTime >= ROUND_INTRO_TIME) {
        this.state.phase = 'active';
        this.state.phaseTime = 0;
        this.events.push({ type: 'roundStart', round: this.state.round });
      }
      return;
    }

    if (this.state.phase === 'active') {
      this.state.timer = Math.max(0, this.state.timer - dt);
      const f0 = this.fighters[0];
      const f1 = this.fighters[1];

      this.updateFighter(f0, controls[0] ?? emptyControl(), f1, dt);
      this.updateFighter(f1, controls[1] ?? emptyControl(), f0, dt);
      this.updateProjectiles(dt);
      for (const p of this.pickups) p.age += dt;

      if (!f0.alive || !f1.alive) {
        this.finishRound('ko');
        return;
      }
      if (this.state.timer <= 0) {
        this.finishRound('time');
      }
      return;
    }

    if (this.state.phase === 'roundEnd') {
      if (this.state.phaseTime >= ROUND_END_TIME) {
        if (this.state.wins[0] >= WINS_NEEDED || this.state.wins[1] >= WINS_NEEDED) {
          this.state.matchWinner = this.state.wins[0] > this.state.wins[1] ? 0 : 1;
          this.state.phase = 'matchEnd';
          this.state.phaseTime = 0;
          this.events.push({
            type: 'matchEnd',
            winnerIndex: this.state.matchWinner,
            wins: [...this.state.wins],
          });
        } else {
          this.state.round += 1;
          this.resetRound();
          this.state.phase = 'intro';
          this.state.phaseTime = 0;
        }
      }
    }
  }

  private finishRound(reason: 'ko' | 'time'): void {
    const f0 = this.fighters[0];
    const f1 = this.fighters[1];
    let winner: number | null = null;
    if (reason === 'ko') {
      if (f0.alive && !f1.alive) winner = 0;
      else if (!f0.alive && f1.alive) winner = 1;
    } else if (f0.hp > f1.hp) winner = 0;
    else if (f1.hp > f0.hp) winner = 1;

    this.state.roundWinner = winner;
    this.state.roundReason = reason;
    this.state.phase = 'roundEnd';
    this.state.phaseTime = 0;
    if (winner !== null) this.state.wins[winner] += 1;
    this.events.push({
      type: 'roundEnd',
      winnerIndex: winner,
      draw: winner === null,
      reason,
      wins: [...this.state.wins],
      winnerName: winner === null ? '平分秋色' : this.fighters[winner].name,
    });
  }

  // ---------------------------------------------------------------------------
  // Fighter state
  // ---------------------------------------------------------------------------

  isUnarmed(f: Fighter): boolean {
    return f.weapon === 'none' || (f.weapon === 'knives' && f.ammo <= 0);
  }

  getCarrySpeed(f: Fighter): number {
    if (f.weapon === 'knives') {
      return f.ammo <= 0 ? WEAPON_DEFS.none.carrySpeed : knifeCarrySpeed(f.ammo);
    }
    if (f.weapon === 'none') return WEAPON_DEFS.none.carrySpeed;
    return WEAPON_DEFS[f.weapon].carrySpeed;
  }

  canStartAction(f: Fighter): boolean {
    return (
      this.state.phase === 'active' &&
      f.alive &&
      f.stunTimer <= 0 &&
      f.attack === null &&
      f.dodge === null &&
      f.pullElapsed === null &&
      f.throwRecover <= 0 &&
      f.guardPhase === 'idle' &&
      !f.charge
    );
  }

  isInvulnerable(f: Fighter): boolean {
    return (
      !!f.dodge &&
      f.dodge.elapsed >= f.dodge.iframeStart &&
      f.dodge.elapsed <= f.dodge.iframeEnd
    );
  }

  private aimDir(f: Fighter): [number, number] {
    return normalize2(f.aimX - f.x, f.aimZ - f.z, f.facingX, f.facingZ);
  }

  private faceAim(f: Fighter): void {
    if (distance(f.x, f.z, f.aimX, f.aimZ) < 0.05) return;
    const [dx, dz] = normalize2(f.aimX - f.x, f.aimZ - f.z, f.facingX, f.facingZ);
    f.facingX = dx;
    f.facingZ = dz;
  }

  private phaseMoveFactor(f: Fighter): number {
    if (!f.attack) return 1;
    const def = f.attack.def;
    const phase = attackPhase(def, f.attack.elapsed);
    if (phase === 'windup') return def.moveWindup;
    if (phase === 'active') return def.moveActive;
    if (phase === 'recovery') return def.moveRecovery;
    return 1;
  }

  private updateFighter(f: Fighter, ctrl: FighterControl, opp: Fighter, dt: number): void {
    if (!f.alive) return;
    const prevX = f.x;
    const prevZ = f.z;
    const wasStunned = f.stunTimer > 0;

    f.stunTimer = Math.max(0, f.stunTimer - dt);
    f.hitFlash = Math.max(0, f.hitFlash - dt);
    f.blockFlash = Math.max(0, f.blockFlash - dt);
    f.dodgeTrail = Math.max(0, f.dodgeTrail - dt);
    f.bloodFlash = Math.max(0, f.bloodFlash - dt);
    f.throwRecover = Math.max(0, f.throwRecover - dt);

    f.aimX = ctrl.aimX;
    f.aimZ = ctrl.aimZ;
    f.throwHeld = ctrl.throwHeld;
    f.aimHeld = ctrl.throwHeld;
    if (ctrl.modePressed) this.cycleAttackMode(f);

    if (ctrl.selectAttackMode >= 0) this.selectAttackMode(f, ctrl.selectAttackMode);

    if (f.staminaDelay > 0) {
      f.staminaDelay -= dt;
    } else {
      f.stamina = Math.min(TUNING.stamina.max, f.stamina + TUNING.stamina.regenPerSec * dt);
    }

    // Bleeding damage.
    if (f.bleedStacks.length > 0) {
      let stacks = 0;
      for (let i = f.bleedStacks.length - 1; i >= 0; i--) {
        f.bleedStacks[i].time -= dt;
        if (f.bleedStacks[i].time <= 0) f.bleedStacks.splice(i, 1);
        else stacks += 1;
      }
      if (stacks > 0) {
        f.hp = Math.max(0, f.hp - BLEED_DPS * stacks * dt);
        f.bloodFlash = Math.max(f.bloodFlash, 0.08);
        if (f.hp <= 0) {
          this.killFighter(f, undefined);
          return;
        }
      }
    }

    // Knockback movement.
    if (f.knockTime > 0) {
      f.x += f.knockVX * dt;
      f.z += f.knockVZ * dt;
      f.knockTime -= dt;
      const decay = Math.exp(-3.2 * dt);
      f.knockVX *= decay;
      f.knockVZ *= decay;
      if (f.knockTime <= 0) {
        f.knockTime = 0;
        f.knockVX = 0;
        f.knockVZ = 0;
      }
    }

    // Dodge movement.
    if (f.dodge) {
      f.dodge.elapsed += dt;
      const speed = (DODGE_DISTANCE / f.dodge.duration) * f.dodge.speedMul;
      f.x += f.dodge.dirX * speed * dt;
      f.z += f.dodge.dirZ * speed * dt;
      f.dodgeTrail = 0.18;
      if (f.dodge.elapsed >= f.dodge.duration) f.dodge = null;
    }

    // Ongoing melee attack.
    if (f.attack) this.updateAttack(f, opp, dt);
    if (!(f.attack && f.attack.def.kind === 'lash')) {
      f.ropeStretch = Math.max(0, f.ropeStretch - TUNING.rope.stretch.decayPerSec * dt);
    }

    // Pulling a knife out is a committed action.
    if (f.pullElapsed !== null) {
      f.pullElapsed += dt;
      if (f.pullElapsed >= PULL_TIME) {
        f.pullElapsed = null;
        f.stuckKnives = Math.max(0, f.stuckKnives - 1);
        f.bleedStacks.push({ time: BLEED_TIME });
        this.spawnPickup('knives', 1, f.x + (Math.random() - 0.5) * 0.5, f.z + (Math.random() - 0.5) * 0.5);
        this.events.push({
          type: 'pull',
          x: f.x,
          z: f.z,
          y: 1.35,
          color: f.accent,
          sourceId: f.id,
          remaining: f.stuckKnives,
        });
        if (f.hp <= 0) {
          this.killFighter(f, undefined);
          return;
        }
      }
    }

    // 盾撞（持盾冲刺）。
    if (f.charge) this.updateCharge(f, opp, ctrl, dt);

    // Facing. Attacks lock the direction they started with.
    if (f.charge) {
      f.facingX = f.charge.dirX;
      f.facingZ = f.charge.dirZ;
    } else if (f.attack) {
      f.facingX = f.attack.dirX;
      f.facingZ = f.attack.dirZ;
    } else if (!f.dodge && f.stunTimer <= 0) {
      this.faceAim(f);
    }

    f.guardHeld = ctrl.guardHeld;
    if (ctrl.selectThrowMode >= 0) this.selectThrowMode(f, ctrl.selectThrowMode);
    const canGuard =
      !wasStunned &&
      !f.charge &&
      f.stunTimer <= 0 &&
      !f.attack &&
      !f.dodge &&
      f.pullElapsed === null &&
      f.throwRecover <= 0;

    if (!wasStunned && ctrl.dodgePressed && !f.dodge) {
      this.tryDodge(f, ctrl);
    }
    this.updateGuard(f, canGuard && !f.dodge, dt);

    const usable =
      !wasStunned &&
      f.alive &&
      f.stunTimer <= 0 &&
      !f.attack &&
      !f.charge &&
      !f.dodge &&
      f.pullElapsed === null;

    if (usable && f.guardPhase === 'idle') {
      if (f.throwRecover <= 0) {
        if (ctrl.interactPressed) this.tryPickup(f, MANUAL_PICKUP_RADIUS);
        if (ctrl.pullPressed) this.tryStartPull(f);
        if (f.pullElapsed === null) {
          if (ctrl.specialPressed) this.trySpecial(f);
          if (!f.attack && f.pullElapsed === null && ctrl.attackHeld) {
            this.tryStartAttack(f);
          }
          if (!f.attack && f.pullElapsed === null && ctrl.throwReleased) {
            this.tryThrowOrDeploy(f);
          }
        }
      }
    }

    if (f.attack || f.pullElapsed !== null || f.dodge) this.cancelGuard(f);

    // Movement.
    if (!wasStunned && f.stunTimer <= 0 && f.knockTime <= 0 && !f.dodge && !f.charge && f.pullElapsed === null) {
      const moveLen = Math.hypot(ctrl.moveX, ctrl.moveZ);
      if (moveLen > 1e-4) {
        let mx = ctrl.moveX;
        let mz = ctrl.moveZ;
        if (moveLen > 1) {
          mx /= moveLen;
          mz /= moveLen;
        }
        let speed = BASE_MOVE_SPEED * this.getCarrySpeed(f);
        speed *= 1 - Math.min(MAX_STUCK_KNIVES, f.stuckKnives) * KNIFE_SLOW_PER_KNIFE;
        speed *= this.phaseMoveFactor(f);
        speed *= this.guardMoveFactor(f);
        f.x += mx * speed * dt;
        f.z += mz * speed * dt;
      }
    }

    const fixed = constrainFighter(f.x, f.z, f.radius);
    f.x = fixed.x;
    f.z = fixed.z;

    // QoL: a matching loose weapon is collected automatically when you get close enough.
    if (this.canStartAction(f)) this.tryPickup(f, AUTO_PICKUP_RADIUS);

    if (dt > 0) {
      f.velocityX = (f.x - prevX) / dt;
      f.velocityZ = (f.z - prevZ) / dt;
    }
  }

  /** 消耗体力并重置恢复计时（最后一次消耗后 regenDelay 秒才开始恢复）。 */
  private spendStamina(f: Fighter, amount: number): void {
    if (amount <= 0) return;
    f.stamina = Math.max(0, f.stamina - amount);
    f.staminaDelay = TUNING.stamina.regenDelay;
  }

  private cancelGuard(f: Fighter): void {
    f.guarding = false;
    f.guardHeld = false;
    f.guardPhase = 'idle';
    f.guardTimer = 0;
  }

  private guardMoveFactor(f: Fighter): number {
    const G = TUNING.guard;
    if (f.guardPhase === 'startup') return G.moveStartup;
    if (f.guardPhase === 'active') return G.moveActive;
    if (f.guardPhase === 'release') return G.moveRelease;
    return 1;
  }

  /** 格挡流程：启动 → 生效（长按保持，持续耗体力）→ 停止。 */
  private updateGuard(f: Fighter, allowed: boolean, dt: number): void {
    const G = TUNING.guard;
    if (!allowed) {
      if (f.guardPhase !== 'idle') this.cancelGuard(f);
      return;
    }
    switch (f.guardPhase) {
      case 'idle':
        if (f.guardHeld) {
          f.guardPhase = 'startup';
          f.guardTimer = 0;
          f.guardStartDur = isExhausted(f.stamina) ? TUNING.exhausted.guardStartup : G.startup;
          this.events.push({ type: 'guardStart', x: f.x, z: f.z, sourceId: f.id, color: f.accent, exhausted: f.guardStartDur > G.startup });
        }
        break;
      case 'startup':
        f.guardTimer += dt;
        if (f.guardTimer >= f.guardStartDur) {
          f.guardTimer = 0;
          f.guardPhase = f.guardHeld ? 'active' : 'release';
          if (f.guardHeld) this.events.push({ type: 'guardUp', x: f.x, z: f.z, sourceId: f.id, color: f.accent });
        }
        break;
      case 'active':
        f.guardTimer += dt;
        this.spendStamina(f, G.drainPerSec * guardTuning(f.weapon).drainMul * dt);
        if (!f.guardHeld) {
          f.guardPhase = 'release';
          f.guardTimer = 0;
        }
        break;
      case 'release':
        f.guardTimer += dt;
        if (f.guardTimer >= G.release) {
          f.guardPhase = 'idle';
          f.guardTimer = 0;
        }
        break;
    }
    f.guarding = f.guardPhase === 'active';
  }

  /** 近战攻击被格挡：攻击者被击退、被打断并损失大量体力。 */
  private punishBlockedAttacker(opts: HitOptions, defender: Fighter, penaltyMul: number): void {
    const attacker = this.fighters.find((x) => x.id === opts.sourceId);
    if (!attacker || !attacker.alive || attacker === defender) return;
    const G = TUNING.guard;
    attacker.attack = null;
    this.spendStamina(attacker, G.attackerStaminaPenalty * penaltyMul);
    this.applyKnockback(attacker, -opts.incomingX, -opts.incomingZ, G.attackerKnockSpeed, G.attackerKnockTime, defender.id);
    attacker.stunTimer = Math.max(attacker.stunTimer, G.attackerStun);
    this.events.push({
      type: 'blockRecoil',
      x: attacker.x,
      z: attacker.z,
      y: 1.3,
      color: attacker.accent,
      sourceId: defender.id,
      targetId: attacker.id,
    });
  }

  private selectAttackMode(f: Fighter, index: number): void {
    const def = WEAPON_DEFS[f.weapon];
    const count = attackModeCount(def);
    const next = clamp(Math.round(index), 0, count - 1);
    if (next === f.attackModeIndex) return;
    f.attackModeIndex = next;
    const attack = attackModeDef(def, next);
    this.events.push({ type: 'attackMode', x: f.x, z: f.z, y: 1.7, color: f.accent, sourceId: f.id, label: attack.label, index: next, text: attack.label });
  }

  private updateAttack(f: Fighter, opp: Fighter, dt: number): void {
    const a = f.attack;
    if (!a) return;
    if (a.def.kind === 'lash') {
      // 甩出之后向后跑动，绳子还能继续变长一段。
      const away = -(f.velocityX * a.dirX + f.velocityZ * a.dirZ);
      if (away > 0) {
        const R = TUNING.rope.stretch;
        f.ropeStretch = Math.min(R.max, f.ropeStretch + away * R.gainPerMeter * dt);
      }
      a.reachBonus = Math.max(a.reachBonus, f.ropeStretch);
    }
    const def = effectiveReachDef(a.def, a.reachBonus);
    const previousElapsed = a.elapsed;
    a.elapsed += dt;

    if (!a.swingEmitted && a.elapsed >= def.windup) {
      a.swingEmitted = true;
      this.events.push({
        type: 'swing',
        x: f.x,
        z: f.z,
        color: f.accent,
        sourceId: f.id,
        weapon: f.weapon,
        kind: def.kind,
        reach: def.reach,
        arcDeg: def.arcDeg,
        dirX: a.dirX,
        dirZ: a.dirZ,
        special: a.isSpecial,
      });
    }

    // Contact is measured against the actual swept blade capsule; there is no
    // separate cone hitbox. Only the active part of the swing damages.
    if (opp.alive && !a.hitIds.has(opp.id)) {
      const aimAngle = Math.atan2(a.dirZ, a.dirX);
      const segments = attackHitSegments(def, previousElapsed, a.elapsed, aimAngle, f.x, f.z);
      for (const segment of segments) {
        const contact = segmentCircleHit(
          segment.x1,
          segment.z1,
          segment.x2,
          segment.z2,
          opp.x,
          opp.z,
          opp.radius + def.bladeRadius,
        );
        if (!contact) continue;
        // A pillar or wall between attacker and the contact point blocks the strike.
        if (segmentAnyHit(f.x, f.z, contact.x, contact.z, 0.04)) continue;

        a.hitIds.add(opp.id);
        const [inX, inZ] = normalize2(opp.x - f.x, opp.z - f.z, a.dirX, a.dirZ);
        const result = this.applyHit(opp, def.damage, {
          incomingX: inX,
          incomingZ: inZ,
          hitStun: def.hitStun,
          hitstop: def.hitstop,
          knockback: def.knockback,
          knockSpeed: def.knockbackSpeed,
          knockTime: def.knockbackTime,
          sourceId: f.id,
          weapon: this.isUnarmed(f) ? 'none' : f.weapon,
          kind: def.id,
          interrupt: true,
          melee: true,
        });
        if (result === 'hit') this.applyLargeMotionBleed(opp, a.def);
        break;
      }
    }

    if (f.attack && attackPhase(def, f.attack.elapsed) === 'done') {
      f.attack = null;
    }
  }

  private tryStartCharge(f: Fighter): boolean {
    if (isExhausted(f.stamina)) {
      this.events.push({ type: 'noStamina', x: f.x, z: f.z, color: '#ffd58a', sourceId: f.id, targetId: f.id, reason: 'charge' });
      return false;
    }
    const [dirX, dirZ] = this.aimDir(f);
    f.charge = { elapsed: 0, dirX, dirZ, hit: false };
    f.facingX = dirX;
    f.facingZ = dirZ;
    this.cancelGuard(f);
    this.events.push({ type: 'chargeStart', x: f.x, z: f.z, color: f.accent, sourceId: f.id, dirX, dirZ });
    return true;
  }

  /** 盾撞：持盾向前冲刺；转向很慢，体力消耗很快；撞到对手即结束。 */
  private updateCharge(f: Fighter, opp: Fighter, ctrl: FighterControl, dt: number): void {
    const C = TUNING.shield.charge;
    const ch = f.charge;
    if (!ch) return;
    if (f.weapon !== 'shield' || f.stunTimer > 0) {
      f.charge = null;
      return;
    }
    ch.elapsed += dt;

    // 转向被限制在 turnRate 以内。
    const [ax, az] = this.aimDir(f);
    let cur = Math.atan2(ch.dirZ, ch.dirX);
    let diff = Math.atan2(az, ax) - cur;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    cur += clamp(diff, -C.turnRate * dt, C.turnRate * dt);
    ch.dirX = Math.cos(cur);
    ch.dirZ = Math.sin(cur);

    f.x += ch.dirX * C.speed * dt;
    f.z += ch.dirZ * C.speed * dt;
    this.spendStamina(f, C.staminaPerSec * dt);

    if (opp.alive && !ch.hit) {
      const contact = segmentCircleHit(f.x, f.z, f.x + ch.dirX * C.reach, f.z + ch.dirZ * C.reach, opp.x, opp.z, opp.radius + C.hitRadius);
      if (contact && !segmentAnyHit(f.x, f.z, contact.x, contact.z, 0.04)) {
        ch.hit = true;
        const [inX, inZ] = normalize2(opp.x - f.x, opp.z - f.z, ch.dirX, ch.dirZ);
        this.applyHit(opp, C.damage, {
          incomingX: inX,
          incomingZ: inZ,
          hitStun: C.hitStun,
          hitstop: 0.07,
          knockback: true,
          knockSpeed: C.knockSpeed,
          knockTime: C.knockTime,
          sourceId: f.id,
          weapon: 'shield',
          kind: 'shield_charge',
          interrupt: true,
          melee: true,
        });
      }
    }

    if (ch.hit || (!ctrl.attackHeld && ch.elapsed > 0.2) || isExhausted(f.stamina) || ch.elapsed >= C.maxTime) {
      f.charge = null;
      f.throwRecover = Math.max(f.throwRecover, C.recover);
      this.events.push({ type: 'chargeEnd', x: f.x, z: f.z, color: f.accent, sourceId: f.id, hit: ch.hit });
    }
  }

  private selectThrowMode(f: Fighter, index: number): void {
    if (f.weapon !== 'shield') return;
    const next = index === 1 ? 'ricochet' : 'arc';
    if (next === f.shieldMode) return;
    f.shieldMode = next;
    this.events.push({ type: 'shieldMode', x: f.x, z: f.z, y: 1.7, color: f.accent, sourceId: f.id, mode: next, text: next === 'arc' ? '弧返' : '弹射' });
  }

  /** 大幅度动作（摆幅大、末端快的挥动，或长甩）命中后叠加流血。 */
  private applyLargeMotionBleed(target: Fighter, def: AttackDef): void {
    const cfg = TUNING.bleed.largeMotion;
    if (!cfg.enabled || !target.alive) return;
    const large =
      cfg.alsoKinds.includes(def.kind) || (def.arcDeg >= cfg.minArcDeg && attackTipSpeed(def) >= cfg.minTipSpeed);
    if (!large) return;
    for (let i = 0; i < cfg.stacks && target.bleedStacks.length < cfg.maxStacks; i++) {
      target.bleedStacks.push({ time: BLEED_TIME });
    }
    this.events.push({ type: 'bleedStart', x: target.x, z: target.z, y: 1.1, color: '#b3261e', targetId: target.id, stacks: target.bleedStacks.length });
  }

  private cycleAttackMode(f: Fighter): void {
    const def = WEAPON_DEFS[f.weapon];
    const count = attackModeCount(def);
    if (count <= 1) return;
    const next = (Math.max(0, Math.min(count - 1, Math.round(f.attackModeIndex))) + 1) % count;
    f.attackModeIndex = next;
    const attack = attackModeDef(def, next);
    this.events.push({
      type: 'attackMode',
      x: f.x,
      z: f.z,
      y: 1.7,
      color: f.accent,
      sourceId: f.id,
      label: attack.label,
      index: next,
      text: attack.label,
    });
  }

  private applyHit(target: Fighter, amount: number, opts: HitOptions): HitResult {
    if (!target.alive) return 'ignored';
    if (this.isInvulnerable(target)) return 'ignored';

    if (target.guarding) {
      const gt = guardTuning(target.weapon);
      const facingDot =
        target.facingX * -opts.incomingX + target.facingZ * -opts.incomingZ;
      if (facingDot >= gt.arcDot) {
        const G = TUNING.guard;
        const exhaustedTarget = isExhausted(target.stamina);
        let chip = 0;
        if (exhaustedTarget) {
          // 体力为零：格挡仍然生效，但依旧会受到「来袭伤害 × 20%」。
          chip = amount * TUNING.exhausted.guardChipDamage;
          if (chip > 0) {
            target.hp = Math.max(0, target.hp - chip);
            target.hitFlash = Math.max(target.hitFlash, 0.1);
          }
        } else {
          // 成功格挡：消耗少量体力。
          this.spendStamina(target, (G.blockCostBase + G.blockCostPerDamage * amount) * gt.costMul);
        }
        target.blockFlash = 0.22;
        this.events.push({
          type: 'block',
          x: target.x + opts.incomingX * 0.5,
          z: target.z + opts.incomingZ * 0.5,
          y: 1.25,
          color: target.accent,
          sourceId: opts.sourceId,
          targetId: target.id,
          amount,
          chip,
          exhausted: exhaustedTarget,
          kind: opts.kind,
        });
        if (opts.melee) this.punishBlockedAttacker(opts, target, gt.penaltyMul);
        if (target.hp <= 0) this.killFighter(target, opts.sourceId);
        return 'blocked';
      }
    }

    if (opts.interrupt !== false) {
      target.attack = null;
      target.dodge = null;
      target.charge = null;
      target.pullElapsed = null;
      this.cancelGuard(target);
    }

    if (amount > 0) {
      target.hp = Math.max(0, target.hp - amount);
      target.hitFlash = Math.max(target.hitFlash, 0.16);
      if (target.hp <= 0) {
        target.bloodFlash = Math.max(target.bloodFlash, 0.3);
      }
    }

    this.events.push({
      type: 'hit',
      x: target.x,
      z: target.z,
      y: 1.25,
      amount,
      color: target.accent,
      sourceId: opts.sourceId,
      targetId: target.id,
      weapon: opts.weapon,
      kind: opts.kind,
      hitstop: opts.hitstop,
      heavy: opts.knockback || amount >= 20,
    });

    if (target.hp <= 0) {
      this.killFighter(target, opts.sourceId);
      return 'hit';
    }

    if (opts.hitStun > 0) target.stunTimer = Math.max(target.stunTimer, opts.hitStun);
    if (opts.knockback && opts.knockTime > 0) {
      this.applyKnockback(
        target,
        opts.incomingX,
        opts.incomingZ,
        opts.knockSpeed,
        opts.knockTime,
        opts.sourceId,
      );
    }
    return 'hit';
  }

  private applyKnockback(
    target: Fighter,
    dirX: number,
    dirZ: number,
    speed: number,
    time: number,
    sourceId?: number,
  ): void {
    if (!target.alive) return;
    const knives = Math.min(MAX_STUCK_KNIVES, target.stuckKnives);
    if (knives > 0) {
      this.applyRawHpLoss(target, KNIFE_KNOCKBACK_HP * knives, 'knockback', sourceId);
      if (!target.alive) return;
    }

    target.attack = null;
    target.dodge = null;
    target.pullElapsed = null;
    this.cancelGuard(target);
    target.knockVX = dirX * speed;
    target.knockVZ = dirZ * speed;
    target.knockTime = time;
    target.stunTimer = Math.max(target.stunTimer, time);

    this.events.push({
      type: 'knockback',
      x: target.x,
      z: target.z,
      y: 1.45,
      color: target.accent,
      targetId: target.id,
      sourceId,
      amount: knives > 0 ? KNIFE_KNOCKBACK_HP * knives : 0,
    });
  }

  private applyRawHpLoss(
    target: Fighter,
    amount: number,
    cause: 'dodge' | 'knockback' | 'bleed',
    sourceId?: number,
  ): void {
    if (!target.alive || amount <= 0) return;
    target.hp = Math.max(0, target.hp - amount);
    target.hitFlash = Math.max(target.hitFlash, 0.14);
    target.bloodFlash = Math.max(target.bloodFlash, 0.3);
    this.events.push({
      type: 'hpLoss',
      x: target.x,
      z: target.z,
      y: 1.78,
      amount,
      color: '#ff6a5a',
      cause,
      sourceId,
      targetId: target.id,
      text: cause === 'dodge' || cause === 'knockback' ? `-${amount} 飞刀` : `-${amount}`,
    });
    if (target.hp <= 0) this.killFighter(target, sourceId);
  }

  private killFighter(f: Fighter, sourceId?: number): void {
    if (!f.alive) return;
    f.alive = false;
    f.hp = 0;
    f.attack = null;
    f.dodge = null;
    f.pullElapsed = null;
    this.cancelGuard(f);
    f.knockTime = 0;
    f.knockVX = 0;
    f.knockVZ = 0;
    const stuck = Math.min(MAX_STUCK_KNIVES, f.stuckKnives);
    f.stuckKnives = 0;
    f.bleedStacks = [];
    for (let i = 0; i < stuck; i++) {
      this.spawnPickup(
        'knives',
        1,
        clamp(f.x + (Math.random() - 0.5) * 1.2, -ARENA_HALF_W + 0.4, ARENA_HALF_W - 0.4),
        clamp(f.z + (Math.random() - 0.5) * 1.2, -ARENA_HALF_D + 0.4, ARENA_HALF_D - 0.4),
      );
    }
    this.events.push({
      type: 'death',
      x: f.x,
      z: f.z,
      y: 1.2,
      color: f.accent,
      targetId: f.id,
      sourceId,
      weapon: f.weapon,
      text: `${f.name} 倒下`,
    });
  }

  // ---------------------------------------------------------------------------
  // Player actions
  // ---------------------------------------------------------------------------

  private tryDodge(f: Fighter, ctrl: FighterControl): boolean {
    if (!f.alive || f.dodge || f.pullElapsed !== null) return false;
    if (f.stunTimer > 0) return false;
    let speedMul = 1;
    if (f.attack) {
      // 绳刃收绳（长甩的收招）期间仍可闪避，但闪避被削弱。
      const phase = attackPhase(f.attack.def, f.attack.elapsed);
      if (!(f.attack.def.kind === 'lash' && phase === 'recovery')) return false;
      speedMul = TUNING.rope.recallDodgeMul;
    }
    if (f.charge) return false;
    // 体力 > 0 就可以闪避：不够 35 时把剩下的全部花掉。
    if (isExhausted(f.stamina)) {
      this.events.push({
        type: 'noStamina',
        x: f.x,
        z: f.z,
        color: '#ffd58a',
        sourceId: f.id,
        targetId: f.id,
      });
      return false;
    }

    const moveLen = Math.hypot(ctrl.moveX, ctrl.moveZ);
    let dirX: number;
    let dirZ: number;
    if (moveLen > 0.15) {
      [dirX, dirZ] = normalize2(ctrl.moveX, ctrl.moveZ, -f.facingX, -f.facingZ);
    } else {
      dirX = -f.facingX;
      dirZ = -f.facingZ;
    }

    f.attack = null;
    this.spendStamina(f, DODGE_COST);
    this.cancelGuard(f);

    const knives = Math.min(MAX_STUCK_KNIVES, f.stuckKnives);
    let hpCost = 0;
    if (knives > 0) {
      hpCost = KNIFE_DODGE_HP * knives;
      this.applyRawHpLoss(f, hpCost, 'dodge');
      if (!f.alive) return false;
    }

    f.dodge = {
      speedMul,
      elapsed: 0,
      dirX,
      dirZ,
      duration: DODGE_DURATION,
      iframeStart: DODGE_IFRAME_START,
      iframeEnd: DODGE_IFRAME_END,
    };
    f.dodgeTrail = 0.28;
    this.events.push({
      type: 'dodge',
      x: f.x,
      z: f.z,
      y: 0.9,
      color: f.accent,
      sourceId: f.id,
      dirX,
      dirZ,
      hpCost,
    });
    return true;
  }

  private tryStartAttack(f: Fighter): boolean {
    if (!this.canStartAction(f)) return false;
    const wdef = WEAPON_DEFS[f.weapon];
    const unarmed = this.isUnarmed(f);
    const count = unarmed ? 1 : attackModeCount(wdef);
    const modeIndex = unarmed ? 0 : clamp(Math.round(f.attackModeIndex), 0, count - 1);
    const baseDef = unarmed ? WEAPON_DEFS.none.melee : attackModeDef(wdef, modeIndex);
    if (f.weapon === 'shield' && modeIndex === 1) return this.tryStartCharge(f);
    const exhausted = isExhausted(f.stamina);
    const def = exhausted ? exhaustedAttackDef(baseDef) : baseDef;
    if (TUNING.stamina.meleeCost > 0) this.spendStamina(f, TUNING.stamina.meleeCost);
    f.attackModeIndex = modeIndex;
    const [dirX, dirZ] = this.aimDir(f);
    const state: AttackState = {
      def,
      exhausted,
      end: def.kind === 'lash' ? f.ropeEnd : 0,
      reachBonus: def.kind === 'lash' ? f.ropeStretch : 0,
      elapsed: 0,
      dirX,
      dirZ,
      hitIds: new Set<number>(),
      swingEmitted: false,
      isSpecial: modeIndex === 1,
    };
    if (def.kind === 'lash') f.ropeEnd = f.ropeEnd === 0 ? 1 : 0;
    f.attack = state;
    f.facingX = dirX;
    f.facingZ = dirZ;
    this.events.push({
      type: 'attackStart',
      x: f.x,
      z: f.z,
      color: f.accent,
      sourceId: f.id,
      weapon: unarmed ? 'none' : f.weapon,
      label: def.label,
      special: state.isSpecial,
      exhausted,
    });
    return true;
  }

  private trySpecial(f: Fighter): void {
    if (f.weapon !== 'shield') return;
    if (!this.canStartAction(f)) return;
    f.shieldMode = f.shieldMode === 'arc' ? 'ricochet' : 'arc';
    this.events.push({
      type: 'shieldMode',
      x: f.x,
      z: f.z,
      y: 1.6,
      color: f.accent,
      sourceId: f.id,
      mode: f.shieldMode,
      text: f.shieldMode === 'arc' ? '弧返' : '弹射',
    });
  }

  private tryStartPull(f: Fighter): void {
    if (!f.alive || f.stuckKnives <= 0) return;
    if (f.stunTimer > 0 || f.attack || f.dodge) return;
    if (f.pullElapsed !== null) return;
    f.pullElapsed = 0;
    this.cancelGuard(f);
    this.events.push({
      type: 'pullStart',
      x: f.x,
      z: f.z,
      y: 1.45,
      color: f.accent,
      sourceId: f.id,
      remaining: f.stuckKnives,
    });
  }

  private tryThrowOrDeploy(f: Fighter): boolean {
    if (!this.canStartAction(f)) return false;
    const def = WEAPON_DEFS[f.weapon];
    if (f.weapon === 'rope') {
      // The rope is never thrown as a projectile. Releasing the throw button
      // sends just one bladed end out as the long lash instead.
      if (attackModeCount(def) <= 1) return false;
      f.attackModeIndex = 1;
      return this.tryStartAttack(f);
    }
    const td = def.throwDef;
    if (!td) return false;
    if (f.weapon === 'knives' && f.ammo <= 0) return false;
    if (TUNING.exhausted.blockThrow && isExhausted(f.stamina)) {
      this.events.push({ type: 'noStamina', x: f.x, z: f.z, color: '#ffd58a', sourceId: f.id, targetId: f.id, reason: 'throw' });
      return false;
    }
    if (TUNING.stamina.throwCost > 0) this.spendStamina(f, TUNING.stamina.throwCost);
    this.spawnThrow(f, td);
    return true;
  }

  private throwOrigin(f: Fighter, dirX: number, dirZ: number): [number, number] {
    const fixed = constrainFighter(
      f.x + dirX * THROW_ORIGIN_OFFSET,
      f.z + dirZ * THROW_ORIGIN_OFFSET,
      0.14,
    );
    return [fixed.x, fixed.z];
  }

  private spawnThrow(f: Fighter, td: ThrowDef): void {
    const [dirX, dirZ] = this.aimDir(f);
    const [sx, sz] = this.throwOrigin(f, dirX, dirZ);
    const angle = (td.angleDeg * Math.PI) / 180;
    const v0h = td.v0 * Math.cos(angle);
    const v0y = td.v0 * Math.sin(angle);
    const isShield = td.mode === 'shield';
    const p: Projectile = {
      id: this.nextId++,
      ownerId: f.id,
      ownerIndex: f.index,
      weapon: f.weapon,
      mode: td.mode,
      shieldMode: isShield ? f.shieldMode : null,
      x: sx,
      z: sz,
      y: THROW_ORIGIN_Y,
      launchY: THROW_ORIGIN_Y,
      startX: sx,
      startZ: sz,
      prevX: sx,
      prevZ: sz,
      prevY: THROW_ORIGIN_Y,
      dirX,
      dirZ,
      v0h,
      v0y,
      tau: td.tau,
      gravityScale: td.gravityScale,
      maxRange: td.maxRange,
      damage: td.damage,
      hitStun: td.hitStun,
      hitRadius: td.hitRadius,
      hitstop: td.hitstop,
      age: 0,
      travel: 0,
      phase: 'outbound',
      spin: td.spin,
      spinAngle: Math.random() * TAU,
      hitIds: new Set<number>(),
      alive: true,
      speed: isShield ? shieldLaunchSpeed(f.shieldMode) : v0h,
      turnSide: TUNING.shield.arc.turnSide,
      bounceCount: 0,
      color: f.accent,
    };
    this.projectiles.push(p);

    if (f.weapon === 'knives') {
      f.ammo = Math.max(0, f.ammo - 1);
    } else {
      f.weapon = 'none';
      f.ammo = 0;
      f.attackModeIndex = 0;
      this.cancelGuard(f);
    }
    f.throwRecover = td.throwRecover;
    f.throwHeld = false;
    this.events.push({
      type: 'throw',
      x: sx,
      z: sz,
      y: THROW_ORIGIN_Y,
      color: f.accent,
      sourceId: f.id,
      weapon: p.weapon,
      mode: p.mode,
      shieldMode: p.shieldMode,
    });
  }

  private tryPickup(f: Fighter, radius = MANUAL_PICKUP_RADIUS): boolean {
    if (!f.alive) return false;
    let best: Pickup | null = null;
    let bestDist = radius;
    if (f.weapon === 'knives') {
      if (f.ammo >= MAX_KNIVES) return false;
      for (const p of this.pickups) {
        if (p.weapon !== 'knives') continue;
        const d = distance(f.x, f.z, p.x, p.z);
        if (d <= bestDist) {
          best = p;
          bestDist = d;
        }
      }
      if (!best) return false;
      f.ammo = Math.min(MAX_KNIVES, f.ammo + 1);
      this.pickups.splice(this.pickups.indexOf(best), 1);
      this.events.push({
        type: 'pickup',
        x: best.x,
        z: best.z,
        color: f.accent,
        sourceId: f.id,
        weapon: 'knives',
        ammo: f.ammo,
      });
      return true;
    }
    if (f.weapon !== 'none') return false;
    for (const p of this.pickups) {
      if (p.weapon === 'knives' || p.weapon === 'none') continue;
      const d = distance(f.x, f.z, p.x, p.z);
      if (d <= bestDist) {
        best = p;
        bestDist = d;
      }
    }
    if (!best) return false;
    f.weapon = best.weapon;
    f.ammo = best.ammo;
    f.attackModeIndex = 0;
    this.cancelGuard(f);
    this.pickups.splice(this.pickups.indexOf(best), 1);
    this.events.push({
      type: 'pickup',
      x: best.x,
      z: best.z,
      color: f.accent,
      sourceId: f.id,
      weapon: f.weapon,
      ammo: f.ammo,
    });
    return true;
  }

  // ---------------------------------------------------------------------------
  // Projectiles
  // ---------------------------------------------------------------------------

  private updateProjectiles(dt: number): void {
    for (const p of this.projectiles) {
      if (!p.alive) continue;
      if (p.mode === 'shield') this.stepShield(p, dt);
      else this.stepOutbound(p, dt);
    }
    this.projectiles = this.projectiles.filter((p) => p.alive);
  }

  private stepOutbound(p: Projectile, dt: number): void {
    const oldAge = p.age;
    const newAge = oldAge + dt;
    const newTravel = p.v0h * p.tau * Math.log(1 + newAge / p.tau);
    const nx = p.startX + p.dirX * newTravel;
    const nz = p.startZ + p.dirZ * newTravel;
    const ny = p.launchY + p.v0y * newAge - 0.5 * GRAVITY * p.gravityScale * newAge * newAge;
    const px = p.x;
    const pz = p.z;
    const py = p.y;

    let end: EndCandidate | null = null;
    if (ny <= 0.02) {
      const denom = py - ny;
      end = { t: denom > 1e-6 ? clamp((py - 0.02) / denom, 0, 1) : 0, reason: 'ground' };
    }
    if (newTravel >= p.maxRange) {
      const tAtRange = p.tau * (Math.exp(p.maxRange / (p.v0h * p.tau)) - 1);
      const frac = clamp((tAtRange - oldAge) / dt, 0, 1);
      if (!end || frac < end.t) end = { t: frac, reason: 'range' };
    }
    const endT = end ? end.t : Infinity;

    const wall = segmentAnyHit(px, pz, nx, nz, 0.05);
    const wallT = wall && wall.t <= endT ? wall.t : Infinity;
    const limitT = Math.min(endT, wallT);

    const opp = this.fighters[1 - p.ownerIndex];
    let targetHit: { target: Fighter; t: number } | null = null;
    if (opp.alive && !p.hitIds.has(opp.id) && limitT > 0) {
      const hit = segmentCircleHit(px, pz, nx, nz, opp.x, opp.z, p.hitRadius + opp.radius);
      if (hit && hit.t <= limitT) targetHit = { target: opp, t: hit.t };
    }

    if (targetHit) {
      const tHit = targetHit.t;
      const ratio = p.tau / (oldAge + dt * tHit + p.tau);
      const hx = px + (nx - px) * tHit;
      const hz = pz + (nz - pz) * tHit;
      const result = this.projectileHitTarget(p, targetHit.target, ratio, hx, hz);
      void result;
      return;
    }

    if (wall && wallT <= endT) {
      this.handleWallHit(p, px + (nx - px) * wallT, py + (ny - py) * wallT, pz + (nz - pz) * wallT, wall);
      return;
    }
    if (end) {
      this.handleEndHit(p, px + (nx - px) * end.t, py + (ny - py) * end.t, pz + (nz - pz) * end.t);
      return;
    }

    p.age = newAge;
    p.travel = newTravel;
    p.prevX = px;
    p.prevY = py;
    p.prevZ = pz;
    p.x = nx;
    p.y = ny;
    p.z = nz;
  }

  private handleWallHit(
    p: Projectile,
    x: number,
    y: number,
    z: number,
    hit: { nx: number; nz: number },
  ): void {
    void y;
    void hit;
    this.dropProjectile(p, x, z, 'wall');
  }

  private handleEndHit(p: Projectile, x: number, y: number, z: number): void {
    void y;
    this.dropProjectile(p, x, z, 'ground');
  }

  private projectileHitTarget(
    p: Projectile,
    target: Fighter,
    ratio: number,
    hx: number,
    hz: number,
  ): HitResult {
    if (!target.alive) return 'ignored';
    const isShield = p.mode === 'shield';
    const isKnife = p.mode === 'knife';
    const guardian = target.guarding ? this.isGuardFacing(target, p.dirX, p.dirZ) : false;

    if (p.hitIds.has(target.id)) return 'ignored';
    if (this.isInvulnerable(target)) {
      p.hitIds.add(target.id);
      return 'ignored';
    }

    if (isKnife) {
      const result = this.applyHit(target, p.damage * Math.max(DAMAGE_FLOOR, ratio), {
        incomingX: p.dirX,
        incomingZ: p.dirZ,
        hitStun: 0,
        hitstop: 0,
        knockback: false,
        knockSpeed: 0,
        knockTime: 0,
        sourceId: p.ownerId,
        weapon: 'knives',
        kind: 'thrown_knife',
        interrupt: false,
      });
      if (result === 'blocked') {
        this.dropProjectile(p, hx, hz, 'block');
        return result;
      }
      if (result === 'hit') {
        if (target.alive) {
          target.stuckKnives = Math.min(MAX_STUCK_KNIVES, target.stuckKnives + 1);
          p.hitIds.add(target.id);
          this.events.push({
            type: 'knifeStick',
            x: hx,
            z: hz,
            y: 1.3,
            amount: target.stuckKnives,
            sourceId: p.ownerId,
            targetId: target.id,
            color: p.color,
            weapon: 'knives',
          });
        }
        p.alive = false;
        return result;
      }
      p.hitIds.add(target.id);
      return result;
    }

    const shieldKnockback = isShield ? 4.4 : 4.2;
    const result = this.applyHit(target, p.damage * Math.max(DAMAGE_FLOOR, ratio), {
      incomingX: p.dirX,
      incomingZ: p.dirZ,
      hitStun: p.hitStun,
      hitstop: p.hitstop,
      knockback: true,
      knockSpeed: shieldKnockback,
      knockTime: isShield ? 0.3 : 0.22,
      sourceId: p.ownerId,
      weapon: p.weapon,
      kind: 'thrown',
      interrupt: true,
    });

    if (result === 'ignored') {
      p.hitIds.add(target.id);
      return result;
    }

    p.hitIds.add(target.id);

    if (isShield) {
      return result;
    }

    // Katana / spear / dagger: a hit (or a guard block) stops the weapon.
    if (result === 'blocked') {
      this.dropProjectile(p, hx, hz, 'block');
    } else {
      this.dropProjectile(p, hx, hz, 'hit');
    }
    return result;
  }

  private isGuardFacing(target: Fighter, incomingX: number, incomingZ: number): boolean {
    const dot = target.facingX * -incomingX + target.facingZ * -incomingZ;
    return dot >= guardTuning(target.weapon).arcDot;
  }

  private dropProjectile(p: Projectile, x: number, z: number, reason: string): void {
    if (!p.alive) return;
    const c = constrainFighter(x, z, 0.25);
    if (p.weapon === 'knives') {
      this.spawnPickup('knives', 1, c.x, c.z);
    } else if (p.weapon !== 'rope') {
      this.spawnPickup(p.weapon, 0, c.x, c.z);
    }
    p.alive = false;
    this.events.push({
      type: 'land',
      x: c.x,
      z: c.z,
      y: 0.2,
      color: p.color,
      sourceId: p.ownerId,
      weapon: p.weapon,
      reason,
    });
  }

  /** 掷盾飞行：弧返（外摆弧线 → 正圆）或弹射（直线反射）。不追踪玩家。 */
  private stepShield(p: Projectile, dt: number): void {
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    for (let i = 0; i < steps && p.alive; i++) this.stepShieldOnce(p, h);
    p.spinAngle += dt * 13;
  }

  private stepShieldOnce(p: Projectile, h: number): void {
    const F = TUNING.shield.flight;
    const mode = p.shieldMode ?? 'arc';
    p.age += h;
    p.prevX = p.x;
    p.prevY = p.y;
    p.prevZ = p.z;

    const step = advanceShield(p, mode, h);
    const owner = this.fighters[p.ownerIndex];

    // 落地：高度耗尽。
    if (step.ny <= F.groundHeight || p.speed < F.minSpeed) {
      this.dropProjectile(p, p.x, p.z, step.ny <= F.groundHeight ? 'ground' : 'slow');
      return;
    }

    // 最先碰到的东西：墙 / 石柱，或对手。
    const wall = segmentAnyHit(p.x, p.z, step.nx, step.nz, 0.05);
    const wallT = wall ? wall.t : Infinity;
    let hitFighter: { f: Fighter; t: number } | null = null;
    for (const target of this.fighters) {
      if (!target.alive || target.id === p.ownerId && p.age < 0.25) continue;
      if (p.hitIds.has(target.id)) continue;
      const c = segmentCircleHit(p.x, p.z, step.nx, step.nz, target.x, target.z, p.hitRadius * 0.8 + target.radius);
      if (c && c.t <= wallT && (!hitFighter || c.t < hitFighter.t)) hitFighter = { f: target, t: c.t };
    }

    if (hitFighter) {
      const t = hitFighter.t;
      const hx = p.x + (step.nx - p.x) * t;
      const hz = p.z + (step.nz - p.z) * t;
      const target = hitFighter.f;
      if (target.id === p.ownerId) {
        // 自己的盾飞回来：由下面的接盾逻辑处理，不伤害自己。
        p.hitIds.add(target.id);
      } else {
        const result = this.projectileHitTarget(p, target, shieldDamageRatio(p.speed), hx, hz);
        if (result !== 'ignored' && p.alive) {
          const nxn = hx - target.x;
          const nzn = hz - target.z;
          if (canShieldBounce(p, mode)) {
            p.x = hx;
            p.z = hz;
            bounceShieldFlight(p, mode, nxn, nzn);
            this.events.push({ type: 'shieldBounce', x: hx, z: hz, y: p.y, color: p.color, sourceId: p.ownerId, mode, speed: p.speed, on: 'fighter' });
          } else {
            this.dropProjectile(p, hx, hz, 'hit');
          }
          return;
        }
      }
    }

    if (wall && wall.t <= 1) {
      const hx = p.x + (step.nx - p.x) * wall.t;
      const hz = p.z + (step.nz - p.z) * wall.t;
      if (canShieldBounce(p, mode)) {
        p.x = hx;
        p.z = hz;
        p.travel += Math.hypot(hx - p.prevX, hz - p.prevZ);
        p.dirX = step.ndx;
        p.dirZ = step.ndz;
        bounceShieldFlight(p, mode, wall.nx, wall.nz);
        p.hitIds.clear();
        this.events.push({ type: 'shieldBounce', x: hx, z: hz, y: p.y, color: p.color, sourceId: p.ownerId, mode, speed: p.speed, on: wall.kind });
      } else {
        this.dropProjectile(p, hx, hz, 'wall');
      }
      return;
    }

    commitShieldStep(p, step, h);

    // 主人接盾：飞行一段时间后经过身边就接住（不会自动追踪回手）。
    if (
      owner.alive &&
      p.age >= F.catchDelay &&
      owner.weapon === 'none' &&
      !owner.attack &&
      !owner.dodge &&
      owner.pullElapsed === null &&
      owner.stunTimer <= 0 &&
      Math.hypot(owner.x - p.x, owner.z - p.z) <= F.catchRadius
    ) {
      owner.weapon = 'shield';
      owner.ammo = 0;
      owner.attackModeIndex = 0;
      this.cancelGuard(owner);
      p.alive = false;
      this.events.push({ type: 'shieldCatch', x: owner.x, z: owner.z, y: 1.25, color: owner.accent, sourceId: owner.id });
      return;
    }

    // 速度降到阈值以下：对手的格挡或攻击可以把盾击落。
    if (p.speed < F.knockdownSpeed && this.shieldKnockdown(p)) return;
  }

  private shieldKnockdown(p: Projectile): boolean {
    const F = TUNING.shield.flight;
    for (const f of this.fighters) {
      if (!f.alive) continue;
      if (f.id === p.ownerId && p.age < 0.6) continue;
      const dist = Math.hypot(f.x - p.x, f.z - p.z);
      let reason: string | null = null;
      // 格挡：举着格挡、盾牌在正前方且贴近。
      if (f.guarding && dist < 0.95 + F.shieldRadius) {
        const dot = (f.facingX * (p.x - f.x) + f.facingZ * (p.z - f.z)) / (dist || 1);
        if (dot >= guardTuning(f.weapon).arcDot) reason = 'guard';
      }
      // 攻击：判定段内的武器线段碰到盾牌。
      if (!reason && f.attack && attackPhase(f.attack.def, f.attack.elapsed) === 'active') {
        const def = effectiveReachDef(f.attack.def, f.attack.reachBonus);
        const aim = Math.atan2(f.attack.dirZ, f.attack.dirX);
        const tip = weaponTipOffset(def, clamp((f.attack.elapsed - def.windup) / def.active, 0, 1), aim);
        const seg = segmentCircleHit(f.x, f.z, f.x + tip[0], f.z + tip[1], p.x, p.z, def.bladeRadius + F.shieldRadius);
        if (seg) reason = 'attack';
      }
      if (reason) {
        this.events.push({ type: 'shieldKnockdown', x: p.x, z: p.z, y: p.y, color: f.accent, sourceId: f.id, reason });
        this.dropProjectile(p, p.x, p.z, 'knockdown');
        return true;
      }
    }
    return false;
  }
  private spawnPickup(weapon: WeaponId, ammo: number, x: number, z: number): void {
    if (weapon === 'none' || weapon === 'rope') return;
    const fixed = constrainFighter(x, z, 0.25);
    this.pickups.push({
      id: this.nextId++,
      weapon,
      ammo,
      x: fixed.x,
      z: fixed.z,
      age: 0,
    });
  }

  // ---------------------------------------------------------------------------
  // Helpers used by renderer / AI
  // ---------------------------------------------------------------------------

  getThrowPreview(f: Fighter): ThrowPreview | null {
    const def = WEAPON_DEFS[f.weapon];
    if (f.weapon === 'rope') {
      // Right mouse is repurposed as the single-ended long lash, never a
      // spinning zone or a thrown rope.
      const lash = def.special;
      if (!lash) return null;
      const [dirX, dirZ] = this.aimDir(f);
      const startX = f.x + dirX * 0.24;
      const startZ = f.z + dirZ * 0.24;
      const full = lash.reach;
      const hit = segmentAnyHit(
        startX,
        startZ,
        f.x + dirX * full,
        f.z + dirZ * full,
        0.18,
      );
      const endDist = hit ? Math.max(0.8, full * hit.t - 0.12) : full;
      const endX = f.x + dirX * endDist;
      const endZ = f.z + dirZ * endDist;
      const points: ThrowPreviewPoint[] = [];
      for (let i = 1; i <= 24; i++) {
        const t = i / 24;
        points.push({
          x: f.x + dirX * endDist * t,
          y: 1.0,
          z: f.z + dirZ * endDist * t,
          ratio: clamp(1 - t * 0.25, 0.7, 1),
        });
      }
      return {
        points,
        landingX: endX,
        landingZ: endZ,
        endReason: hit ? (hit.kind === 'pillar' ? 'pillar' : 'wall') : 'range',
        returnPoints: [],
        mode: 'normal',
        displayMode: '单端长甩',
        color: f.accent,
      };
    }
    const td = def.throwDef;
    if (!td || (f.weapon === 'knives' && f.ammo <= 0)) return null;
    if (td.mode === 'shield') return this.shieldPreview(f);
    const [dirX, dirZ] = this.aimDir(f);
    const [sx, sz] = this.throwOrigin(f, dirX, dirZ);
    const angle = (td.angleDeg * Math.PI) / 180;
    const v0h = td.v0 * Math.cos(angle);
    const v0y = td.v0 * Math.sin(angle);
    const points: ThrowPreviewPoint[] = [];
    const y0 = THROW_ORIGIN_Y;
    let prevX = sx;
    let prevZ = sz;
    let prevY = y0;
    let endX = sx;
    let endZ = sz;
    let endReason: ThrowPreview['endReason'] = 'range';
    const mode: ThrowPreview['mode'] = td.mode === 'knife' ? 'knife' : 'normal';
    const displayMode = td.mode === 'knife' ? '直线 · 不旋转' : '投掷';

    for (let i = 1; i <= 480; i++) {
      const t = i / 60;
      const travel = v0h * td.tau * Math.log(1 + t / td.tau);
      const x = sx + dirX * travel;
      const z = sz + dirZ * travel;
      let y = y0 + v0y * t - 0.5 * GRAVITY * td.gravityScale * t * t;
      const ratio = clamp(td.tau / (t + td.tau), DAMAGE_FLOOR, 1);
      const wall = segmentAnyHit(prevX, prevZ, x, z, 0.05);
      if (y <= 0.02) {
        points.push({ x, y: 0.03, z, ratio });
        endX = x;
        endZ = z;
        endReason = 'ground';
        break;
      }
      if (travel >= td.maxRange) {
        points.push({ x, y: Math.max(0.03, y), z, ratio });
        endX = x;
        endZ = z;
        endReason = 'range';
        break;
      }
      if (wall) {
        const hx = prevX + (x - prevX) * wall.t;
        const hz = prevZ + (z - prevZ) * wall.t;
        const hy = prevY + (y - prevY) * wall.t;
        points.push({ x: hx, y: Math.max(0.03, hy), z: hz, ratio });
        endX = hx;
        endZ = hz;
        endReason = wall.kind === 'pillar' ? 'pillar' : 'wall';
        break;
      }
      points.push({ x, y: Math.max(0.03, y), z, ratio });
      prevX = x;
      prevY = y;
      prevZ = z;
      endX = x;
      endZ = z;
    }

    return {
      points,
      landingX: endX,
      landingZ: endZ,
      endReason,
      returnPoints: [],
      mode,
      displayMode,
      color: f.accent,
    };
  }

  /** 掷盾瞄准预览：与实际飞行共用同一套积分（含墙面折射，不含对手）。 */
  private shieldPreview(f: Fighter): ThrowPreview {
    const mode = f.shieldMode;
    const [dirX, dirZ] = this.aimDir(f);
    const [sx, sz] = this.throwOrigin(f, dirX, dirZ);
    const s: ShieldFlight = {
      x: sx,
      z: sz,
      y: THROW_ORIGIN_Y,
      dirX,
      dirZ,
      speed: shieldLaunchSpeed(mode),
      travel: 0,
      turnSide: TUNING.shield.arc.turnSide,
      bounceCount: 0,
    };
    const F = TUNING.shield.flight;
    const points: ThrowPreviewPoint[] = [];
    let endReason: ThrowPreview['endReason'] = 'ground';
    const dt = 1 / 60;
    for (let i = 0; i < 480; i++) {
      const step = advanceShield(s, mode, dt);
      if (step.ny <= F.groundHeight || s.speed < F.minSpeed) break;
      const wall = segmentAnyHit(s.x, s.z, step.nx, step.nz, 0.05);
      if (wall) {
        const hx = s.x + (step.nx - s.x) * wall.t;
        const hz = s.z + (step.nz - s.z) * wall.t;
        points.push({ x: hx, y: s.y, z: hz, ratio: shieldDamageRatio(s.speed) });
        if (!canShieldBounce(s, mode)) {
          endReason = wall.kind === 'pillar' ? 'pillar' : 'wall';
          break;
        }
        s.x = hx;
        s.z = hz;
        s.dirX = step.ndx;
        s.dirZ = step.ndz;
        bounceShieldFlight(s, mode, wall.nx, wall.nz);
        endReason = 'bounce';
        continue;
      }
      commitShieldStep(s, step, dt);
      points.push({ x: s.x, y: Math.max(0.03, s.y), z: s.z, ratio: shieldDamageRatio(s.speed) });
    }
    const last = points[points.length - 1] ?? { x: sx, z: sz, y: 0.1, ratio: 1 };
    return {
      points,
      landingX: last.x,
      landingZ: last.z,
      endReason,
      returnPoints: [],
      mode: mode === 'arc' ? 'shield-arc' : 'shield-ricochet',
      displayMode: mode === 'arc' ? '弧返' : '弹射',
      color: f.accent,
    };
  }

  drainEvents(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }
}
