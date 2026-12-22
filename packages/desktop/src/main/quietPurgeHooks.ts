// §3.2.4 J축 — 조용할 때 회수에 desktop 이 대 주는 것: 사람이 안 만지는가 · 창 캐시 비우기 · memory.log · 프로세스 표본.
// 판정·줄 모양은 순수 함수로 두고(`quietPurgeHooks.test.ts`), electron 호출은 `createQuietPurgeHooks` 에서만 한다.
import { summarizeProcessMetrics, type AppMetricLike } from '@vibisual/shared';
import { QUIET_PURGE_RENDERER_CHANNEL } from './quietPurgeChannel';

export const MEMORY_TRAIL_LOG_FILE = 'memory.log';

/**
 * 사람이 마지막으로 만진 뒤 지난 ms. 우리 창이 하나도 포커스가 없으면 무한대다(멈춰도 손에 닿지 않는다).
 * 포커스가 있는데 시스템 유휴를 못 읽으면 0(만지는 중으로 본다). Wayland 등 0 만 주는 환경도 포커스를 놓으면 돈다.
 */
export function quietUserIdleMs(systemIdleSec: number | null, anyAppWindowFocused: boolean): number {
  if (!anyAppWindowFocused) return Number.POSITIVE_INFINITY;
  if (systemIdleSec === null || !Number.isFinite(systemIdleSec) || systemIdleSec < 0) return 0;
  return systemIdleSec * 1000;
}

/** `Browser=625MB GPU=429MB Tab×2=900MB` — Windows 는 사적 바이트, 나머지는 워킹셋(Electron 이 주는 것). */
export function formatProcessSummary(metrics: readonly AppMetricLike[]): string {
  return summarizeProcessMetrics(metrics)
    .map((row) => {
      const kb = row.privateKB ?? row.workingSetKB;
      return `${row.type}${row.count > 1 ? `×${row.count}` : ''}=${Math.round(kb / 1024)}MB`;
    })
    .join(' ');
}

interface WebContentsLike {
  isDestroyed(): boolean;
  send(channel: string): void;
}

export interface QuietPurgeElectronDeps {
  getSystemIdleTime: () => number;
  getFocusedWindow: () => unknown;
  getAllWebContents: () => readonly WebContentsLike[];
  getAppMetrics: () => readonly AppMetricLike[];
  appendLog: (fileName: string, text: string) => void;
}

/** 서버 `setQuietPurgeHooks` 에 그대로 넘길 묶음. 하나가 던져도 서버가 칸째 삼킨다. */
export function createQuietPurgeHooks(deps: QuietPurgeElectronDeps): {
  userIdleMs: () => number;
  purgeRenderers: () => void;
  appendTrail: (line: string) => void;
  processSummary: () => string;
} {
  return {
    userIdleMs: () => {
      let idleSec: number | null = null;
      try { idleSec = deps.getSystemIdleTime(); } catch { idleSec = null; }
      return quietUserIdleMs(idleSec, deps.getFocusedWindow() != null);
    },
    purgeRenderers: () => {
      for (const contents of deps.getAllWebContents()) {
        if (contents.isDestroyed()) continue;
        try { contents.send(QUIET_PURGE_RENDERER_CHANNEL); } catch { /* 닫히는 중인 창 */ }
      }
    },
    appendTrail: (line) => deps.appendLog(MEMORY_TRAIL_LOG_FILE, line),
    processSummary: () => formatProcessSummary(deps.getAppMetrics()),
  };
}
