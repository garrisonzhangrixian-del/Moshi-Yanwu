import { TUNING, isExhausted } from './game/tuning';
import {
  WEAPON_DEFS,
  WEAPON_ORDER,
  attackModeCount,
  attackModeDef,
  attackPhase,
  getShieldModeLabel,
  knifeCarrySpeed,
  type WeaponId,
} from './game/weapons';
import {
  KNIFE_SLOW_PER_KNIFE,
  MAX_STUCK_KNIVES,
  type Difficulty,
  type Fighter,
} from './game/types';
import type { Sim } from './game/sim';
import {
  isValidRoomCode,
  normalizeRoomCode,
  type OnlinePanelState,
} from './net/online';

export interface StartConfig {
  playerWeapon: WeaponId;
  knifeCount: number;
  opponentWeapon: WeaponId | 'random';
  difficulty: Difficulty;
}

export interface UICallbacks {
  onStart: (config: StartConfig) => void;
  onResume: () => void;
  onPauseRestart: () => void;
  onPauseMenu: () => void;
  onRematch: () => void;
  onResultMenu: () => void;
  onToggleAudio: () => boolean;
  onOnlineHost: (weapon: WeaponId, knifeCount: number) => void;
  onOnlineJoin: (code: string, weapon: WeaponId, knifeCount: number) => void;
  onOnlineStart: () => void;
  onOnlineLeave: () => void;
}

const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  easy: '入门',
  normal: '武者',
  hard: '宗师',
};

const DIFFICULTY_ORDER: Difficulty[] = ['easy', 'normal', 'hard'];
const PLAYER_ACCENTS = ['#32d6c8', '#ff5a4b'];
const PLAYER_ACCENT_RGB = ['50, 214, 200', '255, 90, 75'];
const PLAYER_NAMES = ['青岚', '赤霄'];

function weaponIcon(id: WeaponId): string {
  const common = 'viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"';
  switch (id) {
    case 'katana':
      return `<svg ${common} aria-hidden="true"><path d="M55 9 C45 20 35 29 25 39"/><path d="M50 14 C42 23 34 31 27 36" opacity=".45"/><path d="M21 34 L30 42"/><path d="M26 40 L14 53"/><path d="M12 51 L17 56" opacity=".7"/><circle cx="13" cy="54" r="2.1"/></svg>`;
    case 'spear':
      return `<svg ${common} aria-hidden="true"><path d="M10 56 L48 18"/><path d="M48 18 L56 10 L54 22 L50 25 Z" fill="currentColor" stroke="none"/><path d="M45 22 C41 25 41 29 37 31"/><path d="M43 23 C43 27 45 30 44 33" opacity=".6"/><path d="M16 50 L19 53" opacity=".6"/></svg>`;
    case 'dagger':
      return `<svg ${common} aria-hidden="true"><path d="M50 14 L32 32"/><path d="M46 18 L33 31" opacity=".45"/><path d="M27 27 L35 35"/><path d="M32 32 L21 43"/><circle cx="20" cy="44" r="2"/></svg>`;
    case 'shield':
      return `<svg ${common} aria-hidden="true"><path d="M32 10 C41 14 50 15 54 16 C54 32 49 46 32 55 C15 46 10 32 10 16 C14 15 23 14 32 10 Z"/><circle cx="32" cy="31" r="7"/><path d="M32 19 L32 43 M20 31 L44 31" opacity=".55"/><path d="M32 10 L32 20 M32 42 L32 55" opacity=".35"/></svg>`;
    case 'rope':
      return `<svg ${common} aria-hidden="true"><path d="M11 31 C18 19 26 19 32 31 C38 43 46 43 53 31"/><path d="M11 31 L5 25 L9 23 L14 27"/><path d="M53 31 L59 37 L55 39 L50 35"/><circle cx="32" cy="31" r="2.2" fill="currentColor" stroke="none"/></svg>`;
    case 'knives':
      return `<svg ${common} aria-hidden="true"><g transform="translate(8 18)"><path d="M0 12 L12 0 L17 5 L5 17 Z" fill="currentColor" stroke="none"/><path d="M4 16 L-2 22"/></g><g transform="translate(24 28)"><path d="M0 12 L12 0 L17 5 L5 17 Z" fill="currentColor" stroke="none"/><path d="M4 16 L-2 22"/></g><g transform="translate(40 38)"><path d="M0 12 L12 0 L17 5 L5 17 Z" fill="currentColor" stroke="none"/><path d="M4 16 L-2 22"/></g></svg>`;
    case 'none':
    default:
      return `<svg ${common} aria-hidden="true"><path d="M22 32 C22 21 35 18 40 24 C45 20 51 24 49 31 L49 42 C49 50 42 55 34 55 C26 55 22 50 22 42 Z"/><path d="M30 28 L30 37 M38 27 L38 36"/></svg>`;
  }
}

function weaponName(id: WeaponId): string {
  return id === 'none' ? '空手' : WEAPON_DEFS[id].name;
}

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to the selection-based copy path below.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    return copied;
  } catch {
    return false;
  }
}

export class GameUI {
  private readonly app: HTMLElement | null;
  private mode: 'menu' | 'game' | 'result' = 'menu';
  private paused = false;

  private selectedWeapon: WeaponId = 'katana';
  private knifeCount = 3;
  private opponentWeapon: WeaponId | 'random' = 'random';
  private difficulty: Difficulty = 'normal';

  private readonly menuOverlay: HTMLElement;
  private readonly pauseOverlay: HTMLElement;
  private readonly resultOverlay: HTMLElement;
  private readonly hud: HTMLElement;
  private readonly banner: HTMLElement;
  private readonly weaponGrid: HTMLElement;
  private readonly detailEl: HTMLElement;
  private readonly hintEl: HTMLElement;
  private readonly toastLayer: HTMLElement;
  private readonly onlineOverlay: HTMLElement;
  private readonly onlineBody: HTMLElement;
  private readonly onlineQuitOverlay: HTMLElement;
  private onlineOpen = false;
  private onlineQuitOpen = false;
  private onlineState: OnlinePanelState = { status: 'idle' };
  private onlineCode = '';

  private readonly pipsP1: HTMLElement;
  private readonly pipsP2: HTMLElement;
  private readonly hpFillP1: HTMLElement;
  private readonly hpFillP2: HTMLElement;
  private readonly hpNumP1: HTMLElement;
  private readonly hpNumP2: HTMLElement;
  private readonly staminaFillP1: HTMLElement;
  private readonly staminaFillP2: HTMLElement;
  private readonly poiseRowP1: HTMLElement;
  private readonly poiseRowP2: HTMLElement;
  private readonly poiseFillP1: HTMLElement;
  private readonly poiseFillP2: HTMLElement;
  private readonly statusP1: HTMLElement;
  private readonly statusP2: HTMLElement;
  private readonly weaponP1: HTMLElement;
  private readonly weaponP2: HTMLElement;
  private readonly timerEl: HTMLElement;
  private readonly roundLabel: HTMLElement;
  private readonly resultWinner: HTMLElement;
  private readonly resultSub: HTMLElement;
  private readonly resultScore: HTMLElement;
  private readonly resultStats: HTMLElement;

  private lastWeaponKey = ['', ''];
  private lastStatusKey = ['', ''];
  private lastBannerKey = '';

  constructor(
    private readonly root: HTMLElement,
    private readonly callbacks: UICallbacks,
  ) {
    this.app = root.parentElement;
    this.root.innerHTML = this.template();
    this.menuOverlay = this.byId('menu-overlay');
    this.pauseOverlay = this.byId('pause-overlay');
    this.resultOverlay = this.byId('result-overlay');
    this.hud = this.byId('hud');
    this.banner = this.byId('phase-banner');
    this.weaponGrid = this.byId('weapon-grid');
    this.detailEl = this.byId('weapon-detail');
    this.hintEl = this.byId('hud-hint');
    this.toastLayer = this.byId('ui-toasts');
    this.onlineOverlay = this.byId('online-overlay');
    this.onlineBody = this.byId('online-body');
    this.onlineQuitOverlay = this.byId('online-quit-overlay');
    this.pipsP1 = this.byId('pips-p1');
    this.pipsP2 = this.byId('pips-p2');
    this.hpFillP1 = this.byId('hp-fill-p1');
    this.hpFillP2 = this.byId('hp-fill-p2');
    this.hpNumP1 = this.byId('hp-num-p1');
    this.hpNumP2 = this.byId('hp-num-p2');
    this.staminaFillP1 = this.byId('stamina-fill-p1');
    this.staminaFillP2 = this.byId('stamina-fill-p2');
    this.poiseRowP1 = this.byId('poise-row-p1');
    this.poiseRowP2 = this.byId('poise-row-p2');
    this.poiseFillP1 = this.byId('poise-fill-p1');
    this.poiseFillP2 = this.byId('poise-fill-p2');
    this.statusP1 = this.byId('status-p1');
    this.statusP2 = this.byId('status-p2');
    this.weaponP1 = this.byId('weapon-p1');
    this.weaponP2 = this.byId('weapon-p2');
    this.timerEl = this.byId('timer');
    this.roundLabel = this.byId('round-label');
    this.resultWinner = this.byId('result-winner');
    this.resultSub = this.byId('result-sub');
    this.resultScore = this.byId('result-score');
    this.resultStats = this.byId('result-stats');

    this.renderCards();
    this.renderDetail();
    this.bindStaticEvents();
    this.enterMenu();
  }

  private byId<T extends HTMLElement = HTMLElement>(id: string): T {
    const el = this.root.querySelector(`#${id}`);
    if (!el) throw new Error(`Missing UI element #${id}`);
    return el as T;
  }

  private template(): string {
    const panel = (index: number) => {
      const n = index + 1;
      return `
        <section class="hud-player ${index === 0 ? 'left' : 'right'}" id="panel-p${n}" style="--accent:${PLAYER_ACCENTS[index]}; --accent-rgb:${PLAYER_ACCENT_RGB[index]}">
          <div class="hud-player-head">
            <span class="hud-side">P${n}</span>
            <span class="hud-name">${PLAYER_NAMES[index]}</span>
            <span class="hud-weapon" id="weapon-p${n}"><span class="weapon-icon"></span><span class="weapon-name">打刀</span></span>
          </div>
          <div class="bar hp" id="hp-bar-p${n}">
            <div class="bar-fill" id="hp-fill-p${n}"></div>
            <span class="bar-num" id="hp-num-p${n}">100</span>
          </div>
          <div class="bar stamina" id="stamina-bar-p${n}">
            <div class="bar-fill" id="stamina-fill-p${n}"></div>
          </div>
          <div class="bar poise" id="poise-row-p${n}">
            <div class="bar-fill" id="poise-fill-p${n}"></div>
          </div>
          <div class="status-row" id="status-p${n}"></div>
        </section>`;
    };

    return `
      <div class="overlay menu" id="menu-overlay">
        <div class="menu-inner">
          <header class="menu-head">
            <div class="menu-kicker"><span class="kicker-line"></span>东方冷兵器演武<span class="kicker-line"></span></div>
            <div class="menu-title-row">
              <div>
                <h1 class="menu-title">墨石演武</h1>
                <p class="menu-sub">MOSHI YANWU · 2.5D 冷兵器竞技</p>
              </div>
              <div class="seal" aria-hidden="true">刃</div>
            </div>
            <p class="menu-tagline">执刃 · 掷刃 · 夺刃</p>
          </header>

          <div class="menu-main">
            <section class="weapon-select" aria-label="选择兵器">
              <div class="section-label">选择你的兵器 <span>WEAPON</span></div>
              <div class="weapon-grid" id="weapon-grid"></div>
              <div class="menu-note">单兵器出阵：盾牌会自动回手，绳刃的长甩会自动收绳；其余兵器掷出后需亲手拾回。</div>
            </section>
            <aside class="weapon-detail" id="weapon-detail" aria-live="polite"></aside>
          </div>

          <footer class="menu-footer">
            <div class="footer-keys">
              <span><kbd>WASD</kbd> 移动</span>
              <span><kbd>鼠标</kbd> 瞄准</span>
              <span><kbd>左键</kbd> 攻击</span>
              <span><kbd>右键</kbd> 投掷</span>
              <span><kbd>空格</kbd> 闪避</span>
              <span><kbd>F</kbd> 变招</span>
              <span><kbd>Q</kbd> 盾式</span>
              <span><kbd>R</kbd> 拔刀</span>
              <span><kbd>E</kbd> 拾取</span>
              <span><kbd>M</kbd> 音效</span>
            </div>
            <div class="footer-side">
              <button type="button" class="audio-btn" id="menu-audio-btn" aria-pressed="true" title="音效开启（M）">♪ 音效：开</button>
              <div class="footer-meta">每回合 99 秒 · 三局两胜</div>
            </div>
          </footer>
        </div>
      </div>

      <div class="hud" id="hud">
        <div class="hud-top">
          ${panel(0)}
          <div class="hud-center">
            <div class="hud-center-row">
              <div class="round-pips left" id="pips-p1"></div>
              <div class="timer" id="timer">1:39</div>
              <div class="round-pips right" id="pips-p2"></div>
            </div>
            <div class="round-label" id="round-label">第 1 回合</div>
          </div>
          ${panel(1)}
        </div>
        <div class="hud-bottom">
          <div class="hud-hint" id="hud-hint"></div>
        </div>
      </div>

      <div class="phase-banner" id="phase-banner" aria-live="polite"></div>
      <div class="ui-toasts" id="ui-toasts"></div>

      <div class="overlay pause" id="pause-overlay">
        <div class="panel pause-panel">
          <div class="panel-kicker">PAUSED</div>
          <h2>暂歇</h2>
          <p class="panel-copy">刀已入鞘，擂台还在等你。</p>
          <div class="pause-actions">
            <button type="button" class="btn primary" id="resume-btn">继续演武</button>
            <button type="button" class="btn" id="restart-btn">重新开始本局</button>
            <button type="button" class="btn ghost" id="pause-menu-btn">返回兵器谱</button>
          </div>
          <div class="pause-keys">
            <span><kbd>WASD</kbd> 移动</span>
            <span><kbd>左键</kbd> 攻击</span>
            <span><kbd>右键</kbd> 瞄准投掷</span>
            <span><kbd>空格</kbd> 闪避</span>
            <span><kbd>Shift</kbd> 格挡</span>
            <span><kbd>F</kbd> 变招</span>
            <span><kbd>Q</kbd> 盾式</span>
            <span><kbd>M</kbd> 音效</span>
          </div>
          <div class="panel-audio">
            <button type="button" class="audio-btn" id="pause-audio-btn" aria-pressed="true" title="音效开启（M）">♪ 音效：开</button>
          </div>
        </div>
      </div>

      <div class="overlay online" id="online-overlay" role="dialog" aria-modal="true" aria-labelledby="online-title">
        <div class="panel online-panel">
          <div class="panel-kicker">FRIEND DUEL · FREE P2P</div>
          <h2 class="online-title" id="online-title">好友联机</h2>
          <p class="online-sub">房间码直连 · WebRTC · 免费公共信令</p>
          <div id="online-body"></div>
          <p class="online-note">联机期间不可暂停，按 Esc 可打开退出对话框。当前为房主权威同步，延迟取决于双方网络；请使用支持 WebRTC 的现代浏览器，并在同一页面版本上游玩。</p>
        </div>
      </div>

      <div class="overlay pause" id="online-quit-overlay" role="dialog" aria-modal="true" aria-labelledby="online-quit-title">
        <div class="panel pause-panel">
          <div class="panel-kicker">ONLINE · 联机中</div>
          <h2 id="online-quit-title">离开联机？</h2>
          <p class="panel-copy">联机对战无法暂停。离开后本场对局会结束，好友会收到断线提示。</p>
          <div class="pause-actions">
            <button type="button" class="btn primary" id="online-quit-continue">继续对战</button>
            <button type="button" class="btn ghost" id="online-quit-leave">离开房间</button>
          </div>
        </div>
      </div>

      <div class="overlay result" id="result-overlay">
        <div class="panel result-panel">
          <div class="panel-kicker">FINAL · 演武终了</div>
          <div class="result-winner" id="result-winner">青岚 胜</div>
          <div class="result-sub" id="result-sub">三局两胜</div>
          <div class="result-score" id="result-score">2 : 0</div>
          <div class="result-stats" id="result-stats"></div>
          <div class="result-actions">
            <button type="button" class="btn primary" id="rematch-btn">再战一场</button>
            <button type="button" class="btn ghost" id="result-menu-btn">返回兵器谱</button>
          </div>
          <div class="panel-audio">
            <button type="button" class="audio-btn" id="result-audio-btn" aria-pressed="true" title="音效开启（M）">♪ 音效：开</button>
          </div>
        </div>
      </div>
    `;
  }

  // ---------------------------------------------------------------------------
  // Menu
  // ---------------------------------------------------------------------------

  private renderCards(): void {
    this.weaponGrid.innerHTML = WEAPON_ORDER.map((id) => {
      const def = WEAPON_DEFS[id];
      const selected = id === this.selectedWeapon;
      return `
        <button type="button" class="weapon-card ${selected ? 'selected' : ''}" data-weapon="${id}" aria-pressed="${selected}">
          <span class="weapon-card-icon">${weaponIcon(id)}</span>
          <span class="weapon-card-copy">
            <span class="weapon-card-name">${def.name}</span>
          </span>
          <span class="weapon-card-mark" aria-hidden="true"></span>
        </button>`;
    }).join('');
  }

  private updateCardSelection(): void {
    this.weaponGrid.querySelectorAll<HTMLButtonElement>('.weapon-card').forEach((card) => {
      const id = card.dataset.weapon;
      const selected = id === this.selectedWeapon;
      card.classList.toggle('selected', selected);
      card.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
  }

  private renderDetail(): void {
    const def = WEAPON_DEFS[this.selectedWeapon];
    const opponentOptions = [
      `<option value="random">随机对手</option>`,
      ...WEAPON_ORDER.map(
        (id) => `<option value="${id}">${WEAPON_DEFS[id].name}</option>`,
      ),
    ].join('');

    const knifePicker = this.selectedWeapon === 'knives'
      ? `
        <div class="knife-picker">
          <div class="knife-picker-head">
            <span>携带数量</span>
            <span class="knife-picker-hint">数量越多移速越慢，但弹药更足</span>
          </div>
          <div class="knife-count-row" role="group" aria-label="飞刀携带数量">
            ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="count-btn ${n === this.knifeCount ? 'active' : ''}" data-count="${n}" aria-pressed="${n === this.knifeCount}">${n}</button>`).join('')}
          </div>
        </div>`
      : '';

    this.detailEl.innerHTML = `
      <div class="detail-head">
        <div class="detail-icon">${weaponIcon(this.selectedWeapon)}</div>
        <div class="detail-title">
          <h2>${def.name}</h2>
        </div>
        <div class="detail-seal" aria-hidden="true">${this.selectedWeapon === 'knives' ? '飞' : '武'}</div>
      </div>
      <p class="detail-desc">${def.description}</p>
      <div class="rating-grid">
        <div class="rating-speed"><span>持械移速</span><strong>${def.ratings.speed}</strong></div>
        <div><span>伤害</span><strong>${def.ratings.power}</strong></div>
        <div><span>射程</span><strong>${def.ratings.range}</strong></div>
        <div><span>收招</span><strong>${def.ratings.recovery}</strong></div>
      </div>
      <div class="detail-controls">
        <div class="section-label small">招式 <span>MOVES</span></div>
        <ul>${def.controls.map((line) => `<li>${line}</li>`).join('')}</ul>
      </div>
      ${knifePicker}
      <div class="match-setup">
        <label class="setup-field">
          <span>对手兵器</span>
          <select id="opponent-select" aria-label="对手兵器">${opponentOptions}</select>
        </label>
        <div class="setup-field">
          <span>对手强度</span>
          <div class="diff-row" role="group" aria-label="对手强度">
            ${DIFFICULTY_ORDER.map((d) => `<button type="button" class="diff-btn ${d === this.difficulty ? 'active' : ''}" data-diff="${d}" aria-pressed="${d === this.difficulty}">${DIFFICULTY_LABEL[d]}</button>`).join('')}
          </div>
        </div>
      </div>
      <div class="action-row">
        <button type="button" class="start-btn" id="start-btn">
          <span>开始演武</span>
          <small>进入墨石擂台</small>
        </button>
        <button type="button" class="friend-btn" id="friend-btn" title="用房间码和好友 P2P 联机">
          <span>好友联机</span>
          <small>FREE P2P</small>
        </button>
      </div>
    `;

    const select = this.detailEl.querySelector<HTMLSelectElement>('#opponent-select');
    if (select) {
      select.value = this.opponentWeapon;
      select.addEventListener('change', () => {
        this.opponentWeapon = select.value as WeaponId | 'random';
      });
    }
    const start = this.detailEl.querySelector<HTMLButtonElement>('#start-btn');
    start?.addEventListener('click', () => {
      this.callbacks.onStart({
        playerWeapon: this.selectedWeapon,
        knifeCount: this.knifeCount,
        opponentWeapon: this.opponentWeapon,
        difficulty: this.difficulty,
      });
    });
    this.detailEl.querySelector<HTMLButtonElement>('#friend-btn')?.addEventListener('click', () => {
      this.openOnlineOverlay();
    });
    this.detailEl.querySelectorAll<HTMLButtonElement>('.diff-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const value = btn.dataset.diff as Difficulty;
        this.difficulty = value;
        this.detailEl.querySelectorAll<HTMLButtonElement>('.diff-btn').forEach((b) => {
          const active = b.dataset.diff === value;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
      });
    });
    this.detailEl.querySelectorAll<HTMLButtonElement>('.count-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const value = Number(btn.dataset.count);
        this.knifeCount = value;
        this.detailEl.querySelectorAll<HTMLButtonElement>('.count-btn').forEach((b) => {
          const active = Number(b.dataset.count) === value;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
      });
    });
  }

  private bindStaticEvents(): void {
    this.weaponGrid.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | null;
      const card = target?.closest<HTMLButtonElement>('.weapon-card');
      if (!card) return;
      const id = card.dataset.weapon as WeaponId | undefined;
      if (!id) return;
      this.selectedWeapon = id;
      this.updateCardSelection();
      this.renderDetail();
    });

    this.byId<HTMLButtonElement>('resume-btn').addEventListener('click', () => this.callbacks.onResume());
    this.byId<HTMLButtonElement>('restart-btn').addEventListener('click', () => this.callbacks.onPauseRestart());
    this.byId<HTMLButtonElement>('pause-menu-btn').addEventListener('click', () => this.callbacks.onPauseMenu());
    this.byId<HTMLButtonElement>('online-quit-continue').addEventListener('click', () => this.toggleOnlineQuit(false));
    this.byId<HTMLButtonElement>('online-quit-leave').addEventListener('click', () => {
      this.toggleOnlineQuit(false);
      this.callbacks.onOnlineLeave();
    });
    this.byId<HTMLButtonElement>('rematch-btn').addEventListener('click', () => this.callbacks.onRematch());
    this.byId<HTMLButtonElement>('result-menu-btn').addEventListener('click', () => this.callbacks.onResultMenu());
    this.root.querySelectorAll<HTMLButtonElement>('.audio-btn').forEach((btn) => {
      btn.addEventListener('click', () => this.handleAudioToggle());
    });
  }

  private handleAudioToggle(): void {
    const enabled = this.callbacks.onToggleAudio();
    this.setAudioEnabled(enabled);
  }

  /** Keep every audio toggle button in sync with the global mute state. */
  setAudioEnabled(enabled: boolean): void {
    this.root.querySelectorAll<HTMLButtonElement>('.audio-btn').forEach((btn) => {
      btn.textContent = enabled ? '♪ 音效：开' : '♪ 音效：关';
      btn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      btn.classList.toggle('muted', !enabled);
      btn.title = enabled ? '音效开启（M）' : '音效关闭（M）';
    });
  }

  // ---------------------------------------------------------------------------
  // Online lobby (free P2P via PeerJS public signaling + WebRTC)
  // ---------------------------------------------------------------------------

  openOnlineOverlay(errorMessage?: string): void {
    this.onlineOpen = true;
    this.onlineCode = '';
    this.onlineState = errorMessage ? { status: 'error', message: errorMessage } : { status: 'idle' };
    this.onlineOverlay.classList.add('visible');
    this.renderOnlinePanel();
  }

  closeOnlineOverlay(): void {
    this.onlineOpen = false;
    this.onlineState = { status: 'idle' };
    this.onlineCode = '';
    this.onlineOverlay.classList.remove('visible');
  }

  updateOnlinePanel(state: OnlinePanelState): void {
    this.onlineState = { ...state };
    if (this.onlineOpen) this.renderOnlinePanel();
  }

  isOnlineOverlayOpen(): boolean {
    return this.onlineOpen;
  }

  /** The in-match Esc dialog. Opening it never pauses the authoritative host. */
  toggleOnlineQuit(force?: boolean): void {
    const next = (force ?? !this.onlineQuitOpen) && this.mode === 'game';
    this.onlineQuitOpen = next;
    this.onlineQuitOverlay.classList.toggle('visible', next);
    if (next) (document.activeElement as HTMLElement | null)?.blur();
  }

  isOnlineQuitOpen(): boolean {
    return this.onlineQuitOpen;
  }

  private renderOnlinePanel(): void {
    const state = this.onlineState;
    const ownName = weaponName(this.selectedWeapon);
    const ownLoadout = this.selectedWeapon === 'knives' ? `${ownName} × ${this.knifeCount}` : ownName;
    const opponentName = state.opponentWeapon ? weaponName(state.opponentWeapon) : '待定';
    const code = escapeHtml(state.roomCode ?? '');
    const message = escapeHtml(state.message ?? '');

    const loadout = `
      <div class="online-loadout">
        <span>你的兵器</span>
        <strong>${escapeHtml(ownLoadout)}</strong>
      </div>
    `;

    let body = '';
    switch (state.status) {
      case 'creating':
        body = `
          <div class="online-wait">
            <div class="online-spinner" aria-hidden="true"></div>
            <p class="online-label">房间码</p>
            <div class="online-room-code">${code || '····'}</div>
            <p class="online-status">${message || '正在创建房间…'}</p>
          </div>
          <div class="online-buttons">
            <button type="button" class="btn ghost" id="online-leave-btn">取消</button>
          </div>
        `;
        break;

      case 'waiting':
        body = `
          <div class="online-wait">
            <p class="online-label">房间码</p>
            <div class="online-room-code" id="online-room-code">${code}</div>
            <button type="button" class="online-copy-btn" id="online-copy-btn">复制房间码</button>
            <p class="online-status">${message || '等待好友加入…'}</p>
          </div>
          <div class="online-buttons">
            <button type="button" class="btn ghost" id="online-leave-btn">取消房间</button>
          </div>
        `;
        break;

      case 'connecting':
        body = `
          <div class="online-wait">
            <div class="online-spinner" aria-hidden="true"></div>
            <p class="online-label">房间码</p>
            <div class="online-room-code">${code}</div>
            <p class="online-status">${message || '正在连接房间…'}</p>
          </div>
          <div class="online-buttons">
            <button type="button" class="btn ghost" id="online-leave-btn">取消</button>
          </div>
        `;
        break;

      case 'connected-host':
        body = `
          <p class="online-label">房间码 <span>${code}</span></p>
          <div class="online-versus">
            <div><small>你</small><strong>${escapeHtml(ownName)}</strong></div>
            <em>VS</em>
            <div><small>好友</small><strong>${escapeHtml(opponentName)}</strong></div>
          </div>
          <p class="online-status online-success">${message || '好友已加入，可以开始对战。'}</p>
          <div class="online-buttons">
            <button type="button" class="btn primary" id="online-start-btn">开始对战</button>
            <button type="button" class="btn ghost" id="online-leave-btn">离开房间</button>
          </div>
        `;
        break;

      case 'connected-guest':
        body = `
          <p class="online-label">房间码 <span>${code}</span></p>
          <div class="online-versus">
            <div><small>你</small><strong>${escapeHtml(ownName)}</strong></div>
            <em>VS</em>
            <div><small>房主</small><strong>${escapeHtml(opponentName)}</strong></div>
          </div>
          <p class="online-status">${message || '已连接房主，等待房主开始对战…'}</p>
          <div class="online-buttons">
            <button type="button" class="btn ghost" id="online-leave-btn">离开房间</button>
          </div>
        `;
        break;

      case 'error':
        body = `
          <p class="online-status online-error">${message || '联机发生错误，请重试。'}</p>
          <div class="online-buttons">
            <button type="button" class="btn" id="online-retry-btn">重新尝试</button>
            <button type="button" class="btn ghost" id="online-leave-btn">关闭</button>
          </div>
        `;
        break;

      case 'idle':
      default:
        body = `
          <div class="online-join-row">
            <input
              id="online-code-input"
              class="online-code-input"
              type="text"
              inputmode="text"
              autocomplete="off"
              autocapitalize="characters"
              spellcheck="false"
              maxlength="4"
              placeholder="房间码"
              aria-label="房间码"
              value="${escapeHtml(this.onlineCode)}"
            >
            <button type="button" class="btn" id="online-join-btn">加入房间</button>
          </div>
          <div class="online-divider"><span>或</span></div>
          <button type="button" class="btn primary online-create-btn" id="online-create-btn">创建新房间</button>
          <p class="online-help">先选好兵器再进入房间。房主创建房间后把 4 位房间码发给好友；好友在另一台设备或窗口打开同一网址，选择兵器后输入房间码加入。兵器在联机期间锁定。</p>
        `;
        break;
    }

    this.onlineBody.innerHTML = loadout + body;
    this.bindOnlinePanel();
  }

  private bindOnlinePanel(): void {
    const $ = <T extends HTMLElement>(selector: string) =>
      this.onlineBody.querySelector<T>(selector);

    const codeInput = $<HTMLInputElement>('#online-code-input');
    const joinBtn = $<HTMLButtonElement>('#online-join-btn');

    const join = () => {
      const code = normalizeRoomCode(codeInput?.value ?? this.onlineCode);
      if (!isValidRoomCode(code)) {
        this.onlineState = { status: 'error', message: '请输入 4 位房间码（字母或数字）。' };
        this.renderOnlinePanel();
        return;
      }
      this.onlineCode = code;
      this.onlineState = { status: 'connecting', roomCode: code, message: '正在连接房间…' };
      this.renderOnlinePanel();
      this.callbacks.onOnlineJoin(code, this.selectedWeapon, this.knifeCount);
    };

    if (codeInput) {
      codeInput.addEventListener('input', () => {
        const normalized = normalizeRoomCode(codeInput.value);
        if (codeInput.value !== normalized) codeInput.value = normalized;
        this.onlineCode = normalized;
      });
      codeInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          join();
        }
      });
    }
    joinBtn?.addEventListener('click', join);

    $<HTMLButtonElement>('#online-create-btn')?.addEventListener('click', () => {
      this.onlineState = { status: 'creating', message: '正在创建房间…' };
      this.renderOnlinePanel();
      this.callbacks.onOnlineHost(this.selectedWeapon, this.knifeCount);
    });

    $<HTMLButtonElement>('#online-start-btn')?.addEventListener('click', () => {
      this.callbacks.onOnlineStart();
    });

    const leave = () => this.callbacks.onOnlineLeave();
    $<HTMLButtonElement>('#online-leave-btn')?.addEventListener('click', leave);

    $<HTMLButtonElement>('#online-retry-btn')?.addEventListener('click', () => {
      this.onlineState = { status: 'idle' };
      this.renderOnlinePanel();
    });

    const copyBtn = $<HTMLButtonElement>('#online-copy-btn');
    copyBtn?.addEventListener('click', () => {
      const roomCode = this.onlineState.roomCode;
      if (!roomCode) return;
      void copyText(roomCode).then((copied) => {
        if (!copied || !copyBtn.isConnected) return;
        copyBtn.textContent = '已复制';
        setTimeout(() => {
          if (copyBtn.isConnected) copyBtn.textContent = '复制房间码';
        }, 1400);
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Mode switching
  // ---------------------------------------------------------------------------

  private setMode(mode: 'menu' | 'game' | 'result'): void {
    this.mode = mode;
    this.root.dataset.mode = mode;
    if (this.app) this.app.dataset.mode = mode;
    this.menuOverlay.classList.toggle('visible', mode === 'menu');
    this.hud.classList.toggle('visible', mode === 'game');
    this.resultOverlay.classList.toggle('visible', mode === 'result');
    this.pauseOverlay.classList.remove('visible');
    this.paused = false;
    if (this.app) this.app.dataset.paused = 'false';
    this.onlineOverlay.classList.remove('visible');
    this.onlineOpen = false;
    this.onlineState = { status: 'idle' };
    this.onlineCode = '';
    this.onlineQuitOverlay.classList.remove('visible');
    this.onlineQuitOpen = false;
    if (mode !== 'game') {
      this.banner.classList.remove('visible');
      this.lastBannerKey = '';
    }
    if (mode !== 'menu') {
      (document.activeElement as HTMLElement | null)?.blur();
    }
  }

  enterMenu(): void {
    this.setMode('menu');
  }

  enterGame(): void {
    this.setMode('game');
    this.lastWeaponKey = ['', ''];
    this.lastStatusKey = ['', ''];
    this.lastBannerKey = '';
    this.banner.classList.remove('visible');
  }

  enterResult(sim: Sim, options: { online?: boolean; localIndex?: 0 | 1 } = {}): void {
    const winnerIndex = sim.state.matchWinner;
    const cfg = sim.state.config;
    const winner = winnerIndex === null ? null : sim.fighters[winnerIndex];
    const online = options.online === true;
    const localIndex = options.localIndex ?? 0;
    this.setMode('result');
    this.resultWinner.textContent = winner ? `${winner.name} 胜` : '演武终了';
    this.resultWinner.style.color = winner ? winner.accent : '#f3e7ce';
    this.resultWinner.dataset.winner = String(winnerIndex ?? '');
    this.resultSub.textContent = cfg
      ? online
        ? `好友联机 · ${WEAPON_DEFS[cfg.playerWeapon].name} 对 ${WEAPON_DEFS[sim.state.resolvedOpponent ?? 'katana'].name}`
        : `${DIFFICULTY_LABEL[cfg.difficulty]}对手 · ${WEAPON_DEFS[cfg.playerWeapon].name} 对 ${WEAPON_DEFS[sim.state.resolvedOpponent ?? 'katana'].name}`
      : '三局两胜';
    this.resultScore.textContent = `${sim.state.wins[0]} : ${sim.state.wins[1]}`;
    this.resultStats.innerHTML =
      winnerIndex === null
        ? `<span>演武终了</span><span>双方暂歇，不分高下</span>`
        : winnerIndex === localIndex
          ? `<span>你赢了</span><span>兵器未失，锋芒正盛</span>`
          : `<span>对手赢了</span><span>记下这招，再来一局</span>`;
    const rematch = this.byId<HTMLButtonElement>('rematch-btn');
    rematch.style.display = online ? 'none' : '';
  }

  setPaused(paused: boolean): void {
    if (this.mode !== 'game') {
      this.paused = false;
      this.pauseOverlay.classList.remove('visible');
      if (this.app) this.app.dataset.paused = 'false';
      return;
    }
    this.paused = paused;
    this.pauseOverlay.classList.toggle('visible', paused);
    if (this.app) this.app.dataset.paused = paused ? 'true' : 'false';
    if (paused) {
      (document.activeElement as HTMLElement | null)?.blur();
    }
  }

  isPaused(): boolean {
    return this.paused;
  }

  isMenuOpen(): boolean {
    return this.mode === 'menu';
  }

  // ---------------------------------------------------------------------------
  // HUD
  // ---------------------------------------------------------------------------

  update(sim: Sim): void {
    if (this.mode !== 'game') return;

    const f0 = sim.fighters[0];
    const f1 = sim.fighters[1];
    this.updatePanel(0, f0);
    this.updatePanel(1, f1);

    this.timerEl.textContent = formatTime(sim.state.timer);
    this.timerEl.classList.toggle('hurry', sim.state.phase === 'active' && sim.state.timer <= 10);
    this.roundLabel.textContent = `第 ${sim.state.round} 回合`;
    this.updatePips(this.pipsP1, sim.state.wins[0]);
    this.updatePips(this.pipsP2, sim.state.wins[1]);

    this.updateBanner(sim);
  }

  private updatePips(container: HTMLElement, wins: number): void {
    if (container.children.length !== 2) {
      container.innerHTML = '<span></span><span></span>';
    }
    for (let i = 0; i < 2; i++) {
      const el = container.children[i] as HTMLElement;
      el.classList.toggle('won', i < wins);
    }
  }

  private updatePanel(index: 0 | 1, f: Fighter): void {
    const accent = PLAYER_ACCENTS[index];
    const hp = clampNumber(f.hp, 0, f.maxHp);
    const stamina = clampNumber(f.stamina, 0, TUNING.stamina.max);
    const staminaPct = (stamina / TUNING.stamina.max) * 100;
    const hpFill = index === 0 ? this.hpFillP1 : this.hpFillP2;
    const hpNum = index === 0 ? this.hpNumP1 : this.hpNumP2;
    const staminaFill = index === 0 ? this.staminaFillP1 : this.staminaFillP2;
    const poiseRow = index === 0 ? this.poiseRowP1 : this.poiseRowP2;
    const poiseFill = index === 0 ? this.poiseFillP1 : this.poiseFillP2;
    const statusEl = index === 0 ? this.statusP1 : this.statusP2;
    const weaponEl = index === 0 ? this.weaponP1 : this.weaponP2;

    hpFill.style.width = `${(hp / f.maxHp) * 100}%`;
    hpNum.textContent = `${Math.ceil(hp)}`;
    hpFill.parentElement?.classList.toggle('low', hp > 0 && hp <= 30);
    staminaFill.style.width = `${staminaPct}%`;
    staminaFill.parentElement?.classList.toggle('low', stamina < TUNING.stamina.dodgeCost);
    staminaFill.parentElement?.classList.toggle('empty', isExhausted(stamina));

    // 盾势条已被统一的体力格挡取代；保留 DOM 但始终隐藏。
    poiseRow.classList.remove('visible');
    void poiseFill;

    const weaponKey = f.weapon;
    if (this.lastWeaponKey[index] !== weaponKey) {
      this.lastWeaponKey[index] = weaponKey;
      weaponEl.innerHTML = `<span class="weapon-icon">${weaponIcon(f.weapon)}</span><span class="weapon-name">${weaponName(f.weapon)}</span>`;
      weaponEl.style.setProperty('--accent', accent);
    }

    const statusHtml = this.buildStatusHtml(f);
    if (this.lastStatusKey[index] !== statusHtml) {
      this.lastStatusKey[index] = statusHtml;
      statusEl.innerHTML = statusHtml;
    }
  }

  private buildStatusHtml(f: Fighter): string {
    let html = '';
    const carry =
      f.weapon === 'knives'
        ? f.ammo <= 0
          ? WEAPON_DEFS.none.carrySpeed
          : knifeCarrySpeed(f.ammo)
        : f.weapon === 'none'
          ? WEAPON_DEFS.none.carrySpeed
          : WEAPON_DEFS[f.weapon].carrySpeed;
    const effectiveSpeed =
      carry * (1 - Math.min(MAX_STUCK_KNIVES, f.stuckKnives) * KNIFE_SLOW_PER_KNIFE);
    html += `<span class="chip chip-speed">移速 ×${effectiveSpeed.toFixed(2)}</span>`;
    const weaponDef = WEAPON_DEFS[f.weapon];
    if (attackModeCount(weaponDef) > 1) {
      const mode = attackModeDef(weaponDef, f.attackModeIndex);
      html += `<span class="chip chip-stance">${mode.label} <kbd>F</kbd></span>`;
    }
    if (f.weapon === 'shield') {
      html += `<span class="chip chip-mode">盾 · ${getShieldModeLabel(f.shieldMode)}</span>`;
    }
    if (f.weapon === 'knives') {
      const pips = Array.from({ length: 5 }, (_, i) => `<i class="${i < f.ammo ? 'full' : ''}"></i>`).join('');
      html += `<span class="chip chip-ammo"><span class="chip-label">飞刀</span><span class="ammo-pips">${pips}</span></span>`;
    }
    if (f.weapon === 'none') {
      html += `<span class="chip chip-unarmed">空手 · 推击</span>`;
    }
    const stuck = Math.min(MAX_STUCK_KNIVES, f.stuckKnives);
    if (stuck > 0) {
      html += `<span class="chip chip-danger">插刀 ×${stuck}</span>`;
      html += `<span class="chip chip-warn">闪避 -${stuck * 2} 生</span>`;
    }
    if (f.bleedStacks.length > 0) {
      const remaining = Math.max(...f.bleedStacks.map((s) => s.time));
      html += `<span class="chip chip-bleed">流血 ×${f.bleedStacks.length} ${remaining.toFixed(1)}s</span>`;
    }
    if (f.pullElapsed !== null) {
      html += `<span class="chip chip-busy">拔刀中</span>`;
    }
    if (f.weapon === 'knives' && f.ammo <= 0) {
      html += `<span class="chip chip-unarmed">飞刀用尽</span>`;
    }
    if (f.attack && f.attack.def.kind === 'lash' && attackPhase(f.attack.def, f.attack.elapsed) === 'recovery') {
      html += `<span class="chip chip-warn">收绳中</span>`;
    }
    if (isExhausted(f.stamina)) {
      html += `<span class="chip chip-danger">力竭</span>`;
    }
    if (f.guardPhase === 'startup') html += `<span class="chip chip-busy">举架中</span>`;
    else if (f.guardPhase === 'active') html += `<span class="chip chip-mode">格挡</span>`;
    return html;
  }

  private updateBanner(sim: Sim): void {
    const phase = sim.state.phase;
    const phaseTime = sim.state.phaseTime;
    let key = '';
    let html = '';
    let variant = '';

    if (phase === 'intro') {
      key = `intro-${sim.state.round}`;
      variant = 'intro';
      html = `<div class="banner-kicker">ROUND ${sim.state.round}</div><div class="banner-title">第 ${sim.state.round} 回合</div><div class="banner-sub">预备</div>`;
    } else if (phase === 'active' && sim.state.phaseTime < 0.78) {
      key = `go-${sim.state.round}`;
      variant = 'go';
      html = `<div class="banner-title skip-kicker">开战</div>`;
    } else if (phase === 'roundEnd') {
      key = `end-${sim.state.round}`;
      variant = 'end';
      const winnerName = sim.state.roundWinner === null
        ? '平分秋色'
        : sim.fighters[sim.state.roundWinner].name;
      const sub = sim.state.roundReason === 'time' ? '时间到 · 判定' : sim.state.roundWinner === null ? '无人退让' : '击倒';
      html = `<div class="banner-kicker">ROUND ${sim.state.round}</div><div class="banner-title">${winnerName}</div><div class="banner-sub">${sub}</div>`;
    }

    if (!key) {
      if (this.lastBannerKey !== '') {
        this.lastBannerKey = '';
        this.banner.classList.remove('visible');
      }
      return;
    }
    if (key === this.lastBannerKey) return;
    this.lastBannerKey = key;
    this.banner.innerHTML = html;
    this.banner.className = `phase-banner visible ${variant}`;
  }

  setHint(text: string): void {
    if (this.hintEl.textContent !== text) this.hintEl.textContent = text;
  }

  /** Small transient message shown under the HUD. Used sparingly. */
  toast(text: string): void {
    const el = document.createElement('div');
    el.className = 'ui-toast';
    el.textContent = text;
    this.toastLayer.appendChild(el);
    window.setTimeout(() => {
      el.classList.add('out');
      window.setTimeout(() => el.remove(), 500);
    }, 1700);
  }
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
