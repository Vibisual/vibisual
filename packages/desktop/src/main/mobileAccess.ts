import { createServer, type Server as HttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer, get as httpsGet, type Server as HttpsServer } from 'node:https';
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';
import { networkInterfaces } from 'node:os';
import { randomBytes, randomInt, X509Certificate } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { Socket, AddressInfo } from 'node:net';
import { app, BrowserWindow } from 'electron';
// 지문 계산만 따로 있는 이유는 시험 — 이 파일은 electron 을 물고 있어 단위 테스트에서 못 부른다.
import { certFingerprintOf } from './certFingerprint';
import { ensureMobileTls, mobileHttpsRedirect, type MobileTls } from './mobileTls';
import { createMobileSocketSender, createMobileWebSocketServer, retainTransportErrors } from './mobileSocketSafety';
import { createMobileVoiceBridge, MOBILE_VOICE_SOCKET_PATH, type MobileVoiceBridge } from './mobileVoiceBridge';
import { mobileTerminalEnv } from './mobileTerminalEnv';
import { boundOpenRange, contentCapabilityRedirect, resolveContentCapability, type ContentCapability } from './mobileRequestRewrite';
import { isLanClient, isPubliclyRoutable } from './mobileClientOrigin';
import { canonicalRequestTarget, externalBodyAllowed, externalRouteVerdict } from './mobileExternalPolicy';
import {
  addMobileSession, findMobileSession, isSessionLive, liveSessions, mobileDeviceView, readMobileSessions, safeEqual, touchMobileSession,
  type MobileSession,
} from './mobileSessions';
import type { DispatchFunc } from 'light-my-request';
import { dispatchInProcess } from './inProcessDispatch';
import { type WebSocketServer, WebSocket } from 'ws';
import { Client as NatUpnpClient } from '@runonflux/nat-upnp';
import { handleClientMessage, handleClientDisconnect, buildConnectionMessages, getVoiceEnginePort, type ClientConnection } from '@vibisual/server';
import { createTerminal, writeTerminal, resizeTerminal, killTerminal, type TermSink } from './terminalManager';
import {
  WS_PATH,
  MOBILE_PAIR_CODE_LENGTH,
  MOBILE_PAIR_MAX_ATTEMPTS,
  MOBILE_SESSION_COOKIE,
  MOBILE_SESSION_TTL_MS,
  MOBILE_UNPAIRED_CLOSE_CODE,
  MOBILE_PAIRING_HEADER,
  EXTERNAL_BLOCKED_ERROR,
  EXTERNAL_BLOCKED_HEADER,
  EXTERNAL_INGRESS_VALUE,
  LOOPBACK_INGRESS_HEADER,
  MOBILE_CONTENT_PATH,
  MOBILE_CONTENT_BASE_HEADER,
  MOBILE_RANGE_CHUNK_BYTES,
  MOBILE_EXTERNAL_PAIR_CODE_LENGTH,
  MOBILE_PAIR_BAN_MS,
  MOBILE_UPNP_LEASE_S,
  MOBILE_QR_TICKET_TTL_MS,
  MOBILE_QR_TOKEN_BYTES,
  MOBILE_QR_MAX_USES,
  MOBILE_QR_PATH,
  MOBILE_QR_PARAM,
  buildMobileAddressEntries,
  isAppContentPath,
  MOBILE_QR_KIND_ORDER,
  type MobileAccessState,
  type MobileAddressEntry,
  type MobileAddressInput,
  type MobileQrTicket,
  type MobileExternalStatus,
  type MobileExternalReason,
  type WSMessage,
  type AgentConfig,
  type TermCreateFrame,
  type TermWriteFrame,
  type TermResizeFrame,
  type TermKillFrame,
} from '@vibisual/shared';

// 모바일 웹 접속 모드 — SCENARIO.md §4. hook loopback 리스너와 별개의 opt-in 리스너: 켰을 때만 0.0.0.0 에 바인드해 renderer 정적 서빙 + /api light-my-request 재디스패치 + /ws 브리지를 준다.
// 외부 접속: 앱이 공유기에 UPnP IGD 로 포트를 연다 — 자체 서명 HTTPS 포트로만 매핑하고, UPnP 미지원/CGNAT 는 수동 포트포워딩 안내로 폴백.
// 보안: 기본 OFF(꺼지면 소켓 0) · 페어링 코드 → HttpOnly 세션 쿠키(외부가 켜지면 영숫자 12자) · 실패는 per-IP 차단(MOBILE_PAIR_*)
// · Host IP-리터럴 가드(DNS rebinding) · 쿠키 Secure + SameSite=Lax(Strict 면 QR 진입이 막힌다 — grantSession).
// 기기 끊기: 세션은 기기마다 한 칸(`mobileSessions.ts`)이라 하나만 버릴 수 있고, 버리면 그 기기의 열린 소켓도 그 자리에서 닫는다.
// 집 밖 접속: PC 명령을 정하거나 돌리는 경로는 재디스패치 앞에서 막는다(`mobileExternalPolicy.ts`). 터미널 프레임의 제한과 같은 판정이다.
// QR 페어링: 3분 메모리 티켓을 딥링크(MOBILE_QR_PATH?t=…)에 싣고 상수시간 비교 뒤 코드 입력과 같은 세션 쿠키를 준다(실패는 같은 per-IP 카운터).

const PERSIST_FILENAME = 'mobile-access.json';
const TLS_FILENAME = 'mobile-tls.json';
const PAIR_BODY_LIMIT = 10 * 1024;
const SESSION_COOKIE_MAX_AGE_S = MOBILE_SESSION_TTL_MS / 1000;
const SESSION_EXPIRY_SWEEP_MS = 60 * 60 * 1000;
/** 끊긴 기기의 소켓이 닫기 응답을 주지 않아도 이만큼만 기다린다. */
const REVOKED_SOCKET_GRACE_MS = 1000;

interface PersistedMobileAccess {
  enabled: boolean;
  externalEnabled: boolean;
  /** 마지막으로 실제 바인드된 LAN HTTP 포트 — 다음 켜기에서 같은 포트 선호(URL 안정). */
  port: number;
  /** 마지막으로 바인드된 HTTPS 포트(LAN·외부 공용). */
  httpsPort: number;
  /** 페어링된 기기들(최신 우선, MOBILE_SESSION_MAX 캡). */
  sessions: MobileSession[];
  /**
   * 수동 포트포워딩 안내를 한 번이라도 띄웠는가 — 끈 뒤에도 남는 뒷정리 표식.
   * 손으로 만든 공유기 규칙은 우리가 지울 수 없어(UPnP 매핑은 임대가 끝나면 사라진다) 외부를 끈 뒤 뒷정리를 청한다. 지웠다고 확인할 때만 false.
   */
  manualForwardAdvised: boolean;
}

interface IpAttempt {
  count: number;
  bannedUntil: number;
}

/** §4 — QR 페어링 티켓(메모리 전용). 토큰은 딥링크 URL 로만 밖에 나간다. */
interface QrTicket {
  token: string;
  expiresAt: number;
  usedCount: number;
}

let httpServer: HttpServer | null = null;
let httpsServer: HttpsServer | null = null;
let wss: WebSocketServer | null = null;
const wsClients = new Set<WebSocket>();
const wsSenders = new WeakMap<WebSocket, (data: string) => boolean>();
const wsLanClients = new WeakMap<WebSocket, boolean>();
/** 이 소켓을 연 기기의 세션 id — 그 기기만 골라 끊는다. */
const wsSessionIds = new WeakMap<WebSocket, string>();
const mobileVoiceBridges = new Map<HttpServer | HttpsServer, MobileVoiceBridge>();

let persisted: PersistedMobileAccess = defaultPersisted();
let pairingCode: string | null = null;
const pairAttempts = new Map<string, IpAttempt>();
let starting = false;
let sessionExpiryTimer: ReturnType<typeof setInterval> | null = null;

// QR 페어링 티켓 — 영속하지 않는다(앱 종료 = 소멸).
let qrTicket: QrTicket | null = null;
let qrExpiryTimer: ReturnType<typeof setTimeout> | null = null;

// UPnP 외부 개방 상태.
let upnpClient: NatUpnpClient | null = null;
let externalStatus: MobileExternalStatus = 'idle';
let externalReason: MobileExternalReason = null;
let publicIp: string | null = null;
let externalPort: number | null = null;
let upnpRenewTimer: ReturnType<typeof setInterval> | null = null;
/** 다운로드한 CA의 SHA-256 지문 — 휴대폰에서 신뢰하기 전에 대조하는 값. */
let tlsFingerprint: string | null = null;
let activeTls: MobileTls | null = null;
let tlsLoading: Promise<MobileTls> | null = null;

function defaultPersisted(): PersistedMobileAccess {
  return { enabled: false, externalEnabled: false, port: 0, httpsPort: 0, sessions: [], manualForwardAdvised: false };
}

function persistPath(): string {
  return join(app.getPath('userData'), PERSIST_FILENAME);
}
function tlsPath(): string {
  return join(app.getPath('userData'), TLS_FILENAME);
}

function loadPersisted(): PersistedMobileAccess {
  const p = persistPath();
  if (!existsSync(p)) return defaultPersisted();
  try {
    const parsed = JSON.parse(readFileSync(p, 'utf8')) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return defaultPersisted();
    const obj = parsed as Record<string, unknown>;
    const { sessions, changed } = readMobileSessions(obj['sessions'], Date.now());
    const loaded: PersistedMobileAccess = {
      enabled: obj['enabled'] === true,
      externalEnabled: obj['externalEnabled'] === true,
      port: typeof obj['port'] === 'number' && obj['port'] > 0 ? obj['port'] : 0,
      httpsPort: typeof obj['httpsPort'] === 'number' && obj['httpsPort'] > 0 ? obj['httpsPort'] : 0,
      sessions,
      // 구버전 파일에는 없는 필드 — 없으면 false(안내한 적 없음)로 읽는다.
      manualForwardAdvised: obj['manualForwardAdvised'] === true,
    };
    // 옮긴 날이 만료의 기점이라 바로 적는다 — 미루면 켤 때마다 오늘로 다시 세어 영영 만료되지 않는다.
    if (changed) savePersisted(loaded);
    return loaded;
  } catch (err) {
    console.warn(`[mobile-access] failed to read ${p}: ${String(err)}`);
    return defaultPersisted();
  }
}

function savePersisted(value: PersistedMobileAccess = persisted): boolean {
  try {
    writeFileSync(persistPath(), JSON.stringify(value, null, 2) + '\n', 'utf8');
    return true;
  } catch (err) {
    console.warn(`[mobile-access] failed to persist: ${String(err)}`);
    return false;
  }
}

/** Stable CA, renewable IP-SAN server certificate; a browser warning bypass does not grant microphone access. */
async function loadOrCreateTls(): Promise<MobileTls> {
  if (tlsLoading) return tlsLoading;
  tlsLoading = (async () => {
    let previous: unknown = activeTls;
    if (!previous && existsSync(tlsPath())) {
      try { previous = JSON.parse(readFileSync(tlsPath(), 'utf8')); } catch { /* regenerate damaged material */ }
    }
    const addresses = Object.values(networkInterfaces()).flatMap((infos) => (infos ?? []).map((info) => info.address));
    if (publicIp) addresses.push(publicIp);
    const tls = await ensureMobileTls(previous, addresses);
    // Persist before offering installation: silently replacing a trusted CA on restart breaks every paired phone.
    writeFileSync(tlsPath(), JSON.stringify(tls, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    activeTls = tls;
    tlsFingerprint = certFingerprintOf(tls.caCert);
    return tls;
  })();
  try { return await tlsLoading; } finally { tlsLoading = null; }
}

function pairCodeLength(): number {
  return persisted.externalEnabled ? MOBILE_EXTERNAL_PAIR_CODE_LENGTH : MOBILE_PAIR_CODE_LENGTH;
}

function newPairingCode(): string {
  if (persisted.externalEnabled) {
    // 혼동되는 글자(0/O/1/I/l) 제외한 영숫자.
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < MOBILE_EXTERNAL_PAIR_CODE_LENGTH; i++) {
      out += alphabet[randomInt(0, alphabet.length)];
    }
    return out;
  }
  const max = 10 ** MOBILE_PAIR_CODE_LENGTH;
  return String(randomInt(0, max)).padStart(MOBILE_PAIR_CODE_LENGTH, '0');
}

/**
 * 지금 이 PC 의 IPv4 주소 전부 — 어댑터 이름을 함께 들고 나온다. 랜·Tailscale·WSL 을 가르는 정보는 여기 `Object.entries` 의 키에만 있어
 * 주소만 문자열로 만들면 사라진다. 정체 판정(`buildMobileAddressEntries`)이 이 이름을 먹는다.
 */
function lanAddressInputs(port: number | null): MobileAddressInput[] {
  if (port === null) return [];
  const inputs: MobileAddressInput[] = [];
  for (const [adapter, infos] of Object.entries(networkInterfaces())) {
    for (const info of infos ?? []) {
      if (info.family === 'IPv4' && !info.internal) {
        inputs.push({ url: `https://${info.address}:${port}`, address: info.address, adapter });
      }
    }
  }
  return inputs;
}

/** 화면에 세울 접속 주소 목록 — 정체 판정 + 되는 순서 정렬 + 추천 1개까지 마친 상태. */
function lanAddresses(port: number | null): MobileAddressEntry[] {
  return buildMobileAddressEntries(lanAddressInputs(port));
}

function httpPortNow(): number | null {
  const addr = httpServer?.address();
  return addr && typeof addr === 'object' ? (addr as AddressInfo).port : null;
}
function httpsPortNow(): number | null {
  const addr = httpsServer?.address();
  return addr && typeof addr === 'object' ? (addr as AddressInfo).port : null;
}

function anyBanned(): boolean {
  const now = Date.now();
  for (const a of pairAttempts.values()) if (a.bannedUntil > now) return true;
  return false;
}

/**
 * 외부 접속 URL 계산 — 공인 IP 를 확보했고 CGNAT 가 아니면 접속 주소를 제공한다.
 *  - UPnP 자동 개방 성공(active): 매핑된 공인 포트로.
 *  - 자동 실패(error, 수동 포트포워딩 대상): 공인 IP + HTTPS 포트로. 포워딩만 해두면 이 주소로 접속.
 * CGNAT 는 구조적으로 불가하므로 제외. 외부 OFF/mapping 중엔 publicIp 가 없어 null.
 */
function computeExternalUrl(): string | null {
  if (!publicIp || externalReason === 'cgnat') return null;
  if (externalStatus === 'active' && externalPort) return `https://${publicIp}:${externalPort}`;
  const httpsPort = httpsPortNow();
  if (externalStatus === 'error' && httpsPort) return `https://${publicIp}:${httpsPort}`;
  return null;
}

// §4 — QR 페어링 티켓

function clearQrTicket(): void {
  if (qrExpiryTimer) {
    clearTimeout(qrExpiryTimer);
    qrExpiryTimer = null;
  }
  qrTicket = null;
}

/** 만료분 지연 정리 — 타이머보다 조회가 먼저 와도 죽은 티켓이 보이지 않게. */
function liveQrTicket(): QrTicket | null {
  if (qrTicket !== null && qrTicket.expiresAt <= Date.now()) clearQrTicket();
  return qrTicket;
}

/**
 * 티켓 딥링크 — 지금 접속 가능한 모든 주소(인터페이스별 + 외부 https)에 토큰을 붙인다(그때그때 계산).
 * 대상도 접속 주소 목록과 같은 판정을 태운다(`https` 여부만 보면 Tailscale·WSL 도 "Wi-Fi" 가 된다).
 * 순서는 목록과 다르다(`MOBILE_QR_KIND_ORDER`) — 집 와이파이를 벗어나도 남는 외부 IP 가 먼저다. 첫 칸이 기본 선택이다.
 */
function qrTicketTargets(token: string): MobileAddressEntry[] {
  const query = `${MOBILE_QR_PATH}?${MOBILE_QR_PARAM}=${token}`;
  const inputs = lanAddressInputs(httpsPortNow()).map((input) => ({ ...input, url: `${input.url}${query}` }));
  const ext = computeExternalUrl();
  if (ext !== null) inputs.push({ url: `${ext}${query}`, address: publicIp ?? '', adapter: '', external: true });
  return buildMobileAddressEntries(inputs, MOBILE_QR_KIND_ORDER);
}

function qrTicketView(): MobileQrTicket | null {
  const ticket = liveQrTicket();
  if (ticket === null) return null;
  return {
    targets: qrTicketTargets(ticket.token),
    expiresAt: ticket.expiresAt,
    usedCount: ticket.usedCount,
    maxUses: MOBILE_QR_MAX_USES,
  };
}

export function getMobileAccessState(): MobileAccessState {
  const port = httpsPortNow();
  const connectedIds = new Set([...wsClients].map((ws) => wsSessionIds.get(ws)));
  return {
    enabled: httpServer !== null,
    port,
    addresses: lanAddresses(port),
    pairingCode: httpServer !== null ? pairingCode : null,
    clientCount: wsClients.size,
    devices: liveSessions(persisted.sessions, Date.now()).map((s) => mobileDeviceView(s, connectedIds.has(s.id))),
    pairingLocked: anyBanned(),
    externalEnabled: persisted.externalEnabled,
    externalStatus,
    externalUrl: computeExternalUrl(),
    externalReason,
    publicIp,
    externalPort,
    httpsPort: httpsPortNow(),
    certFingerprint: tlsFingerprint,
    certificateUrl: (() => {
      const address = lanAddresses(port).find((entry) => entry.recommended)?.address;
      const httpPort = httpPortNow();
      return address && httpPort ? `http://${address}:${httpPort}/mobile/ca.crt` : null;
    })(),
    // 켜져 있는 동안에는 청하지 않는다 — 아직 쓰는 중인 규칙을 지우라고 말하면 접속이 끊긴다.
    manualForwardPending: persisted.manualForwardAdvised && !persisted.externalEnabled,
    qrTicket: httpServer !== null ? qrTicketView() : null,
  };
}

function pushState(): void {
  const state = getMobileAccessState();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('vibisual:mobile:status', state);
  }
}

// ─── 인증 ────────────────────────────────────────────────────────────────────

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    out[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return out;
}

function sessionTokenOf(req: IncomingMessage): string | undefined {
  return parseCookies(req.headers.cookie)[MOBILE_SESSION_COOKIE];
}

/** 이 요청을 보낸 페어링된 기기. 쓸 때마다 마지막 사용 시각을 남긴다(저장·알림은 1분에 한 번). */
function sessionOf(req: IncomingMessage): MobileSession | null {
  const now = Date.now();
  const session = findMobileSession(persisted.sessions, sessionTokenOf(req), now);
  if (session && touchMobileSession(session, req.headers['user-agent'], now)) {
    savePersisted();
    pushState();
  }
  return session;
}

function clientIp(req: IncomingMessage): string {
  return req.socket.remoteAddress ?? 'unknown';
}

/** Host 헤더 가드 — DNS rebinding 차단(정상 접속은 항상 IP-리터럴 또는 localhost). */
function isAllowedHost(host: string | undefined): boolean {
  if (!host) return false;
  const bare = host.replace(/:\d+$/, '');
  if (bare === 'localhost') return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(bare)) return true;
  if (/^\[[0-9a-fA-F:.]+\]$/.test(bare)) return true;
  return false;
}

/**
 * §4 — WS Origin 검사(심층 방어). 핸드셰이크 Origin 이 접속 Host 와 같은 출처인지 봐 교차 출처 페이지의 소켓 탈취를 막는다
 * (SameSite=Lax 쿠키 위 이중 방어). Origin 이 없는 비브라우저는 통과 — 쿠키·Host 가드가 여전히 막는다.
 */
function isSameOriginWs(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(`https://${req.headers.host ?? ''}`).origin;
  } catch {
    return false;
  }
}

// ─── 페어링 페이지 ───────────────────────────────────────────────────────────

/** 페어링 페이지. `qrNote` 는 QR 딥링크가 실패했을 때(만료·잘못된 토큰·차단 중) 그 이유를 알리고 수기 코드 입력으로 돌리는 안내다. */
function pairingPageHtml(locked: boolean, codeLen: number, qrNote: string | null): string {
  const lockedNote = locked
    ? '<p class="err">Too many failed attempts from your device — try again later or regenerate the code on the desktop. / 실패가 누적되어 잠시 차단되었습니다. 잠시 후 다시 시도하거나 데스크톱에서 새 코드를 발급하세요.</p>'
    : '';
  const qrNoteHtml =
    qrNote === 'expired'
      ? '<p class="note">This QR code has expired — issue a new one on the desktop, or enter the pairing code below. / QR 코드가 만료되었습니다. 데스크톱에서 새로 발급하거나 아래에 페어링 코드를 입력해 주세요.</p>'
      : qrNote === 'locked'
        ? '<p class="note">QR pairing is temporarily blocked from this device. / 이 기기에서의 QR 페어링이 잠시 차단되었습니다.</p>'
        : qrNote === 'cookie'
          ? '<p class="note">QR pairing succeeded, but this browser did not keep the session cookie — open the link in your default browser (Safari/Chrome) instead of an in-app browser, and turn off private mode. / QR 페어링 자체는 성공했지만 이 브라우저가 세션 쿠키를 저장하지 않았습니다. 카카오톡·인스타그램 같은 앱 내장 브라우저 대신 기본 브라우저(Safari·Chrome)로 열고, 시크릿 모드를 꺼 주세요.</p>'
          : '';
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0" />
<title>Vibisual — Pair</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
         background: #030712; color: #e5e7eb; font-family: system-ui, -apple-system, sans-serif; }
  .card { width: min(90vw, 360px); padding: 28px 24px; border: 1px solid rgba(255,255,255,.08);
          border-radius: 16px; background: rgba(17,24,39,.9); }
  h1 { margin: 0 0 4px; font-size: 20px; }
  p { margin: 6px 0 16px; font-size: 13px; color: #9ca3af; line-height: 1.5; }
  input { width: 100%; box-sizing: border-box; padding: 12px; font-size: 20px; letter-spacing: .28em;
          text-align: center; text-transform: uppercase; color: #fff; background: rgba(255,255,255,.04);
          border: 1px solid rgba(255,255,255,.12); border-radius: 10px; outline: none; }
  input:focus { border-color: #38bdf8; }
  button { width: 100%; margin-top: 14px; padding: 12px; font-size: 15px; font-weight: 600;
           color: #030712; background: #38bdf8; border: 0; border-radius: 10px; cursor: pointer; }
  .err { color: #f87171; min-height: 18px; margin: 10px 0 0; }
  .note { margin: 0 0 14px; padding: 10px 12px; border-radius: 10px; font-size: 12px; line-height: 1.5;
          color: #fcd34d; background: rgba(245,158,11,.08); border: 1px solid rgba(245,158,11,.24); }
</style>
</head>
<body>
<div class="card">
  <h1>Vibisual</h1>
  ${qrNoteHtml}
  <p>Enter the pairing code shown in the desktop app (File &gt; Mobile Access).<br/>
     데스크톱 앱(File &gt; Mobile Access)에 표시된 페어링 코드를 입력해 주세요.</p>
  <form id="f">
    <input id="code" inputmode="text" autocomplete="one-time-code" maxlength="${codeLen}" autofocus />
    <button type="submit">Connect</button>
    <p class="err" id="err"></p>
  </form>
  ${lockedNote}
</div>
<script>
document.getElementById('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = document.getElementById('err');
  err.textContent = '';
  try {
    const res = await fetch('/mobile/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: document.getElementById('code').value.trim().toUpperCase() }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) { location.replace('/'); return; }
    err.textContent = data.locked
      ? 'Temporarily locked — try again later. / 잠시 차단됨 — 잠시 후 다시 시도하세요.'
      : 'Wrong code. / 코드가 올바르지 않습니다.';
  } catch {
    err.textContent = 'Connection failed. / 연결에 실패했습니다.';
  }
});
</script>
</body>
</html>`;
}

/**
 * 페어링 성공 처리 — 세션 토큰을 발급해 영속 목록에 넣고 HttpOnly 쿠키로 심는다. 코드 입력·QR 딥링크가 같은 경로를 쓴다.
 * §4 — `SameSite` 는 반드시 Lax. Strict 면 QR 스캔(외부 앱이 시작한 최상위 내비게이션) 뒤의 `/` 요청에 쿠키가 실리지 않아
 * 미인증으로 도착한다(코드 입력은 같은 사이트 안 이동이라 Strict 에서도 된다). Lax 도 교차 출처 POST·서브리소스·스크립트는 막아
 * 방어선(페어링 게이트 · Host 가드 · WS Origin 검사 · `/api` 는 POST/WS)은 그대로다. 세션은 HTTPS에서만 쓴다.
 */
function grantSession(req: IncomingMessage, res: ServerResponse): void {
  const { sessions, created, dropped } = addMobileSession(persisted.sessions, req.headers['user-agent'], Date.now());
  persisted.sessions = sessions;
  savePersisted();
  for (const session of dropped) closeSessionSockets(session.id);
  res.setHeader(
    'set-cookie',
    `${MOBILE_SESSION_COOKIE}=${created.token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${SESSION_COOKIE_MAX_AGE_S}`,
  );
}

/** 끊긴 기기의 소켓을 닫는다. 목록에서 먼저 빼 닫기 응답을 기다리는 동안에도 방송이 가지 않는다. */
function closeSessionSockets(sessionId: string): void {
  for (const ws of [...wsClients]) {
    if (wsSessionIds.get(ws) !== sessionId) continue;
    wsClients.delete(ws);
    wsSenders.delete(ws);
    ws.close(MOBILE_UNPAIRED_CLOSE_CODE);
    setTimeout(() => ws.terminate(), REVOKED_SOCKET_GRACE_MS).unref();
  }
  for (const bridge of mobileVoiceBridges.values()) bridge.closeSession(sessionId);
}

/** 조건에 맞는 기기를 버린다. 목록을 적지 못했을 때만 false. */
function dropSessions(shouldDrop: (session: MobileSession) => boolean): boolean {
  const gone = persisted.sessions.filter(shouldDrop);
  if (gone.length === 0) return true;
  persisted.sessions = persisted.sessions.filter((session) => !gone.includes(session));
  const saved = savePersisted();
  for (const session of gone) closeSessionSockets(session.id);
  console.log(`[mobile-access] ${gone.length} paired device(s) disconnected`);
  pushState();
  return saved;
}

/** 실패 1회 기록 — 한도를 넘으면 그 IP 만 일정 시간 차단(코드 입력·QR 공용 카운터). */
function recordPairFailure(ip: string, now: number): IpAttempt {
  const next: IpAttempt = pairAttempts.get(ip) ?? { count: 0, bannedUntil: 0 };
  next.count += 1;
  if (next.count >= MOBILE_PAIR_MAX_ATTEMPTS) {
    next.bannedUntil = now + MOBILE_PAIR_BAN_MS;
    next.count = 0;
    console.warn(`[mobile-access] pairing temporarily banned for ${ip} (repeated failures)`);
  }
  pairAttempts.set(ip, next);
  return next;
}

function redirectTo(res: ServerResponse, location: string): void {
  res.statusCode = 302;
  res.setHeader('location', location);
  res.setHeader('cache-control', 'no-store');
  res.end();
}

/**
 * §4 — QR 딥링크(`/mobile/qr?t=…`) 소비. 토큰이 유효하면 코드 입력과 같은 세션 쿠키를 심고 `/` 로 302,
 * 실패는 페어링 페이지로 되돌려 수기 입력을 남긴다.
 */
function handleQrRedeem(req: IncomingMessage, res: ServerResponse): void {
  req.resume();
  // 이미 페어링된 기기가 예전 QR 을 다시 열었을 뿐이면 티켓을 건드리지 않고 앱으로 보낸다.
  if (sessionOf(req)) {
    redirectTo(res, '/');
    return;
  }
  const ip = clientIp(req);
  const now = Date.now();
  const attempt = pairAttempts.get(ip);
  if (attempt && attempt.bannedUntil > now) {
    redirectTo(res, '/?qr=locked');
    return;
  }
  const query = (req.url ?? '').split('?')[1] ?? '';
  const token = new URLSearchParams(query).get(MOBILE_QR_PARAM) ?? '';
  const ticket = liveQrTicket();
  if (ticket === null || !safeEqual(token, ticket.token)) {
    recordPairFailure(ip, now);
    redirectTo(res, '/?qr=expired');
    pushState();
    return;
  }
  pairAttempts.delete(ip);
  ticket.usedCount += 1;
  // 상한(`MOBILE_QR_MAX_USES`)에 닿으면 **그 자리에서 폐기**한다. 남겨 두면 만료까지 남은 시간이
  // 통째로 열린 문이다 — QR 은 화면에 띄우는 물건이라 사진·화면 공유로 새기 쉽다.
  if (ticket.usedCount >= MOBILE_QR_MAX_USES) {
    clearQrTicket();
    console.log(`[mobile-access] QR ticket spent (${ticket.usedCount}/${MOBILE_QR_MAX_USES}) — revoked`);
  }
  grantSession(req, res);
  // §4 — `?paired=1` 표식을 달아 보낸다. 정상이면 쿠키로 인증되고 handleRequest 가 표식을 떼어 `/` 로 보낸다.
  // 그래도 미인증이면 브라우저가 쿠키를 저장하지 않은 것(인앱 브라우저·시크릿 모드)이라 그 사유를 페어링 페이지에 띄운다.
  redirectTo(res, '/?paired=1');
  console.log(`[mobile-access] device paired via QR from ${ip}`);
  pushState();
}

function handlePairRequest(req: IncomingMessage, res: ServerResponse): void {
  const ip = clientIp(req);
  const chunks: Buffer[] = [];
  let size = 0;
  req.on('data', (c: Buffer) => {
    size += c.length;
    if (size > PAIR_BODY_LIMIT) { res.statusCode = 413; res.end(); req.destroy(); return; }
    chunks.push(c);
  });
  req.on('error', () => { try { res.statusCode = 400; res.end(); } catch { /* socket gone */ } });
  req.on('end', () => {
    if (res.writableEnded) return;
    res.setHeader('content-type', 'application/json');
    const now = Date.now();
    const attempt = pairAttempts.get(ip);
    if (attempt && attempt.bannedUntil > now) {
      res.statusCode = 429;
      res.end(JSON.stringify({ ok: false, locked: true }));
      return;
    }
    let code = '';
    try {
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { code?: unknown };
      if (typeof parsed.code === 'string') code = parsed.code;
    } catch { /* 잘못된 JSON → 빈 코드로 실패 처리 */ }
    if (pairingCode !== null && safeEqual(code, pairingCode)) {
      pairAttempts.delete(ip);
      grantSession(req, res);
      res.statusCode = 200;
      res.end(JSON.stringify({ ok: true }));
      console.log(`[mobile-access] device paired from ${ip}`);
      pushState();
      return;
    }
    const next = recordPairFailure(ip, now);
    res.statusCode = 401;
    res.end(JSON.stringify({ ok: false, locked: next.bannedUntil > now }));
    pushState();
  });
}

// ─── 정적 서빙 ───────────────────────────────────────────────────────────────

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

function rendererRoot(): string {
  return resolve(join(__dirname, '../renderer'));
}

// §4 — 정적 번들 gzip. 텍스트 계열만 압축(이미지·woff2 는 이미 압축돼 gzip 이 역효과).
const GZIP_EXT = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.json', '.txt', '.map', '.wasm', '.ttf']);

// 압축본을 (filePath → {mtime, gzip}) 로 메모리 캐시 — 파일당 1회만 압축하고 이후 재사용해
// 매 요청 압축 CPU 를 없앤다(assets 는 immutable 캐시라 요청 자체도 드묾). mtime 이 바뀌면
// (앱 업데이트) 재압축. 전송 바이트가 줄어 오히려 서빙이 빨라진다.
interface GzipCacheEntry { mtimeMs: number; gzip: Buffer }
const gzipCache = new Map<string, GzipCacheEntry>();

function gzipForFile(filePath: string, raw: Buffer, mtimeMs: number): Buffer {
  const cached = gzipCache.get(filePath);
  if (cached && cached.mtimeMs === mtimeMs) return cached.gzip;
  const gz = gzipSync(raw, { level: 6 });
  gzipCache.set(filePath, { mtimeMs, gzip: gz });
  return gz;
}

function serveStatic(pathname: string, res: ServerResponse, acceptsGzip: boolean): void {
  const root = rendererRoot();
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  let filePath = resolve(join(root, rel));
  if (filePath !== root && !filePath.startsWith(root + '\\') && !filePath.startsWith(root + '/')) {
    res.statusCode = 403; res.end(); return;
  }
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    if (extname(rel) === '') filePath = join(root, 'index.html');
    else { res.statusCode = 404; res.end(); return; }
  }
  try {
    const body = readFileSync(filePath);
    const ext = extname(filePath).toLowerCase();
    res.statusCode = 200;
    res.setHeader('content-type', MIME_BY_EXT[ext] ?? 'application/octet-stream');
    res.setHeader('cache-control', pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.setHeader('vary', 'Accept-Encoding');
    if (acceptsGzip && GZIP_EXT.has(ext) && body.length >= 1024) {
      const gz = gzipForFile(filePath, body, statSync(filePath).mtimeMs);
      res.setHeader('content-encoding', 'gzip');
      res.end(gz);
    } else {
      res.end(body);
    }
  } catch (err) {
    res.statusCode = 500;
    res.end(`static serve failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// ─── API 재디스패치 ──────────────────────────────────────────────────────────

function dispatchToExpress(req: IncomingMessage, res: ServerResponse, capability?: ContentCapability): void {
  const expressApp = expressAppRef;
  if (!expressApp) { res.statusCode = 503; res.end('server core not ready'); return; }
  const target = canonicalRequestTarget(capability?.url ?? req.url);
  if (!target) { res.statusCode = 400; res.end(); req.resume(); return; }
  const external = !isLanClient(clientIp(req));
  const verdict = external ? externalRouteVerdict(req.method ?? 'GET', target.pathname) : 'allow';
  if (verdict === 'block') { refuseExternal(req, res, target.pathname); req.resume(); return; }
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('error', () => { try { res.statusCode = 400; res.end(); } catch { /* socket gone */ } });
  req.on('end', () => {
    // 본문을 붙들고 있다가 끊긴 뒤에 끝맺은 요청 — 받을 때의 통과가 유효하지 않다.
    if (!capability && !sessionOf(req)) { refuseUnpaired(res); return; }
    const body = Buffer.concat(chunks);
    if (verdict !== 'allow'
      && !externalBodyAllowed(verdict, { headers: req.headers, query: target.query, body })) {
      refuseExternal(req, res, target.pathname);
      return;
    }
    const headers = { ...req.headers } as Record<string, string | string[]>;
    delete headers['cookie']; // 세션 쿠키는 이 리스너 인증용 — 코어에 흘리지 않는다.
    // 유입 표식은 리스너가 정한다 — 폰이 지어 보낸 값을 코어가 믿지 않게 한다.
    delete headers[LOOPBACK_INGRESS_HEADER];
    if (external) headers[LOOPBACK_INGRESS_HEADER] = EXTERNAL_INGRESS_VALUE;
    delete headers[MOBILE_CONTENT_BASE_HEADER]; // 코어가 이 값을 CSP 와 문서에 적는다 — 바깥에서 지어 보내지 못하게.
    if (capability) headers[MOBILE_CONTENT_BASE_HEADER] = capability.base;
    // inject 는 응답을 통째로 모은다 — 안 묶으면 끝 열린 구간마다 파일 끝까지 메모리에 올린다.
    if (typeof headers['range'] === 'string') headers['range'] = boundOpenRange(headers['range'], MOBILE_RANGE_CHUNK_BYTES);
    void dispatchInProcess(expressApp as unknown as DispatchFunc, {
      method: (req.method ?? 'GET') as 'GET',
      url: target.url,
      headers,
      payload: body.length > 0 ? body : undefined,
    }).then((injected) => {
      res.statusCode = injected.statusCode;
      for (const [k, v] of Object.entries(injected.headers)) {
        if (v == null) continue;
        const key = k.toLowerCase();
        if (key === 'transfer-encoding' || key === 'connection' || key === 'content-length') continue;
        res.setHeader(k, Array.isArray(v) ? v.map(String) : String(v));
      }
      res.end(injected.rawPayload);
    }).catch((err: unknown) => {
      res.statusCode = 500;
      res.end(`mobile dispatch failed: ${err instanceof Error ? err.message : String(err)}`);
    });
  });
}

/** 페어링되지 않은(또는 끊긴) 기기의 답 — 표식을 본 화면은 스스로 새로 고쳐 페어링 화면으로 돌아간다. */
function refuseUnpaired(res: ServerResponse): void {
  res.statusCode = 401;
  res.setHeader(MOBILE_PAIRING_HEADER, 'required');
  res.setHeader('cache-control', 'no-store');
  res.end();
}

/** §4 「집 밖 접속의 경계」 — 막힌 요청의 답. 표식 헤더로 폰 화면이 어느 단추에서든 같은 이유를 말한다. */
function refuseExternal(req: IncomingMessage, res: ServerResponse, pathname: string): void {
  console.warn(`[mobile-access] refused from outside the home network: ${req.method ?? 'GET'} ${pathname}`);
  res.statusCode = 403;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.setHeader(EXTERNAL_BLOCKED_HEADER, EXTERNAL_INGRESS_VALUE);
  res.end(JSON.stringify({ ok: false, error: EXTERNAL_BLOCKED_ERROR }));
}

// ─── 공용 요청 핸들러 (HTTP·HTTPS 공유) ──────────────────────────────────────

function handleRequest(req: IncomingMessage, res: ServerResponse): void {
  if (!isAllowedHost(req.headers.host)) {
    res.statusCode = 403; res.end('forbidden host'); req.resume(); return;
  }
  if (!persisted.externalEnabled && !isLanClient(clientIp(req))) {
    res.statusCode = 403; res.end('external access disabled'); req.resume(); return;
  }
  const pathname = (req.url ?? '').split('?')[0] ?? '';
  // A phone must install the public CA before HTTPS microphone access can be trusted.
  // This one download also works from an old HTTP bookmark; private keys never leave the host.
  if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/mobile/ca.crt' && activeTls) {
    const certificate = new X509Certificate(activeTls.caCert).raw;
    res.setHeader('content-type', 'application/x-x509-ca-cert');
    res.setHeader('content-disposition', 'attachment; filename="Vibisual-Mobile-CA.crt"');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('content-length', certificate.length);
    res.end(req.method === 'HEAD' ? undefined : certificate);
    req.resume();
    return;
  }
  if (!(req.socket as Socket & { encrypted?: boolean }).encrypted) {
    const port = httpsPortNow();
    const target = port === null ? null : mobileHttpsRedirect(req.headers.host ?? '', req.url ?? '/', port);
    res.statusCode = target ? 307 : 503;
    if (target) res.setHeader('location', target);
    res.setHeader('cache-control', 'no-store');
    res.end();
    req.resume();
    return;
  }
  const query = new URLSearchParams((req.url ?? '').split('?')[1] ?? '');
  if (req.method === 'POST' && pathname === '/mobile/pair') { handlePairRequest(req, res); return; }
  // §4 — QR 딥링크. 인증 전에 처리해야 스캔 즉시 세션을 받는다. 끝 슬래시도 받는다 — URL 을 정규화하는 스캐너가
  // `/mobile/qr/` 로 열면 완전일치에서 빠져 설명 없이 페어링 코드 화면이 뜬다.
  if ((req.method === 'GET' || req.method === 'HEAD') && (pathname === MOBILE_QR_PATH || pathname === `${MOBILE_QR_PATH}/`)) {
    handleQrRedeem(req, res);
    return;
  }
  // §5.13 (T-3) — 샌드박스 프레임의 하위 요청에는 쿠키가 없다. 권한 경로만 쿠키 검사 앞에서 받는다.
  if (pathname === MOBILE_CONTENT_PATH || pathname.startsWith(`${MOBILE_CONTENT_PATH}/`)) {
    const capability = req.method === 'GET' || req.method === 'HEAD'
      ? resolveContentCapability(req.url ?? '', liveSessions(persisted.sessions, Date.now()).map((session) => session.token))
      : null;
    if (capability) { dispatchToExpress(req, res, capability); return; }
    res.statusCode = 404;
    res.setHeader('cache-control', 'no-store');
    res.end();
    req.resume();
    return;
  }
  if (!sessionOf(req)) {
    // API 는 읽기도 401 이다 — 200 과 페어링 페이지를 주면 끊긴 화면이 그것을 자료로 읽으려 든다. 앱 콘텐츠는 프레임에 뜨는 문서라 페이지로 답한다.
    const isApi = (pathname.startsWith('/api') && !isAppContentPath(pathname)) || pathname === '/health';
    if (!isApi && (req.method === 'GET' || req.method === 'HEAD')) {
      // §4 — QR 로 세션을 발급받고도 미인증으로 돌아왔다면 쿠키가 저장되지 않은 것이다.
      const qrNote = query.get('paired') === '1' ? 'cookie' : query.get('qr');
      res.statusCode = 200;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.setHeader('cache-control', 'no-store');
      res.setHeader(MOBILE_PAIRING_HEADER, 'required');
      res.end(pairingPageHtml(anyBanned(), pairCodeLength(), qrNote));
    } else {
      refuseUnpaired(res);
    }
    req.resume();
    return;
  }
  // §4 — 인증된 채로 `?paired=1` 이 남아 있으면 표식을 떼고 깨끗한 `/` 로 보낸다.
  if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/' && query.get('paired') === '1') {
    redirectTo(res, '/');
    req.resume();
    return;
  }
  const contentTarget = req.method === 'GET' || req.method === 'HEAD'
    ? contentCapabilityRedirect(req.url ?? '', sessionTokenOf(req) ?? '')
    : null;
  if (contentTarget) {
    redirectTo(res, contentTarget);
    req.resume();
    return;
  }
  if (pathname.startsWith('/api') || pathname === '/health' || pathname.startsWith('/iframe-proxy')) {
    dispatchToExpress(req, res);
    return;
  }
  const acceptEncoding = req.headers['accept-encoding'];
  const acceptsGzip = typeof acceptEncoding === 'string' && /\bgzip\b/.test(acceptEncoding);
  serveStatic(pathname, res, acceptsGzip);
  req.resume();
}

// ─── WebSocket 브리지 ────────────────────────────────────────────────────────

/**
 * §4 — 모바일 전용 WebSocket 서버. `perMessageDeflate` 로 실시간 JSON 을 압축해 셀룰러 데이터를 아낀다(통상 5~10배, 브라우저가 자동 협상).
 * 데스크톱 렌더러는 IPC 라 이 소켓을 안 탄다. threshold 1024(작은 프레임은 건너뜀) · {server,client}NoContextTakeover(연결당 메모리 상한
 * — ws 가 deflate 를 기본 off 로 둔 이유가 메모리다) · concurrencyLimit(동시 deflate 상한).
 */
function createWss(compression = true): WebSocketServer {
  return createMobileWebSocketServer(compression,
    (error) => console.warn('[mobile-access] WebSocket server error:', error.message));
}

function bindUpgrade(server: HttpServer | HttpsServer): void {
  const voiceBridge = createMobileVoiceBridge(
    (error) => console.warn('[mobile-access] voice WebSocket closed:', error.message));
  mobileVoiceBridges.set(server, voiceBridge);
  server.on('upgrade', (req: IncomingMessage, socket: Socket, head: Buffer) => {
    retainTransportErrors(socket, () => socket.destroy());
    const pathname = (req.url ?? '').split('?')[0] ?? '';
    // §4 — Host·인증에 더해 Origin 검사(교차 출처 소켓 탈취 차단).
    if ((pathname !== WS_PATH && pathname !== MOBILE_VOICE_SOCKET_PATH)
      || !(req.socket as Socket & { encrypted?: boolean }).encrypted
      || (!persisted.externalEnabled && !isLanClient(clientIp(req)))
      || !isAllowedHost(req.headers.host) || !isSameOriginWs(req)) {
      socket.destroy();
      return;
    }
    const session = sessionOf(req);
    if (!session) { socket.destroy(); return; }
    if (pathname === MOBILE_VOICE_SOCKET_PATH) {
      voiceBridge.upgrade(req, socket, head, getVoiceEnginePort(), !isLanClient(clientIp(req)), session.id);
      return;
    }
    // §4 — 임베디드 셸(term_*)은 LAN(사설/로컬) 접속에서만 허용한다.
    const terminalAllowed = isLanClient(clientIp(req));
    wss?.handleUpgrade(req, socket, head, (ws) => {
      const send = createMobileSocketSender(ws,
        (error) => console.warn('[mobile-access] WebSocket connection closed:', error.message));
      wsSenders.set(ws, send);
      wsLanClients.set(ws, terminalAllowed);
      wsSessionIds.set(ws, session.id);
      wsClients.add(ws);
      const conn: ClientConnection = {
        send: (data: string): void => { send(data); },
      };
      ws.on('message', (raw) => {
        if (!persisted.externalEnabled && !terminalAllowed) { ws.terminate(); return; }
        // 끊긴 기기가 닫기 응답을 미루며 보내는 프레임 — 터미널 입력도 이 길로 온다.
        if (!wsClients.has(ws)) return;
        try {
          const msg = JSON.parse(String(raw)) as { type?: string; payload?: unknown };
          if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
          // §4 — 터미널 제어 프레임은 out-of-band 분기(그래프 메시지 핸들러 미오염).
          if (msg.type.startsWith('term_')) { handleTerminalFrame(ws, terminalAllowed, msg.type, msg.payload); return; }
          handleClientMessage(msg, conn);
        } catch { /* 비 JSON 프레임 무시 */ }
      });
      // §9 — 모바일 소켓이 끊기면 그 클라이언트의 프로젝트 구독 선언도 지운다(ipc 창과 동일 규약).
      ws.on('close', () => {
        wsClients.delete(ws);
        handleClientDisconnect(conn);
        // 화면만 켜 둔 폰은 요청 없이 소켓만 쓴다 — 떠난 때를 마지막 사용으로 남긴다.
        if (persisted.sessions.includes(session) && touchMobileSession(session, req.headers['user-agent'], Date.now())) savePersisted();
        pushState();
      });
      // Error and close handlers are installed before the first write can fail.
      for (const m of buildConnectionMessages()) conn.send(JSON.stringify(m));
      pushState();
    });
  });
}

/** Keep paired LAN browsers connected when external access is disabled. */
function disconnectExternalClients(): void {
  for (const ws of wsClients) if (wsLanClients.get(ws) === false) ws.terminate();
  for (const bridge of mobileVoiceBridges.values()) bridge.closeExternalConnections();
}

// §4 모바일 임베디드 터미널(/ws 다중화) — 모바일 브라우저엔 `vibisual:term:*` IPC 가 없어 이 `/ws` 에 터미널 프레임을 얹는다(새 소켓 ❌).
// 셸은 실제 로컬 프로세스라 LAN 접속(isLanClient)에서만 만들고, 외부 접속의 create 는 `term_unavailable(external)` 로 거부한다.

let wsSinkSeq = 0;
const wsSinkIds = new WeakMap<WebSocket, string>();

function wsSinkId(ws: WebSocket): string {
  let id = wsSinkIds.get(ws);
  if (!id) { id = `ws:${++wsSinkSeq}`; wsSinkIds.set(ws, id); }
  return id;
}

function sendTermFrame(ws: WebSocket, type: string, payload: unknown): void {
  wsSenders.get(ws)?.(JSON.stringify({ type, payload, timestamp: Date.now() }));
}

/** 이 ws 를 출력 대상으로 하는 TermSink — PTY 바이트를 term_data/term_exit 프레임으로 흘린다. */
function wsTermSink(ws: WebSocket): TermSink {
  return {
    id: wsSinkId(ws),
    sendData: (termId, data) => sendTermFrame(ws, 'term_data', { termId, data }),
    sendExit: (termId, exitCode) => sendTermFrame(ws, 'term_exit', { termId, exitCode }),
    sendDetached: (termId) => sendTermFrame(ws, 'term_detached', { termId }),
    isAlive: () => ws.readyState === WebSocket.OPEN,
  };
}

function handleTerminalFrame(ws: WebSocket, terminalAllowed: boolean, type: string, payload: unknown): void {
  const p = (payload ?? {}) as Partial<TermCreateFrame & TermWriteFrame & TermResizeFrame & TermKillFrame>;
  if (typeof p.termId !== 'string' || !p.termId) return;
  switch (type) {
    case 'term_create': {
      if (!terminalAllowed) {
        // 외부(인터넷) 접속 — 셸을 열지 않고 안내만. 클라는 ack 대신 이 프레임으로 unavailable 처리.
        sendTermFrame(ws, 'term_unavailable', { termId: p.termId, reason: 'external' });
        return;
      }
      let env: Record<string, string> | undefined;
      try {
        env = mobileTerminalEnv(p.env);
      } catch {
        sendTermFrame(ws, 'term_ack', { termId: p.termId, ok: false, error: 'invalid-terminal-env' });
        return;
      }
      const r = createTerminal(wsTermSink(ws), {
        termId: p.termId,
        cwd: typeof p.cwd === 'string' ? p.cwd : '',
        config: p.config as AgentConfig,
        cols: p.cols,
        rows: p.rows,
        ...(typeof p.scrollbackLines === 'number' ? { scrollbackLines: p.scrollbackLines } : {}),
        // §5.5 #17-20 ④ — 실행 런처도 모바일에서 같은 PTY 경로를 탄다.
        ...(typeof p.command === 'string' ? { command: p.command } : {}),
        ...(typeof p.autoRun === 'boolean' ? { autoRun: p.autoRun } : {}),
        ...(env ? { env } : {}),
      });
      sendTermFrame(ws, 'term_ack', { termId: p.termId, ok: r.ok, error: r.error, ...(r.windowsBuild ? { windowsBuild: r.windowsBuild } : {}) });
      return;
    }
    case 'term_write':
      if (terminalAllowed && typeof p.data === 'string') writeTerminal(p.termId, p.data);
      return;
    case 'term_resize':
      if (terminalAllowed && typeof p.cols === 'number' && typeof p.rows === 'number') {
        resizeTerminal(p.termId, p.cols, p.rows);
      }
      return;
    case 'term_kill':
      if (terminalAllowed) killTerminal(p.termId);
      return;
  }
}

/**
 * broadcast sink 팬아웃 — index.ts 의 setBroadcastSink 콜백이 renderer 푸시와 함께 부른다.
 * §9 — sink 가 이미 직렬화한 문자열이 있으면 재사용한다(재직렬화 방지).
 */
export function mobileBroadcast(msg: WSMessage, preSerialized?: string): void {
  if (wsClients.size === 0) return;
  const data = preSerialized ?? JSON.stringify(msg);
  for (const ws of wsClients) wsSenders.get(ws)?.(data);
}

// ─── LAN 리스너 라이프사이클 ─────────────────────────────────────────────────

let expressAppRef: import('express').Express | null = null;

async function startHttpListener(): Promise<void> {
  if (httpServer || starting) return;
  starting = true;
  let server: HttpServer | null = null;
  try {
    await startHttpsListener();
    server = createServer(handleRequest);
    if (!wss) wss = createWss();
    bindUpgrade(server);
    await listenWithFallback(server, persisted.port, '0.0.0.0');
    httpServer = server;
    persisted.port = httpPortNow() ?? 0;
    if (sessionExpiryTimer) clearInterval(sessionExpiryTimer);
    sessionExpiryTimer = setInterval(() => {
      const now = Date.now();
      dropSessions((session) => !isSessionLive(session, now));
    }, SESSION_EXPIRY_SWEEP_MS);
    sessionExpiryTimer.unref();
    console.log(`[mobile-access] LAN http on 0.0.0.0:${persisted.port} (pairing required)`);
  } catch (error) {
    if (server) {
      mobileVoiceBridges.get(server)?.close();
      mobileVoiceBridges.delete(server);
      server.close(() => {});
    }
    await stopHttpsListener();
    wss?.close();
    wss = null;
    throw error;
  } finally {
    starting = false;
  }
}

async function listenWithFallback(
  server: HttpServer | HttpsServer,
  preferredPort: number,
  host: string,
): Promise<void> {
  retainTransportErrors(server, (error) => console.warn('[mobile-access] listener error:', error.message));
  await new Promise<void>((resolvePromise, rejectPromise) => {
    let triedFallback = false;
    const onError = (err: NodeJS.ErrnoException): void => {
      if (!triedFallback && preferredPort > 0) {
        triedFallback = true;
        console.warn(`[mobile-access] preferred port ${preferredPort} unavailable (${err.code ?? err.message}) — dynamic fallback`);
        server.listen(0, host);
        return;
      }
      rejectPromise(err);
    };
    server.on('error', onError);
    server.listen(preferredPort > 0 ? preferredPort : 0, host, () => {
      server.removeListener('error', onError);
      resolvePromise();
    });
  });
}

/**
 * `server.close()` 는 열린 연결이 다 끝나야 콜백이 와 폰·keep-alive 가 있으면 몇 분씩 끌린다(2026-08-27 앱 종료 68초의 원인 —
 * 그 사이 업데이트 설치기가 파일 교체를 포기했다). 그래서 소켓을 먼저 끊는다. node 18.2+ 메서드라 없으면 조용히 건너뛴다.
 */
function destroySockets(server: { closeAllConnections?: () => void }): void {
  try { server.closeAllConnections?.(); } catch { /* 이미 닫혔거나 미지원 */ }
}

async function stopHttpListener(): Promise<void> {
  const s = httpServer;
  httpServer = null;
  if (sessionExpiryTimer) { clearInterval(sessionExpiryTimer); sessionExpiryTimer = null; }
  for (const ws of wsClients) { try { ws.terminate(); } catch { /* gone */ } }
  wsClients.clear();
  wss?.close();
  wss = null;
  if (s) {
    mobileVoiceBridges.get(s)?.close();
    mobileVoiceBridges.delete(s);
    destroySockets(s);
    await new Promise<void>((r) => s.close(() => r()));
    console.log('[mobile-access] LAN http stopped');
  }
}

// ─── HTTPS(LAN·외부 공용) 리스너 ──────────────────────────────────────────────

async function startHttpsListener(): Promise<void> {
  if (httpsServer) return;
  const tls = await loadOrCreateTls();
  const server = createHttpsServer({ key: tls.key, cert: tls.cert }, handleRequest);
  if (!wss) wss = createWss();
  bindUpgrade(server);
  try {
    await listenWithFallback(server, persisted.httpsPort, '0.0.0.0');
  } catch (error) {
    mobileVoiceBridges.get(server)?.close();
    mobileVoiceBridges.delete(server);
    server.close(() => {});
    throw error;
  }
  httpsServer = server;
  persisted.httpsPort = httpsPortNow() ?? 0;
  console.log(`[mobile-access] mobile https on 0.0.0.0:${persisted.httpsPort}`);
}

async function stopHttpsListener(): Promise<void> {
  const s = httpsServer;
  httpsServer = null;
  // 지문은 "지금 이 경고가 우리 것인가"를 대조하는 값이라, 리스너가 없으면 보여 줄 것도 없다.
  tlsFingerprint = null;
  if (s) {
    mobileVoiceBridges.get(s)?.close();
    mobileVoiceBridges.delete(s);
    for (const ws of wsClients) { try { ws.terminate(); } catch { /* gone */ } }
    // 외부(HTTPS)는 공인 포트라 스캐너·폰의 연결이 특히 잘 남는다. WS 업그레이드 소켓은
    // `wsClients` 정리(stopHttpListener)보다 **먼저** 이 경로를 타므로 여기서 끊어 준다.
    destroySockets(s);
    await new Promise<void>((r) => s.close(() => r()));
    console.log('[mobile-access] external https stopped');
  }
}

// ─── UPnP 외부 개방 ──────────────────────────────────────────────────────────

/** 공개 IP 에코 서비스(HTTPS·읽기전용) — UPnP getPublicIp 실패 시 공인 IP 폴백 조회. */
const PUBLIC_IP_SERVICES = ['https://api.ipify.org', 'https://icanhazip.com', 'https://ifconfig.me/ip'];

function fetchPublicIp(url: string): Promise<string | null> {
  return new Promise((resolvePromise) => {
    const req = httpsGet(url, { timeout: 4000 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); resolvePromise(null); return; }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { data += c; if (data.length > 100) req.destroy(); });
      res.on('end', () => resolvePromise(data.trim()));
    });
    req.on('error', () => resolvePromise(null));
    req.on('timeout', () => { req.destroy(); resolvePromise(null); });
  });
}

/** 공인 IP 폴백 조회 — 여러 서비스를 순차 시도(하나라도 IPv4 반환하면 채택). */
async function resolvePublicIpFallback(): Promise<string | null> {
  for (const url of PUBLIC_IP_SERVICES) {
    const ip = await fetchPublicIp(url).catch(() => null);
    if (ip && /^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip;
  }
  return null;
}

async function mapUpnp(): Promise<void> {
  const httpsPort = httpsPortNow();
  if (httpsPort === null) throw new Error('https listener not ready');
  externalStatus = 'mapping';
  externalReason = null;
  pushState();

  const client = new NatUpnpClient({ timeout: 5000 });
  upnpClient = client;

  // 1) 공인 IP 조회 — UPnP IGD 우선, 실패하면 공개 IP 서비스로 폴백(주소는 반드시 보여준다).
  let ip: string | null = null;
  let upnpUsable = true;
  try {
    ip = await client.getPublicIp();
  } catch {
    upnpUsable = false;
    ip = await resolvePublicIpFallback();
    console.warn('[mobile-access] UPnP getPublicIp failed — router UPnP off/unsupported (public IP via fallback)');
  }
  publicIp = ip;

  if (ip) {
    // A public address can differ from the local interfaces. Renew the leaf without changing the trusted CA.
    const tls = await loadOrCreateTls();
    httpsServer?.setSecureContext({ key: tls.key, cert: tls.cert });
  }

  // 공인 IP 를 아예 못 구함 → 수동 안내로 폴백(주소 표시는 불가).
  if (!ip) {
    finalizeExternalManualFallback();
    return;
  }

  // 2) CGNAT/사설 IP 면 포트를 열어도 외부에서 못 닿음 — 구조적 불가.
  if (!isPubliclyRoutable(ip)) {
    externalStatus = 'unavailable';
    externalReason = 'cgnat';
    externalPort = null;
    console.warn(`[mobile-access] public IP ${ip} is CGNAT/private — external access not possible without a VPN`);
    pushState();
    return;
  }

  // 3) UPnP 사용 가능하면 포트 매핑 생성 — 공인 포트 = HTTPS 포트(안정성 위해 동일 번호 시도).
  if (upnpUsable) {
    try {
      await client.createMapping({
        public: httpsPort,
        private: { port: httpsPort },
        protocol: 'tcp',
        description: 'Vibisual Mobile Access',
        ttl: MOBILE_UPNP_LEASE_S,
      });
      externalPort = httpsPort;
      externalStatus = 'active';
      externalReason = null;
      console.log(`[mobile-access] UPnP mapped ${ip}:${httpsPort} -> :${httpsPort} (https)`);
      pushState();
      return;
    } catch {
      console.warn('[mobile-access] UPnP createMapping failed — manual port forward required');
    }
  }

  // 4) 자동 개방 실패/미지원 — 수동 포트포워딩 안내(공인 IP 는 확보됨). computeExternalUrl 이
  //    같은 공인 IP + HTTPS 포트로 접속 주소를 채워, 포워딩만 해두면 그 주소로 접속 가능.
  finalizeExternalManualFallback();
}

/** 자동 개방 실패 시 상태 확정 — error(upnp) 로 두되, 공인 IP 는 유지해 안내/수동 URL 에 쓴다. */
function finalizeExternalManualFallback(): void {
  externalStatus = 'error';
  externalReason = 'upnp';
  externalPort = null;
  // 여기서부터는 **우리가 못 닫는 구멍**이 생길 수 있다 — 사용자가 공유기에 손으로 만든 규칙은
  // 앱을 끄든 지우든 남는다. 안내를 띄웠다는 사실을 영속해 두었다가 외부를 끈 뒤에 뒷정리를 청한다.
  if (!persisted.manualForwardAdvised) {
    persisted.manualForwardAdvised = true;
    savePersisted();
  }
  pushState();
}

async function unmapUpnp(): Promise<void> {
  if (upnpRenewTimer) { clearInterval(upnpRenewTimer); upnpRenewTimer = null; }
  const client = upnpClient;
  upnpClient = null;
  const port = externalPort;
  externalStatus = 'idle';
  externalReason = null;
  publicIp = null;
  externalPort = null;
  if (client && port !== null) {
    try {
      await client.removeMapping({ public: port, protocol: 'tcp' });
      console.log(`[mobile-access] UPnP unmapped :${port}`);
    } catch { /* 매핑이 이미 만료됐거나 공유기 미응답 — 무시 */ }
  }
  try { client?.close(); } catch { /* noop */ }
}

// ─── 공개 API (index.ts / ipc.ts) ───────────────────────────────────────────

/** bootBackend 에서 1회 호출 — Express 참조 저장 + 이전 실행에서 켜져 있었으면 자동 재기동. */
export function initMobileAccess(expressApp: import('express').Express): void {
  expressAppRef = expressApp;
  persisted = loadPersisted();
  if (persisted.enabled) {
    pairingCode = newPairingCode();
    void (async () => {
      try {
        await startHttpListener();
        if (persisted.externalEnabled) await startExternalInternal();
      } catch (err) {
        console.warn('[mobile-access] auto-start failed:', err);
      }
      pushState();
    })();
  }
}

export async function enableMobileAccess(): Promise<MobileAccessState> {
  if (!httpServer) {
    pairingCode = newPairingCode();
    try {
      await startHttpListener();
      persisted.enabled = true;
      savePersisted();
    } catch (err) {
      console.warn('[mobile-access] enable failed:', err);
    }
  }
  pushState();
  return getMobileAccessState();
}

export async function disableMobileAccess(): Promise<MobileAccessState> {
  await disableExternalInternal();
  await stopHttpsListener();
  await stopHttpListener();
  pairingCode = null;
  clearQrTicket();
  pairAttempts.clear();
  persisted.enabled = false;
  savePersisted();
  pushState();
  return getMobileAccessState();
}

async function startExternalInternal(): Promise<void> {
  await startHttpsListener();
  await mapUpnp();
  // active 일 때만 주기 갱신(공유기가 임대 만료로 매핑 삭제하는 것 방지).
  if (upnpRenewTimer) clearInterval(upnpRenewTimer);
  upnpRenewTimer = setInterval(() => {
    if (externalStatus === 'active') void mapUpnp().catch(() => {});
  }, (MOBILE_UPNP_LEASE_S / 2) * 1000);
}

async function disableExternalInternal(): Promise<void> {
  await unmapUpnp();
  disconnectExternalClients();
}

export async function enableExternalAccess(): Promise<MobileAccessState> {
  // 외부는 LAN 리스너가 켜져 있어야 의미가 있다 — 안 켜져 있으면 먼저 켠다.
  if (!httpServer) await enableMobileAccess();
  persisted.externalEnabled = true;
  savePersisted();
  // 외부가 켜졌으니 페어링 코드를 강한 코드로 승격(즉시 재발급).
  pairingCode = newPairingCode();
  pairAttempts.clear();
  try {
    await startExternalInternal();
  } catch (err) {
    externalStatus = 'error';
    externalReason = 'upnp';
    console.warn('[mobile-access] enable external failed:', err);
  }
  pushState();
  return getMobileAccessState();
}

export async function disableExternalAccess(): Promise<MobileAccessState> {
  persisted.externalEnabled = false;
  savePersisted();
  await disableExternalInternal();
  // LAN 전용으로 복귀 — 코드를 다시 6자리로 재발급.
  if (httpServer) pairingCode = newPairingCode();
  pairAttempts.clear();
  pushState();
  return getMobileAccessState();
}

/**
 * §4 — QR 페어링 티켓 발급. 리스너가 켜져 있을 때만 유효하고, 이미 있으면 폐기하고 새로 만든다(살아 있는 QR 은 늘 한 장).
 * 수명은 MOBILE_QR_TICKET_TTL_MS.
 */
export function issueMobileQrTicket(): MobileAccessState {
  if (httpServer) {
    clearQrTicket();
    qrTicket = {
      token: randomBytes(MOBILE_QR_TOKEN_BYTES).toString('hex'),
      expiresAt: Date.now() + MOBILE_QR_TICKET_TTL_MS,
      usedCount: 0,
    };
    qrExpiryTimer = setTimeout(() => {
      clearQrTicket();
      console.log('[mobile-access] QR pairing ticket expired');
      pushState();
    }, MOBILE_QR_TICKET_TTL_MS);
    console.log(`[mobile-access] QR pairing ticket issued (valid ${Math.round(MOBILE_QR_TICKET_TTL_MS / 1000)}s)`);
    pushState();
  }
  return getMobileAccessState();
}

/**
 * 뒷정리 확인 — 사용자가 공유기 규칙을 지웠다고 알려 올 때만 표식을 내린다.
 * 외부를 끄는 것으로는 내리지 않는다 — 끄면 우리 리스너만 닫히고 손으로 만든 공유기 규칙은 남는다.
 */
export function ackManualForwardCleanup(): MobileAccessState {
  if (persisted.manualForwardAdvised) {
    persisted.manualForwardAdvised = false;
    savePersisted();
    pushState();
  }
  return getMobileAccessState();
}

export function revokeMobileQrTicket(): MobileAccessState {
  if (qrTicket !== null) {
    clearQrTicket();
    console.log('[mobile-access] QR pairing ticket revoked');
    pushState();
  }
  return getMobileAccessState();
}

/**
 * §4 「기기 끊기」 — 세션을 버리고 그 기기의 소켓을 닫는다. 접속을 꺼 둔 동안에도 된다.
 * 적지 못했으면 던진다 — 앱을 다시 켤 때 그 기기가 되살아나는데 끊겼다고 말할 수 없다.
 */
export function revokeMobileDevice(id: string): MobileAccessState {
  return revokeSessions((session) => session.id === id);
}

export function revokeAllMobileDevices(): MobileAccessState {
  return revokeSessions(() => true);
}

function revokeSessions(shouldDrop: (session: MobileSession) => boolean): MobileAccessState {
  if (!dropSessions(shouldDrop)) throw new Error('mobile-access: the paired device list could not be saved');
  return getMobileAccessState();
}

/** 새 페어링 코드 발급 — IP 차단 해제 겸용. 기존 세션(이미 페어링된 폰)은 유지된다. */
export function regenMobilePairingCode(): MobileAccessState {
  if (httpServer) {
    pairingCode = newPairingCode();
    pairAttempts.clear();
    pushState();
  }
  return getMobileAccessState();
}

/** before-quit — 소켓·UPnP 매핑 정리(hook 리스너 close 와 병렬). */
export async function stopMobileAccess(): Promise<void> {
  clearQrTicket();
  await disableExternalInternal();
  await stopHttpsListener();
  await stopHttpListener();
}
