import type { AttackDef, ThrowMode, WeaponId } from './weapons';
import { TUNING } from './tuning';

export type Difficulty = 'easy' | 'normal' | 'hard';

export interface FighterControl {
  moveX: number;
  moveZ: number;
  aimX: number;
  aimZ: number;
  attackHeld: boolean;
  /** F: switch between the weapon's melee attack modes. */
  modePressed: boolean;
  specialPressed: boolean;
  throwHeld: boolean;
  throwReleased: boolean;
  guardHeld: boolean;
  /** 触屏攻击方式选择：-1 不改变，0/1 = 近战招式序号。 */
  selectAttackMode: number;
  /** 触屏「远」键轮盘：-1 不改变；盾牌 0 = 弧返，1 = 弹射。 */
  selectThrowMode: number;
  dodgePressed: boolean;
  interactPressed: boolean;
  pullPressed: boolean;
}

export function emptyControl(): FighterControl {
  return {
    moveX: 0,
    moveZ: 0,
    aimX: 0,
    aimZ: 0,
    attackHeld: false,
    modePressed: false,
    specialPressed: false,
    throwHeld: false,
    throwReleased: false,
    guardHeld: false,
    selectAttackMode: -1,
    selectThrowMode: -1,
    dodgePressed: false,
    interactPressed: false,
    pullPressed: false,
  };
}

export interface Fighter {
  id: number;
  index: 0 | 1;
  name: string;
  isAI: boolean;
  accent: string;
  accentCss: string;
  x: number;
  z: number;
  radius: number;
  facingX: number;
  facingZ: number;
  aimX: number;
  aimZ: number;
  hp: number;
  maxHp: number;
  stamina: number;
  staminaDelay: number;
  alive: boolean;
  weapon: WeaponId;
  ammo: number;
  startWeapon: WeaponId;
  startAmmo: number;
  shieldMode: 'arc' | 'ricochet';
  velocityX: number;
  velocityZ: number;
  stunTimer: number;
  hitFlash: number;
  /** 0 = melee, 1 = the weapon's alternate melee (when one exists). */
  attackModeIndex: number;
  attack: AttackState | null;
  dodge: DodgeState | null;
  pullElapsed: number | null;
  throwRecover: number;
  throwHeld: boolean;
  aimHeld: boolean;
  guardHeld: boolean;
  /** 格挡是否正在生效（仅 guardPhase === 'active'）。 */
  guarding: boolean;
  guardPhase: GuardPhase;
  /** 当前格挡阶段已经过的时间。 */
  guardTimer: number;
  /** 本次格挡启动阶段的总时长（力竭时更长）。 */
  guardStartDur: number;
  blockFlash: number;
  ropeZone: RopeZoneState | null;
  /** 下一次长甩使用绳子的哪一端；长甩后向后跑动积累的额外绳长。 */
  ropeEnd: 0 | 1;
  ropeStretch: number;
  /** 盾撞（持盾冲刺）状态。 */
  charge: ShieldChargeState | null;
  ropeRetract: number;
  ropePendingX: number;
  ropePendingZ: number;
  stuckKnives: number;
  bleedStacks: BleedStack[];
  knockVX: number;
  knockVZ: number;
  knockTime: number;
  dodgeTrail: number;
  bloodFlash: number;
}

export type GuardPhase = 'idle' | 'startup' | 'active' | 'release';

export interface AttackState {
  def: AttackDef;
  /** 出招时体力为零：使用力竭版招式（更慢、更轻）。 */
  exhausted: boolean;
  /** 绳刃长甩：这次出手的是哪一端（0 / 1），以及额外增长的绳长。 */
  end: 0 | 1;
  reachBonus: number;
  elapsed: number;
  dirX: number;
  dirZ: number;
  hitIds: Set<number>;
  swingEmitted: boolean;
  isSpecial: boolean;
}

export interface DodgeState {
  /** 位移速度倍率；绳刃收绳期间的闪避为衰减版（< 1）。 */
  speedMul: number;
  elapsed: number;
  dirX: number;
  dirZ: number;
  duration: number;
  iframeStart: number;
  iframeEnd: number;
}

export interface ShieldChargeState {
  elapsed: number;
  dirX: number;
  dirZ: number;
  hit: boolean;
}

export interface RopeZoneState {
  x: number;
  z: number;
  radius: number;
  elapsed: number;
  duration: number;
  nextTick: number;
  ticks: number;
  tether: number;
}

export interface BleedStack {
  time: number;
}

export interface Projectile {
  id: number;
  ownerId: number;
  ownerIndex: 0 | 1;
  weapon: WeaponId;
  mode: ThrowMode;
  shieldMode: 'arc' | 'ricochet' | null;
  x: number;
  z: number;
  y: number;
  launchY: number;
  startX: number;
  startZ: number;
  prevX: number;
  prevZ: number;
  prevY: number;
  dirX: number;
  dirZ: number;
  v0h: number;
  v0y: number;
  tau: number;
  gravityScale: number;
  maxRange: number;
  damage: number;
  hitStun: number;
  hitRadius: number;
  hitstop: number;
  age: number;
  travel: number;
  phase: 'outbound' | 'bounce' | 'returning';
  spin: boolean;
  spinAngle: number;
  hitIds: Set<number>;
  alive: boolean;
  /** 盾牌飞行：当前水平速度、转向方向（1 逆时针 / -1 顺时针）、已反射次数。 */
  speed: number;
  turnSide: number;
  bounceCount: number;
  color: string;
}

export interface Pickup {
  id: number;
  weapon: WeaponId;
  ammo: number;
  x: number;
  z: number;
  age: number;
}

export interface MatchConfig {
  playerWeapon: WeaponId;
  knifeCount: number;
  opponentWeapon: WeaponId | 'random';
  difficulty: Difficulty;
  /** Used by online matches so the guest brings exactly the knives chosen in the lobby. */
  opponentKnifeCount?: number;
}

export type MatchPhase = 'menu' | 'intro' | 'active' | 'roundEnd' | 'matchEnd';

export interface MatchState {
  phase: MatchPhase;
  phaseTime: number;
  round: number;
  wins: [number, number];
  timer: number;
  roundWinner: number | null;
  matchWinner: number | null;
  roundReason: 'ko' | 'time' | 'draw' | null;
  config: MatchConfig | null;
  resolvedOpponent: WeaponId | null;
}

export interface SimEvent {
  type: string;
  x?: number;
  z?: number;
  y?: number;
  amount?: number;
  text?: string;
  sourceId?: number;
  targetId?: number;
  weapon?: WeaponId;
  color?: string;
  heavy?: boolean;
  hitstop?: number;
  [key: string]: any;
}

export interface ThrowPreviewPoint {
  x: number;
  y: number;
  z: number;
  ratio: number;
}

export interface ThrowPreview {
  points: ThrowPreviewPoint[];
  landingX: number;
  landingZ: number;
  endReason: 'ground' | 'range' | 'wall' | 'pillar' | 'bounce' | 'return';
  returnPoints: ThrowPreviewPoint[];
  mode: 'normal' | 'knife' | 'shield-arc' | 'shield-ricochet';
  displayMode: string;
  color: string;
}

export const ROUND_INTRO_TIME = 1.85;
export const ROUND_END_TIME = 2.35;
export const ROUND_TIME = 99;
export const WINS_NEEDED = 2;
export const DODGE_COST = TUNING.stamina.dodgeCost;
export const STAMINA_MAX = TUNING.stamina.max;
export const DODGE_DURATION = 0.24;
export const DODGE_IFRAME_START = 0.05;
export const DODGE_IFRAME_END = 0.2;
export const KNIFE_SLOW_PER_KNIFE = 0.05;
export const KNIFE_DODGE_HP = 2;
export const KNIFE_KNOCKBACK_HP = 2;
export const PULL_TIME = 0.45;
export const BLEED_TIME = 3;
export const BLEED_DPS = 1.5;
export const MAX_STUCK_KNIVES = 5;
