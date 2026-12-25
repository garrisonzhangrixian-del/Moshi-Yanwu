import Peer from 'peerjs';
import type { DataConnection } from 'peerjs';
import type { FighterControl } from '../game/types';
import { WEAPON_ORDER, type WeaponId } from '../game/weapons';
import type { NetSnapshot } from './snapshot';
import { describeRoute, getIceConfig, prefetchIceServers } from './ice';

prefetchIceServers();

export interface OnlineLoadout {
  weapon: WeaponId;
  knifeCount: number;
}

export type OnlineRole = 'none' | 'host' | 'guest';

export type OnlineLobbyStatus =
  | 'idle'
  | 'creating'
  | 'waiting'
  | 'connecting'
  | 'connected-host'
  | 'connected-guest'
  | 'error';

export interface OnlinePanelState {
  status: OnlineLobbyStatus;
  roomCode?: string;
  message?: string;
  opponentWeapon?: WeaponId | null;
  canStart?: boolean;
}

export interface OnlineEvents {
  onLobby: (state: OnlinePanelState) => void;
  onHostStart: (hostLoadout: OnlineLoadout, guestLoadout: OnlineLoadout) => void;
  onGuestStart: (hostLoadout: OnlineLoadout, guestLoadout: OnlineLoadout) => void;
  onSnapshot: (snapshot: NetSnapshot) => void;
  onDisconnected: (message: string) => void;
  onError: (message: string) => void;
}

interface JoinMessage {
  t: 'join';
  loadout: OnlineLoadout;
}

interface LobbyMessage {
  t: 'lobby';
  hostLoadout: OnlineLoadout;
}

interface StartMessage {
  t: 'start';
  hostLoadout: OnlineLoadout;
  guestLoadout: OnlineLoadout;
}

interface InputMessage {
  t: 'input';
  control: FighterControl;
}

interface SnapshotMessage {
  t: 'snap';
  snapshot: NetSnapshot;
}

interface ErrorMessage {
  t: 'error';
  message: string;
}

type NetMessage = JoinMessage | LobbyMessage | StartMessage | InputMessage | SnapshotMessage | ErrorMessage;

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PEER_PREFIX = 'moshi-yanwu-';
const HOST_RETRIES = 4;
const MAX_INPUT_QUEUE = 14;

export function normalizeRoomCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
}

export function isValidRoomCode(code: string): boolean {
  return /^[A-Z0-9]{4}$/.test(code);
}

function roomPeerId(code: string): string {
  return `${PEER_PREFIX}${code.toLowerCase()}`;
}

function generateRoomCode(): string {
  const bytes = new Uint8Array(4);
  const cryptoObj = globalThis.crypto;
  if (cryptoObj?.getRandomValues) {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let code = '';
  for (let i = 0; i < bytes.length; i++) code += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  return code;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function readLoadout(value: unknown): OnlineLoadout | null {
  const record = asRecord(value);
  if (!record) return null;
  const weapon = record.weapon;
  if (typeof weapon !== 'string' || !WEAPON_ORDER.includes(weapon as WeaponId)) return null;
  const rawCount = typeof record.knifeCount === 'number' && Number.isFinite(record.knifeCount) ? record.knifeCount : 3;
  return { weapon: weapon as WeaponId, knifeCount: Math.max(1, Math.min(5, Math.round(rawCount))) };
}

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function bool(value: unknown): boolean {
  return value === true;
}

/** Do not let a peer feed absurd movement or aim numbers into the host simulation. */
function sanitizeControl(value: unknown): FighterControl | null {
  const record = asRecord(value);
  if (!record) return null;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  return {
    moveX: clamp(finite(record.moveX, 0), -1, 1),
    moveZ: clamp(finite(record.moveZ, 0), -1, 1),
    aimX: clamp(finite(record.aimX, 0), -80, 80),
    aimZ: clamp(finite(record.aimZ, 0), -80, 80),
    attackHeld: bool(record.attackHeld),
    modePressed: bool(record.modePressed),
    specialPressed: bool(record.specialPressed),
    throwHeld: bool(record.throwHeld),
    throwReleased: bool(record.throwReleased),
    guardHeld: bool(record.guardHeld),
    dodgePressed: bool(record.dodgePressed),
    interactPressed: bool(record.interactPressed),
    pullPressed: bool(record.pullPressed),
    selectAttackMode: Math.max(-1, Math.min(2, Math.round(finite(record.selectAttackMode, -1)))),
    selectThrowMode: Math.max(-1, Math.min(1, Math.round(finite(record.selectThrowMode, -1)))),
  };
}

function peerErrorMessage(type: string | undefined): string {
  switch (type) {
    case 'browser-incompatible':
      return '当前浏览器不支持 WebRTC，无法使用联机。';
    case 'peer-unavailable':
      return '找不到这个房间。请检查房间码，或确认房主仍在线。';
    case 'unavailable-id':
      return '房间号冲突，请重新创建。';
    case 'network':
    case 'server-error':
    case 'socket-error':
    case 'socket-closed':
      return '公共信令服务器连接失败，请检查网络后重试。';
    case 'webrtc':
      return '浏览器之间的直连建立失败。跨网络联机需要 TURN 中继（见 CONFIG.md「联机与 TURN」）。';
    default:
      return '联机发生错误，请稍后重试。';
  }
}

/**
 * Free P2P transport: PeerJS public cloud only brokers the WebRTC connection;
 * gameplay traffic then flows directly between both browsers.
 */
export class OnlineSession {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private role: OnlineRole = 'none';
  private roomCode: string | null = null;
  private hostLoadout: OnlineLoadout | null = null;
  private guestLoadout: OnlineLoadout | null = null;
  private inMatch = false;
  private hostAttempt = 0;
  private joinTimer: ReturnType<typeof setTimeout> | null = null;
  private hostTimer: ReturnType<typeof setTimeout> | null = null;
  private receiveQueue: FighterControl[] = [];
  private lastGuestInput: FighterControl | null = null;

  constructor(private readonly events: OnlineEvents) {}

  get currentRole(): OnlineRole {
    return this.role;
  }

  get currentRoomCode(): string | null {
    return this.roomCode;
  }

  get matchActive(): boolean {
    return this.inMatch;
  }

  get peerConnected(): boolean {
    return this.conn?.open === true;
  }

  /** Dev/automation helper: number of guest input packets waiting for the host tick. */
  get pendingInputs(): number {
    return this.receiveQueue.length;
  }

  createHost(loadout: OnlineLoadout): void {
    this.closeCurrent();
    this.role = 'host';
    this.hostLoadout = { ...loadout };
    this.guestLoadout = null;
    this.inMatch = false;
    this.hostAttempt = 0;
    this.openHostPeer();
  }

  joinRoom(rawCode: string, loadout: OnlineLoadout): void {
    this.closeCurrent();
    const code = normalizeRoomCode(rawCode);
    if (!isValidRoomCode(code)) {
      this.events.onError('房间码格式不正确，请输入 4 位字母或数字。');
      return;
    }
    this.role = 'guest';
    this.roomCode = code;
    this.guestLoadout = { ...loadout };
    this.inMatch = false;
    this.events.onLobby({ status: 'connecting', roomCode: code, message: '正在连接房间…' });

    let peer: Peer;
    try {
      peer = new Peer({ debug: 0, config: getIceConfig() });
    } catch {
      this.role = 'none';
      this.events.onError(peerErrorMessage('browser-incompatible'));
      return;
    }
    this.peer = peer;

    peer.on('open', () => {
      if (this.peer !== peer) return;
      try {
        const conn = peer.connect(roomPeerId(code), { reliable: true, serialization: 'json' });
        this.conn = conn;
        this.guestAnnounce(conn);
      } catch {
        this.failSession(peerErrorMessage('webrtc'));
      }
    });
    peer.on('error', (error) => {
      if (this.peer !== peer) return;
      this.handlePeerError(error.type, peer);
    });
    this.startJoinTimer();
  }

  startMatch(): void {
    if (this.role !== 'host' || this.inMatch) return;
    if (!this.hostLoadout || !this.guestLoadout || !this.conn?.open) return;
    this.inMatch = true;
    try {
      this.conn.send({ t: 'start', hostLoadout: this.hostLoadout, guestLoadout: this.guestLoadout } satisfies StartMessage);
    } catch {
      this.inMatch = false;
      this.failSession('发送开始指令失败，请重试。');
      return;
    }
    this.events.onHostStart({ ...this.hostLoadout }, { ...this.guestLoadout });
  }

  sendInput(control: FighterControl): void {
    if (this.role !== 'guest' || !this.conn?.open) return;
    try {
      this.conn.send({ t: 'input', control } satisfies InputMessage);
    } catch {
      // The close event handles teardown if the channel is really gone.
    }
  }

  sendSnapshot(snapshot: NetSnapshot): void {
    if (this.role !== 'host' || !this.conn?.open) return;
    try {
      this.conn.send({ t: 'snap', snapshot } satisfies SnapshotMessage);
    } catch {
      // See sendInput.
    }
  }

  /** Called once per host simulation tick. A missing packet reuses held state. */
  takeInput(): FighterControl | null {
    const next = this.receiveQueue.shift();
    if (next) return next;
    if (!this.lastGuestInput) return null;
    return {
      ...this.lastGuestInput,
      specialPressed: false,
      throwReleased: false,
      dodgePressed: false,
      interactPressed: false,
      pullPressed: false,
    };
  }

  leave(): void {
    this.closeCurrent();
    this.role = 'none';
    this.hostLoadout = null;
    this.guestLoadout = null;
    this.inMatch = false;
  }

  // -------------------------------------------------------------------------
  // Host side
  // -------------------------------------------------------------------------

  private openHostPeer(): void {
    const code = generateRoomCode();
    this.roomCode = code;
    this.events.onLobby({ status: 'creating', roomCode: code, message: '正在创建房间…' });

    let peer: Peer;
    try {
      peer = new Peer(roomPeerId(code), { debug: 0, config: getIceConfig() });
    } catch {
      this.role = 'none';
      this.events.onError(peerErrorMessage('browser-incompatible'));
      return;
    }
    this.peer = peer;

    peer.on('open', () => {
      if (this.peer !== peer) return;
      this.clearHostTimer();
      this.events.onLobby({ status: 'waiting', roomCode: code, message: '等待好友加入…' });
    });
    peer.on('connection', (conn) => {
      if (this.peer !== peer) {
        conn.close();
        return;
      }
      this.acceptGuest(conn);
    });
    peer.on('error', (error) => {
      if (this.peer !== peer) return;
      this.handlePeerError(error.type, peer);
    });

    this.hostTimer = setTimeout(() => {
      if (this.peer !== peer || this.conn) return;
      this.failSession('创建房间超时，请检查网络后重试。');
    }, 15000);
  }

  private acceptGuest(conn: DataConnection): void {
    if (this.role !== 'host' || (this.conn && this.conn.open)) {
      conn.close();
      return;
    }
    this.conn = conn;
    conn.on('open', () => {
      void this.logRoute(conn);
      // The guest announces itself with a join message as soon as it opens.
    });
    conn.on('data', (data) => {
      if (this.conn !== conn) return;
      this.handleHostMessage(data);
    });
    conn.on('close', () => {
      if (this.conn !== conn) return;
      this.handleConnectionClosed(conn);
    });
    conn.on('error', () => {
      if (this.conn !== conn) return;
      this.handleConnectionClosed(conn);
    });
  }

  private handleHostMessage(raw: unknown): void {
    const message = raw as NetMessage | null;
    if (!message || typeof message !== 'object') return;
    if (message.t === 'join') {
      const loadout = readLoadout((message as JoinMessage).loadout);
      if (!loadout || !this.hostLoadout || !this.conn) return;
      this.guestLoadout = loadout;
      try {
        this.conn.send({ t: 'lobby', hostLoadout: this.hostLoadout } satisfies LobbyMessage);
      } catch {
        this.failSession('连接中断，请重试。');
        return;
      }
      this.events.onLobby({
        status: 'connected-host',
        roomCode: this.roomCode ?? undefined,
        opponentWeapon: loadout.weapon,
        canStart: true,
        message: '好友已加入，可以开始对战。',
      });
      return;
    }
    if (message.t === 'input') {
      const control = sanitizeControl((message as InputMessage).control);
      if (!control) return;
      if (this.receiveQueue.length >= MAX_INPUT_QUEUE) this.receiveQueue.shift();
      this.receiveQueue.push(control);
      this.lastGuestInput = control;
      return;
    }
    if (message.t === 'error') {
      // Guests do not currently send errors.
    }
  }

  // -------------------------------------------------------------------------
  // Guest side
  // -------------------------------------------------------------------------

  private guestAnnounce(conn: DataConnection): void {
    let announced = false;
    const announce = () => {
      if (announced || this.conn !== conn || !this.guestLoadout) return;
      announced = true;
      try {
        conn.send({ t: 'join', loadout: this.guestLoadout } satisfies JoinMessage);
      } catch {
        this.failSession('无法发送加入请求，请重试。');
      }
    };
    conn.on('open', () => {
      void this.logRoute(conn);
      announce();
    });
    conn.on('data', (data) => {
      if (this.conn !== conn) return;
      this.handleGuestMessage(data);
    });
    conn.on('close', () => {
      if (this.conn !== conn) return;
      this.handleConnectionClosed(conn);
    });
    conn.on('error', () => {
      if (this.conn !== conn) return;
      this.handleConnectionClosed(conn);
    });
    if (conn.open) announce();
  }

  private handleGuestMessage(raw: unknown): void {
    const message = raw as NetMessage | null;
    if (!message || typeof message !== 'object') return;
    if (message.t === 'lobby') {
      const loadout = readLoadout((message as LobbyMessage).hostLoadout);
      if (!loadout) return;
      this.hostLoadout = loadout;
      this.clearJoinTimer();
      this.events.onLobby({
        status: 'connected-guest',
        roomCode: this.roomCode ?? undefined,
        opponentWeapon: loadout.weapon,
        canStart: false,
        message: '已连接房主，等待房主开始对战。',
      });
      return;
    }
    if (message.t === 'start') {
      const host = readLoadout((message as StartMessage).hostLoadout);
      const guest = readLoadout((message as StartMessage).guestLoadout);
      if (!host || !guest) return;
      this.hostLoadout = host;
      this.guestLoadout = guest;
      this.inMatch = true;
      this.clearJoinTimer();
      this.events.onGuestStart(host, guest);
      return;
    }
    if (message.t === 'snap') {
      const snapshot = (message as SnapshotMessage).snapshot;
      if (snapshot && snapshot.state && Array.isArray(snapshot.fighters)) {
        this.events.onSnapshot(snapshot);
      }
      return;
    }
    if (message.t === 'error') {
      const text = typeof (message as ErrorMessage).message === 'string' ? (message as ErrorMessage).message : '联机发生错误。';
      this.clearJoinTimer();
      this.events.onError(text);
    }
  }

  // -------------------------------------------------------------------------
  // Shared lifecycle
  // -------------------------------------------------------------------------

  private handleConnectionClosed(conn: DataConnection): void {
    if (this.conn !== conn) return;
    const wasInMatch = this.inMatch;
    this.conn = null;
    this.guestLoadout = null;
    this.inMatch = false;
    this.receiveQueue = [];
    this.lastGuestInput = null;
    this.clearJoinTimer();

    if (wasInMatch) {
      const message = this.role === 'host' ? '好友已离开房间。' : '与房主的连接已断开。';
      this.closeCurrent();
      this.events.onDisconnected(message);
      return;
    }

    if (this.role === 'host' && this.peer) {
      this.events.onLobby({
        status: 'waiting',
        roomCode: this.roomCode ?? undefined,
        message: '好友已离开，等待新好友加入…',
      });
      return;
    }

    // Guest dropped while still in the lobby.
    this.closeCurrent();
    this.role = 'none';
    this.events.onError('与房主的连接已断开，请重新加入。');
  }

  private handlePeerError(type: string | undefined, peer: Peer): void {
    if (this.peer !== peer) return;
    if (type === 'unavailable-id' && this.role === 'host' && !this.inMatch && this.hostAttempt < HOST_RETRIES) {
      this.hostAttempt += 1;
      this.closeCurrentPeerOnly();
      this.openHostPeer();
      return;
    }
    if (this.inMatch && this.conn?.open) {
      // Losing the signaling socket after WebRTC is up must not interrupt a match.
      return;
    }
    if (type === 'peer-unavailable' && this.role === 'guest') {
      this.failSession(peerErrorMessage(type));
      return;
    }
    // PeerJS cloud emits transient network errors; keep an established lobby
    // (if any) alive and surface the problem for the user to retry.
    if (this.role === 'host' && this.conn?.open) return;
    this.clearJoinTimer();
    this.clearHostTimer();
    this.events.onError(peerErrorMessage(type));
  }

  /** 当前连接实际走的路径（直连 / 中继），便于排查跨网络问题。 */
  route: string | null = null;

  private async logRoute(conn: DataConnection): Promise<void> {
    // 稍等一下让 ICE 选定候选对。
    await new Promise((resolve) => setTimeout(resolve, 800));
    const route = await describeRoute((conn as unknown as { peerConnection?: RTCPeerConnection }).peerConnection);
    if (route) {
      this.route = route;
      console.info('[moshi] 联机路径：', route);
    }
  }

  private startJoinTimer(): void {
    this.clearJoinTimer();
    this.joinTimer = setTimeout(() => {
      if (this.role !== 'guest' || this.inMatch || this.conn?.open) return;
      this.failSession('连接超时。请检查房间码；若双方不在同一网络，需要可用的 TURN 中继（见 CONFIG.md「联机与 TURN」）。');
    }, 25000);
  }

  private clearJoinTimer(): void {
    if (this.joinTimer !== null) {
      clearTimeout(this.joinTimer);
      this.joinTimer = null;
    }
  }

  private clearHostTimer(): void {
    if (this.hostTimer !== null) {
      clearTimeout(this.hostTimer);
      this.hostTimer = null;
    }
  }

  private failSession(message: string): void {
    this.closeCurrent();
    this.role = 'none';
    this.inMatch = false;
    this.events.onError(message);
  }

  private closeCurrentPeerOnly(): void {
    this.clearHostTimer();
    const peer = this.peer;
    this.peer = null;
    if (peer) {
      try {
        peer.destroy();
      } catch {
        // Ignore a peer that is already gone.
      }
    }
    this.conn = null;
  }

  private closeCurrent(): void {
    this.clearJoinTimer();
    this.clearHostTimer();
    const conn = this.conn;
    const peer = this.peer;
    this.conn = null;
    this.peer = null;
    this.receiveQueue = [];
    this.lastGuestInput = null;
    this.roomCode = null;
    if (conn) {
      try {
        conn.close();
      } catch {
        // Ignore close races.
      }
    }
    if (peer) {
      try {
        peer.destroy();
      } catch {
        // Ignore destroy races.
      }
    }
  }
}
