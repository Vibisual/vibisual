// §4 — 모바일 웹 터미널 브리지: 모바일 브라우저엔 `window.api.terminal` 이 없어 열어 둔 `/ws` 에 터미널 프레임(term_*)을 다중화한다.
// `getWsTerminalTransport()` 는 `PackagedTerminalApi` 와 같은 모양이다(IDETerminalView 가 한 인터페이스로 쓴다).

import type { PackagedTerminalApi } from './install-packaged-transport.js';

interface WireFrame {
  type: string;
  payload: unknown;
  timestamp: number;
}

/** create 응답(ack/unavailable) 타임아웃 — 서버가 이 소켓을 지원하지 않으면(dev 웹 등) 소프트 실패. */
const CREATE_TIMEOUT_MS = 8000;

let sender: ((frame: WireFrame) => void) | null = null;
const dataListeners = new Set<(p: { termId: string; data: string }) => void>();
const exitListeners = new Set<(p: { termId: string; exitCode: number }) => void>();
const detachedListeners = new Set<(p: { termId: string }) => void>();
type CreateResult = Awaited<ReturnType<PackagedTerminalApi['create']>>;
const createWaiters = new Map<string, (r: CreateResult) => void>();

/** useWebSocket 이 open 시 등록, close 시 null 로 해제한다. */
export function registerTerminalWsSender(fn: ((frame: WireFrame) => void) | null): void {
  sender = fn;
}

/** useWebSocket onmessage 가 `term_*` 프레임을 이리로 넘긴다. 처리했으면 true. */
export function dispatchTerminalFrame(msg: { type: string; payload?: unknown }): boolean {
  switch (msg.type) {
    case 'term_data': {
      const p = msg.payload as { termId: string; data: string };
      if (p && typeof p.termId === 'string') dataListeners.forEach((l) => l(p));
      return true;
    }
    case 'term_exit': {
      const p = msg.payload as { termId: string; exitCode: number };
      if (p && typeof p.termId === 'string') exitListeners.forEach((l) => l(p));
      return true;
    }
    case 'term_detached': {
      const p = msg.payload as { termId: string };
      if (p && typeof p.termId === 'string') detachedListeners.forEach((l) => l(p));
      return true;
    }
    case 'term_ack': {
      const p = msg.payload as { termId: string } & CreateResult;
      settleCreate(p?.termId, { ok: !!p?.ok, error: p?.error, ...(p?.windowsBuild ? { windowsBuild: p.windowsBuild } : {}) });
      return true;
    }
    case 'term_unavailable': {
      const p = msg.payload as { termId: string; reason: string };
      // 외부(인터넷) 접속 — 셸 차단. create 를 external-blocked 로 실패 확정(뷰가 안내 표시).
      settleCreate(p?.termId, { ok: false, error: 'external-blocked' });
      return true;
    }
    default:
      return false;
  }
}

function settleCreate(termId: string | undefined, result: CreateResult): void {
  if (!termId) return;
  const w = createWaiters.get(termId);
  if (w) { createWaiters.delete(termId); w(result); }
}

function send(type: string, payload: unknown): void {
  sender?.({ type, payload, timestamp: Date.now() });
}

export function getWsTerminalTransport(): PackagedTerminalApi {
  return {
    create: (spec) =>
      new Promise((resolve) => {
        if (!sender) { resolve({ ok: false, error: 'no-connection' }); return; }
        createWaiters.set(spec.termId, resolve);
        send('term_create', spec);
        setTimeout(() => {
          if (createWaiters.has(spec.termId)) {
            createWaiters.delete(spec.termId);
            resolve({ ok: false, error: 'timeout' });
          }
        }, CREATE_TIMEOUT_MS);
      }),
    write: (termId, data) => { send('term_write', { termId, data }); return Promise.resolve(); },
    resize: (termId, cols, rows) => { send('term_resize', { termId, cols, rows }); return Promise.resolve(); },
    kill: (termId) => { send('term_kill', { termId }); return Promise.resolve(); },
    onData: (cb) => { dataListeners.add(cb); return () => { dataListeners.delete(cb); }; },
    onExit: (cb) => { exitListeners.add(cb); return () => { exitListeners.delete(cb); }; },
    onDetached: (cb) => { detachedListeners.add(cb); return () => { detachedListeners.delete(cb); }; },
  };
}
