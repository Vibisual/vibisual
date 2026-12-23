import { CLAUDE_ACCOUNT_DEFAULT_ID, CLAUDE_ACCOUNT_LOGIN_ENV, isClaudeAccountId } from '@vibisual/shared';
import type { ClaudeAuthLoginMode, PlatformName } from '@vibisual/shared';

/** Read the host OS off the engine path the server reports — the renderer may be a phone browser. */
export function claudeLoginPlatform(binPath: string): PlatformName {
  return /^(?:[a-z]:[\\/]|\\\\)/i.test(binPath) ? 'win32' : 'linux'; // macOS and Linux use the same expansion below.
}

/** The optional field follows HTML email input syntax; quotes/control characters are not shell data. */
export function isClaudeLoginEmailValid(email: string): boolean {
  const value = email.trim();
  return !value || /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/.test(value);
}

export function buildClaudeLoginCommand(
  binPath: string,
  mode: ClaudeAuthLoginMode,
  email: string,
  platform: PlatformName,
  /** §4 Claude 계정 여러 개 (H) — 로그인할 슬롯. 기본 슬롯이면 싣지 않는다(종전 그대로 `~/.claude`). 경로는 main 이 id 로 푼다. */
  accountId: string = CLAUDE_ACCOUNT_DEFAULT_ID,
): { command: string; env: Record<string, string> } {
  if (!isClaudeLoginEmailValid(email)) throw new Error('invalid-email');
  if (!isClaudeAccountId(accountId)) throw new Error('invalid-account');
  // Only the app-managed engine's absolute path is accepted: a bare "claude" would run whatever install PATH finds first.
  if (!/^(?:[a-z]:[\\/]|\\\\|\/)/i.test(binPath)) throw new Error('invalid-binary-path');
  // A Windows filename cannot contain quotes. Reject malformed probe values so an
  // environment expansion cannot break out of its surrounding cmd quotes.
  if (/[\u0000\r\n]/.test(binPath) || (platform === 'win32' && binPath.includes('"'))) throw new Error('invalid-binary-path');
  const ref = (name: string): string => platform === 'win32' ? `"%${name}%"` : `"$${name}"`;
  const value = email.trim();
  return {
    // Quoted environment expansion preserves &, %, $, spaces and apostrophes as
    // data instead of re-parsing user text as cmd/POSIX shell syntax.
    command: `${ref('VIBISUAL_CLAUDE_LOGIN_BIN')} auth login ${mode === 'console' ? '--console' : '--claudeai'}${value ? ` --email ${ref('VIBISUAL_CLAUDE_LOGIN_EMAIL')}` : ''} && exit || exit`,
    env: {
      VIBISUAL_CLAUDE_LOGIN_BIN: binPath,
      ...(value ? { VIBISUAL_CLAUDE_LOGIN_EMAIL: value } : {}),
      ...(accountId !== CLAUDE_ACCOUNT_DEFAULT_ID ? { [CLAUDE_ACCOUNT_LOGIN_ENV]: accountId } : {}),
    },
  };
}
