/**
 * WebRTC ICE 服务器配置（STUN / TURN）。
 *
 * 跨网络联机失败的常见原因：两端之间无法直连（对称 NAT、运营商 CGNAT、校园/公司网络封 UDP），
 * 此时必须有 TURN 中继。PeerJS 默认只带一组 UDP 3478 的公共 TURN，既不保证可用，也过不了封 UDP 的网络。
 *
 * 配置来源，优先级从高到低：
 *   1. URL 参数       ?ice=<JSON 数组>      （临时测试用；?relay=1 强制只走中继，用来验证 TURN 是否真的可用）
 *   2. localStorage   moshi.ice = <JSON 数组>
 *   3. 构建变量       VITE_ICE_SERVERS=<JSON 数组>
 *   4. 构建变量       VITE_TURN_CREDENTIALS_URL=<返回 JSON 数组的地址>（例如 Metered 的 /api/v1/turn/credentials?apiKey=…）
 *   5. 内置默认       Google / Cloudflare STUN + PeerJS 社区 TURN
 * 详见 CONFIG.md「联机与 TURN」。
 */

export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
  {
    urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'],
    username: 'peerjs',
    credential: 'peerjsp',
  },
];

function parseServers(raw: string | null | undefined): RTCIceServer[] | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value) || value.length === 0) return null;
    const ok = value.every((item) => typeof item === 'object' && item !== null && 'urls' in item);
    return ok ? (value as RTCIceServer[]) : null;
  } catch {
    return null;
  }
}

function readParam(name: string): string | null {
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

let fetched: RTCIceServer[] | null = null;

/** 构建时配置了凭证接口则提前取一次（页面加载时就开始，用户点「好友联机」时通常已就绪）。 */
export function prefetchIceServers(): void {
  const url = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_TURN_CREDENTIALS_URL;
  if (!url || fetched) return;
  fetch(url)
    .then((res) => (res.ok ? res.text() : null))
    .then((text) => {
      const parsed = parseServers(text);
      if (parsed) fetched = parsed;
    })
    .catch(() => {
      // 取不到就继续使用静态配置。
    });
}

export function getIceConfig(): RTCConfiguration {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem('moshi.ice');
  } catch {
    stored = null;
  }
  const servers =
    parseServers(readParam('ice')) ??
    parseServers(stored) ??
    parseServers(env.VITE_ICE_SERVERS) ??
    fetched ??
    DEFAULT_ICE_SERVERS;
  const config: RTCConfiguration = { iceServers: servers, iceCandidatePoolSize: 2 };
  if (readParam('relay') === '1') config.iceTransportPolicy = 'relay';
  return config;
}

/** 连接建立后查看实际走的路径：host / srflx 为直连，relay 为 TURN 中继。 */
export async function describeRoute(pc: RTCPeerConnection | null | undefined): Promise<string | null> {
  if (!pc) return null;
  try {
    const stats = await pc.getStats();
    let pairId: string | null = null;
    stats.forEach((report) => {
      if (report.type === 'transport' && (report as { selectedCandidatePairId?: string }).selectedCandidatePairId) {
        pairId = (report as { selectedCandidatePairId: string }).selectedCandidatePairId;
      }
    });
    let local: string | null = null;
    stats.forEach((report) => {
      if (report.type === 'candidate-pair' && (report.id === pairId || (report as { selected?: boolean }).selected)) {
        const lc = stats.get((report as { localCandidateId: string }).localCandidateId) as
          | { candidateType?: string }
          | undefined;
        local = lc?.candidateType ?? null;
      }
    });
    if (!local) return null;
    return local === 'relay' ? '中继（TURN）' : local === 'host' ? '局域网直连' : '公网直连';
  } catch {
    return null;
  }
}
