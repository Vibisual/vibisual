import {
  CLAUDE_AUTH_PROBE_TIMEOUT_MS,
  CLAUDE_AUTH_LOGOUT_TIMEOUT_MS,
} from '@vibisual/shared';
import type { ClaudeAuthStatus, ClaudeAuthProbeError } from '@vibisual/shared';
import { AccountReconnectWatch, authIdentity } from './accountReconnect.js';
import { noteClaudeAccountRelogin } from './claudeAccounts.js';
import { runClaudeCli } from './claudeCliRun.js';
import { logger } from '../logger.js';

/**
 * §4 — 앱 안 Claude 로그인: 상태 판정 · 로그아웃의 서버 창구.
 * **자격증명은 읽지도 쓰지도 않는다** — 판정은 `claude auth status --json`, 로그아웃은 `claude auth logout` 으로 CLI 에 위임한다. 로그인은 브라우저 왕복이 필요해 임베디드 PTY(desktop terminalManager, §5.5 #17-20 ④)에서 돌고, 성패는 이 서비스의 재조회로 확인한다.
 * `error` 가 있는 상태는 "로그아웃"이 아니라 **"모름"** 이다 — CLI 를 못 찾거나 무응답일 때 팝업을 띄우면 일하던 사용자를 모달로 막으므로, 클라는 `error` 가 없을 때만 연다.
 */

/** `claude auth status --json` 원문 → ClaudeAuthStatus. 형식이 다르면 null(파싱 실패). */
export function parseAuthStatus(raw: string, now: number): ClaudeAuthStatus | null {
  // CLI 가 배너/경고를 앞에 찍을 수 있어 첫 `{` 부터 마지막 `}` 까지만 떼어 파싱한다.
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const o = parsed as Record<string, unknown>;
  if (typeof o['loggedIn'] !== 'boolean') return null;

  const str = (key: string): string | undefined =>
    typeof o[key] === 'string' && (o[key] as string).length > 0 ? (o[key] as string) : undefined;

  return {
    loggedIn: o['loggedIn'],
    ...(str('authMethod') ? { authMethod: str('authMethod') } : {}),
    ...(str('apiProvider') ? { apiProvider: str('apiProvider') } : {}),
    ...(str('email') ? { email: str('email') } : {}),
    ...(str('orgId') ? { orgId: str('orgId') } : {}),
    ...(str('orgName') ? { orgName: str('orgName') } : {}),
    ...(str('subscriptionType') ? { subscriptionType: str('subscriptionType') } : {}),
    checkedAt: now,
  };
}

/**
 * 판정 실패("모름")가 **마지막 정상 판정을 지우지 않게** 한다 — 캐시를 모름으로 덮으면 다음 폴링(10분)·새로고침까지 준비 검사가 전부 막힌다.
 * 직전 판정을 `staleLoggedIn` 으로 이어 실어, 표시는 "모름"이되 준비 검사는 이어 간다.
 */
function unknownStatus(error: ClaudeAuthProbeError, prev: ClaudeAuthStatus | null): ClaudeAuthStatus {
  const carried = prev?.error !== undefined ? prev.staleLoggedIn : prev?.loggedIn;
  return { loggedIn: false, error, ...(carried !== undefined && { staleLoggedIn: carried }), checkedAt: Date.now() };
}

class ClaudeAuthService {
  private cached: ClaudeAuthStatus | null = null;
  /** 동시 호출 합류 — 폴링·REST·로그인 팝업이 겹쳐도 CLI 는 한 번만 돈다. */
  private inflight: Promise<ClaudeAuthStatus> | null = null;

  get(): ClaudeAuthStatus | null {
    return this.cached;
  }

  /** `claude auth status --json` 재조회. 실패해도 throw 하지 않고 error 가 실린 상태를 준다. */
  async refresh(): Promise<ClaudeAuthStatus> {
    if (this.inflight) return this.inflight;
    this.inflight = this.probe().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async probe(): Promise<ClaudeAuthStatus> {
    const res = await runClaudeCli(['auth', 'status', '--json'], CLAUDE_AUTH_PROBE_TIMEOUT_MS);
    if (res.failure === 'spawn') {
      this.cached = unknownStatus('cli-missing', this.cached);
      return this.cached;
    }
    if (res.failure === 'timeout') {
      this.cached = unknownStatus('timeout', this.cached);
      return this.cached;
    }
    const parsed = parseAuthStatus(res.out, Date.now());
    if (!parsed) {
      // 구버전 CLI 라 `auth` 하위명령 자체가 없을 수도 있다 — 그때도 "모름"이지 로그아웃이 아니다.
      logger.warn(`[claudeAuth] status parse failed (exit=${String(res.code)}): ${res.out.slice(0, 200)}`);
      this.cached = unknownStatus('parse', this.cached);
      return this.cached;
    }
    this.cached = parsed;
    return parsed;
  }

  /**
   * `claude auth logout` 실행 후 상태 재조회. 옵션창에서 명시적으로 누른 경우에만(확인 1회 후) 호출된다.
   * 로그아웃이 실패해도 재조회한 현재 상태를 돌려준다 — 화면이 실제와 어긋나지 않게.
   */
  async logout(): Promise<{ ok: boolean; status: ClaudeAuthStatus; error?: string }> {
    const res = await runClaudeCli(['auth', 'logout'], CLAUDE_AUTH_LOGOUT_TIMEOUT_MS);
    // 로그아웃 전에 시작한 탐침은 종전 자격증명을 봤을 수 있다. 그 응답을 최종 확인에 재사용하지 않는다.
    await this.inflight;
    const status = await this.refresh();
    if (res.failure || (res.code !== null && res.code !== 0)) {
      const detail = res.failure ?? `exit ${String(res.code)}`;
      logger.warn(`[claudeAuth] logout failed (${detail}): ${res.out.slice(0, 200)}`);
      // CLI 가 실패해도 상태가 로그아웃이면 성공으로 본다(이미 로그아웃돼 있던 경우 등).
      return status.loggedIn || status.error !== undefined
        ? { ok: false, status, error: res.out.trim().slice(0, 300) || detail }
        : { ok: true, status };
    }
    return { ok: true, status };
  }

  /** §4 Claude 계정 여러 개 (C) — 슬롯별 마지막 판정. 고른 슬롯은 `cached` 와 같은 값을 `noteAccountStatus` 로 받는다. */
  private slotStatus = new Map<string, ClaudeAuthStatus>();
  private slotInflight = new Map<string, Promise<ClaudeAuthStatus>>();
  /** §4 (G) ③ — 슬롯 안의 재로그인 감지. 떠 있는 세션이 옛 로그인을 쥐고 있는지 가르는 재료다. */
  private slotReconnect = new Map<string, AccountReconnectWatch>();

  getAccountStatus(accountId: string): ClaudeAuthStatus | undefined {
    return this.slotStatus.get(accountId);
  }

  noteAccountStatus(accountId: string, status: ClaudeAuthStatus): void {
    this.slotStatus.set(accountId, status);
    let watch = this.slotReconnect.get(accountId);
    if (!watch) {
      watch = new AccountReconnectWatch(() => noteClaudeAccountRelogin(accountId));
      this.slotReconnect.set(accountId, watch);
    }
    watch.observe(status, authIdentity([status.authMethod, status.email, status.orgId]));
  }

  forgetAccount(accountId: string): void {
    this.slotStatus.delete(accountId);
    this.slotReconnect.delete(accountId);
  }

  /** 슬롯 하나를 `CLAUDE_CONFIG_DIR=<슬롯> claude auth status --json` 으로 잰다. 고른 계정의 캐시(`cached`)는 건드리지 않는다. */
  async refreshAccount(accountId: string): Promise<ClaudeAuthStatus> {
    const running = this.slotInflight.get(accountId);
    if (running) return running;
    const job = (async (): Promise<ClaudeAuthStatus> => {
      const prev = this.slotStatus.get(accountId) ?? null;
      const res = await runClaudeCli(['auth', 'status', '--json'], CLAUDE_AUTH_PROBE_TIMEOUT_MS, { accountId });
      const status = res.failure === 'spawn'
        ? unknownStatus('cli-missing', prev)
        : res.failure === 'timeout'
          ? unknownStatus('timeout', prev)
          : parseAuthStatus(res.out, Date.now()) ?? unknownStatus('parse', prev);
      this.noteAccountStatus(accountId, status);
      return status;
    })().finally(() => { this.slotInflight.delete(accountId); });
    this.slotInflight.set(accountId, job);
    return job;
  }

  /** §4 (J) — 슬롯 하나에서 `claude auth logout`(mac 키체인 항목도 CLI 가 지운다). 실패해도 재조회한 상태를 준다. */
  async logoutAccount(accountId: string): Promise<{ ok: boolean; status: ClaudeAuthStatus }> {
    const res = await runClaudeCli(['auth', 'logout'], CLAUDE_AUTH_LOGOUT_TIMEOUT_MS, { accountId });
    await this.slotInflight.get(accountId);
    const status = await this.refreshAccount(accountId);
    // 성공 판정은 CLI 종료 코드가 아니라 재조회다 — "모름"은 로그아웃 성공이 아니다(§5.25 로그아웃 판정).
    if (res.failure || (res.code !== null && res.code !== 0)) {
      logger.warn(`[claudeAuth] slot logout exit (${res.failure ?? String(res.code)}): ${res.out.slice(0, 200)}`);
    }
    return { ok: !status.loggedIn && status.error === undefined, status };
  }
}

export const claudeAuthService = new ClaudeAuthService();
