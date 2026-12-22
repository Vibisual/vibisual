import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CLAUDE_ACCOUNT_DEFAULT_ID } from '@vibisual/shared';
import type { ClaudeAccountSlot, ClaudeAuthStatus } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import {
  createClaudeAccountSlot,
  refreshClaudeAccounts,
  removeClaudeAccountSlot,
  selectClaudeAccount,
} from '../Auth/claudeAccountsApi.js';

/**
 * §4 Claude 계정 여러 개 — Account 탭의 주 동작. 한 번 로그인해 둔 계정을 골라 바꾼다(로그아웃 → 재로그인 ❌).
 * 목록·고른 슬롯은 서버 스냅샷 `claudeAccounts` 그대로이고, 고른 슬롯의 상태는 더 최신인 `claudeAuth` 로 그린다.
 */
export function ClaudeAccountList(): React.JSX.Element {
  const { t } = useTranslation();
  const accounts = useGraphStore((s) => s.claudeAccounts);
  const activeAuth = useGraphStore((s) => s.claudeAuth);
  const claudeSetup = useGraphStore((s) => s.claudeSetup);
  const setLoginGate = useGraphStore((s) => s.setLoginGate);
  const setSetupGate = useGraphStore((s) => s.setSetupGate);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  // 탭을 열면 슬롯마다 다시 잰다(밖에서 로그아웃했을 수 있다).
  useEffect(() => { void refreshClaudeAccounts(); }, []);

  const activeId = accounts?.activeId ?? CLAUDE_ACCOUNT_DEFAULT_ID;
  const slots: ClaudeAccountSlot[] = accounts?.slots ?? [];
  const setupMissing = claudeSetup?.phase === 'missing' || claudeSetup?.phase === 'failed';

  const statusOf = (slot: ClaudeAccountSlot): ClaudeAuthStatus | undefined =>
    slot.id === activeId ? activeAuth ?? slot.status : slot.status;

  const run = async (key: string, job: () => Promise<boolean>): Promise<void> => {
    setBusy(key);
    setFailed(false);
    const ok = await job();
    setBusy(null);
    if (!ok) setFailed(true);
  };

  const signIn = (slot: ClaudeAccountSlot): void => {
    if (setupMissing) { setSetupGate({ forced: true, dismissed: false }); return; }
    // 고른 슬롯이면 종전 로그인 창 그대로, 다른 슬롯이면 그 슬롯을 대상으로(성공하면 그 계정을 고른다).
    setLoginGate({ forced: true, dismissed: false, accountId: slot.id === activeId ? null : slot.id });
  };

  const addAccount = (): Promise<void> => run('add', async () => {
    if (setupMissing) { setSetupGate({ forced: true, dismissed: false }); return true; }
    const id = await createClaudeAccountSlot();
    if (!id) return false;
    setLoginGate({ forced: true, dismissed: false, accountId: id });
    return true;
  });

  const mirrored = slots.some((slot) => slot.mirrored);

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-gray-700 bg-gray-950/60 px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-semibold text-gray-100">
          {t('panel.options.account.savedTitle', { defaultValue: 'Saved accounts' })}
        </span>
        <span className="min-w-0 flex-1 text-[12px] text-gray-500">
          {t('panel.options.account.savedDesc', { defaultValue: 'Sign in once per account, then switch here without signing out.' })}
        </span>
      </div>

      <ul className="flex flex-col gap-1.5">
        {slots.map((slot, index) => {
          const status = statusOf(slot);
          const active = slot.id === activeId;
          const loggedIn = status?.loggedIn === true;
          const unknown = !status || status.error !== undefined;
          const key = slot.id;
          return (
            <li
              key={key}
              className={`flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 ${
                active ? 'border-sky-500/40 bg-sky-500/5' : 'border-gray-800 bg-gray-900/60'
              }`}
            >
              <span className={`h-2 w-2 shrink-0 rounded-full ${loggedIn ? 'bg-emerald-400' : unknown ? 'bg-amber-400' : 'bg-gray-500'}`} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13px] text-gray-200">
                  {loggedIn
                    ? status?.email ?? t('panel.options.account.signedIn', { defaultValue: 'Signed in' })
                    : !status
                      ? t('panel.options.account.checking', { defaultValue: 'Checking…' })
                      : unknown
                        // "모름"은 로그아웃이 아니다(§5.25 (E)) — 탐침이 실패한 슬롯에 로그인 버튼을 내밀지 않는다.
                        ? t('panel.options.account.unknown', { defaultValue: 'Could not check sign-in status' })
                        : t('panel.options.account.signedOut', { defaultValue: 'Not signed in' })}
                </span>
                <span className="truncate text-[12px] text-gray-500" title={slot.configDir}>
                  {slot.isDefault
                    ? t('panel.options.account.slotDefault', { defaultValue: 'Default (~/.claude)' })
                    : t('panel.options.account.slotN', { defaultValue: 'Account {{n}}', n: index + 1 })}
                </span>
              </span>
              {loggedIn && status?.subscriptionType && (
                <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[12px] font-semibold uppercase tracking-wider text-emerald-300">
                  {status.subscriptionType}
                </span>
              )}
              {active ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded bg-sky-500/15 px-1.5 py-0.5 text-[12px] font-semibold text-sky-300">
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                  {t('panel.options.account.inUse', { defaultValue: 'In use' })}
                </span>
              ) : loggedIn ? (
                <button
                  type="button"
                  onClick={() => { void run(key, () => selectClaudeAccount(slot.id)); }}
                  disabled={busy !== null}
                  className="shrink-0 rounded bg-sky-600 px-3 py-1 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                >
                  {busy === key
                    ? t('panel.options.account.switching', { defaultValue: 'Switching…' })
                    : t('panel.options.account.use', { defaultValue: 'Use' })}
                </button>
              ) : null}
              {!loggedIn && !unknown && (
                <button
                  type="button"
                  onClick={() => signIn(slot)}
                  disabled={busy !== null}
                  className="shrink-0 rounded bg-violet-600 px-3 py-1 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
                >
                  {t('panel.options.account.login', { defaultValue: 'Sign in' })}
                </button>
              )}
              {!slot.isDefault && (confirmRemove === key ? (
                <span className="flex shrink-0 items-center gap-1.5">
                  <span className="text-[12px] text-gray-300">
                    {t('panel.options.account.removeConfirm', { defaultValue: 'Sign out and remove?' })}
                  </span>
                  <button
                    type="button"
                    onClick={() => { setConfirmRemove(null); void run(`rm:${key}`, () => removeClaudeAccountSlot(slot.id)); }}
                    disabled={busy !== null}
                    className="rounded border border-red-500/50 bg-red-500/10 px-2 py-1 text-xs text-red-200 hover:bg-red-500/20 disabled:opacity-50"
                  >
                    {t('panel.options.account.remove', { defaultValue: 'Remove' })}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRemove(null)}
                    className="rounded border border-gray-700 bg-gray-800 px-2 py-1 text-xs text-gray-300 hover:bg-gray-700"
                  >
                    {t('panel.options.account.cancel', { defaultValue: 'Cancel' })}
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmRemove(key)}
                  disabled={busy !== null}
                  title={t('panel.options.account.remove', { defaultValue: 'Remove' })}
                  aria-label={t('panel.options.account.remove', { defaultValue: 'Remove' })}
                  className="shrink-0 rounded p-1 text-gray-500 hover:bg-gray-800 hover:text-red-300 disabled:opacity-50"
                >
                  {busy === `rm:${key}` ? (
                    <span className="block h-3.5 w-3.5 animate-pulse rounded-full bg-gray-600" />
                  ) : (
                    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 6h18" />
                      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                    </svg>
                  )}
                </button>
              ))}
            </li>
          );
        })}
      </ul>

      {failed && (
        <p role="alert" className="text-[12px] text-red-300">
          {t('panel.options.account.actionFailed', { defaultValue: 'That did not work. Try again.' })}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => { void addAccount(); }}
          disabled={busy !== null}
          className="inline-flex items-center gap-1.5 rounded border border-gray-700 bg-gray-800 px-3 py-1.5 text-xs text-gray-200 hover:bg-gray-700 disabled:opacity-50"
        >
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 5v14" />
            <path d="M5 12h14" />
          </svg>
          {t('panel.options.account.addAccount', { defaultValue: 'Add account' })}
        </button>
      </div>

      <p className="text-[12px] leading-relaxed text-gray-500">
        {t('panel.options.account.switchScope', {
          defaultValue: 'The chosen account applies from your next message. A reply in progress finishes on the previous account, and a session with background work moves over once that work ends or the previous account hits its limit. Open CMD terminals switch when you reopen them. Chat history, skills and settings are shared across accounts.',
        })}
      </p>
      {mirrored && (
        <p className="text-[12px] leading-relaxed text-amber-300/80">
          {t('panel.options.account.mirroredNote', {
            defaultValue: 'Some shared settings files are kept as copies instead of links (Windows Developer Mode is off). Edit them in ~/.claude — changes are copied over within seconds.',
          })}
        </p>
      )}
    </div>
  );
}
