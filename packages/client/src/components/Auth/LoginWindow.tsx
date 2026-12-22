import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  CLAUDE_AUTH_LOGIN_TERM_ID,
  CLAUDE_AUTH_LOGIN_POLL_INTERVAL_MS,
  CLAUDE_AUTH_TERMINAL_REVEAL_MS,
} from '@vibisual/shared';
import { CLAUDE_ACCOUNT_DEFAULT_ID } from '@vibisual/shared';
import type { ClaudeAuthLoginMode } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { getTerminalTransport } from '../../transport/terminalTransport.js';
import { LoginTerminal } from './LoginTerminal.js';
import { useLoginSession } from './useLoginSession.js';
import { hasProjectFolder, shouldSummonProjectFolder } from './projectFolderGateFlow.js';
import { LanguageSwitcher } from '../Layout/LanguageSwitcher.js';
import { useOnboardingGate } from '../../stores/onboardingGates.js';
import { claudeGatesMayAutoOpen } from '../Engine/engineChoiceFlow.js';
import { buildClaudeLoginCommand, claudeLoginPlatform, isClaudeLoginEmailValid } from './claudeLoginCommand.js';
import { Z_LAYER } from '../../theme/zLayers.js';
import { discardClaudeAccountSlotIfEmpty, refreshClaudeAccountStatus, selectClaudeAccount } from './claudeAccountsApi.js';
import { LayerRoot } from '../Layout/LayerRoot.js';

const Z = Z_LAYER.GATE_LOGIN;

/**
 * §4 — 앱 안 로그인 팝업: 상태는 서버 `claude auth status`(스냅샷 `claudeAuth`), 실행은 임베디드 PTY(§5.5 #17-20 ④ 런처 갈래)로 `claude auth login`.
 * `loggedIn === false && !error` 일 때만 자동으로 뜬다 — `error`(CLI 없음·타임아웃·파싱 실패)는 "모름"이라 막지 않는다(예외: 설치 게이트 인계 `forced`).
 * 출력의 OAuth URL → 버튼, 코드 요구 → 입력칸. 성공 판정은 문구가 아니라 `auth status` 재조회(3초 폴링) — CLI 포맷이 바뀌어도 안 깨지게.
 * URL 을 제때 못 찾으면 같은 PTY 를 터미널로 펼친다(앱 밖으로 나가지 않는다).
 */
export function LoginWindow(): React.JSX.Element | null {
  const { t } = useTranslation();
  const auth = useGraphStore((s) => s.claudeAuth);
  const dismissed = useGraphStore((s) => s.loginGateDismissed);
  const forced = useGraphStore((s) => s.loginGateForced);
  const setLoginGate = useGraphStore((s) => s.setLoginGate);
  const refreshAuth = useGraphStore((s) => s.refreshClaudeAuth);
  // 앱이 실제로 쓰는 바이너리로 로그인해야 자격증명이 같은 곳에 남는다(VS Code 확장 번들 등 PATH 밖 설치 — §5.7 #23-1 resolveClaudeBin).
  // 이름(`claude`)만 주면 이미 뜬 앱의 PATH 에 새 설치가 없어 PTY 가 못 찾는다 — 설치 판정이 든 절대 경로를 쓴다.
  const claudeBinPath = useGraphStore((s) => s.claudeSetup?.binPath);
  const installCommand = useGraphStore((s) => s.claudeSetup?.installCommand);
  const engineChoice = useGraphStore((s) => s.userDefaults?.engineChoice);
  // §4 Claude 계정 여러 개 — 로그인 대상 슬롯. 지정이 없으면 고른 계정(종전 동작). 지정이 있으면 "계정 추가".
  const claudeAccounts = useGraphStore((s) => s.claudeAccounts);
  const addAccountId = useGraphStore((s) => s.loginGateAccountId);
  const activeAccountId = claudeAccounts?.activeId ?? CLAUDE_ACCOUNT_DEFAULT_ID;
  const targetAccountId = addAccountId ?? activeAccountId;
  // 고른 계정이면 종전 창구(`claudeAuth` 도 함께 갱신), 다른 슬롯이면 그 슬롯만 잰다.
  const refreshTarget = useCallback(
    (pressed?: boolean) => (targetAccountId === activeAccountId ? refreshAuth(pressed) : refreshClaudeAccountStatus(targetAccountId, pressed)),
    [targetAccountId, activeAccountId, refreshAuth],
  );
  // (I) 고른 계정이 로그아웃돼 창이 뜰 때 먼저 권할 것 — 로그인돼 있는 다른 슬롯.
  const savedAccounts = useMemo(
    () => (claudeAccounts?.slots ?? []).filter((slot) => slot.id !== activeAccountId && slot.status?.loggedIn === true),
    [claudeAccounts, activeAccountId],
  );
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const [switchFailed, setSwitchFailed] = useState(false);

  const [mode, setMode] = useState<ClaudeAuthLoginMode>('claudeai');
  const [email, setEmail] = useState('');
  const [inputError, setInputError] = useState<'email' | 'path' | null>(null);
  const [code, setCode] = useState('');
  const [showTerminal, setShowTerminal] = useState(false);
  const [copied, setCopied] = useState(false);
  const transport = useMemo(() => getTerminalTransport(), []);
  const { running, checking, succeeded, scan, startError, terminal, start, stop, recheck, setSucceeded } =
    useLoginSession(transport, refreshTarget, CLAUDE_AUTH_LOGIN_TERM_ID, CLAUDE_AUTH_LOGIN_POLL_INTERVAL_MS);
  // §5.25 (C) — 코덱스·로컬을 고른 사람에게는 저절로 뜨지 않는다(직접 열면 `forced` 로 온다).
  const shouldOpen = succeeded || forced || (claudeGatesMayAutoOpen(engineChoice) && auth !== null && !auth.loggedIn && !auth.error && !dismissed);
  // §4 (첫 실행 온보딩) — 백드롭이 헤더를 덮는 동안 헤더 언어 전환기를 창 위로 띄우게 알린다.
  useOnboardingGate('login', shouldOpen);
  // §4 (첫 실행 온보딩) — 성공 표시에 "다음은 폴더" 를 덧붙일지. 이미 폴더가 있으면 안내할 다음 칸이 없다.
  const projects = useGraphStore((s) => s.projects);
  const stubProjects = useGraphStore((s) => s.stubProjects);
  const needsProjectFolder = !hasProjectFolder({ projects, stubProjects });

  /** 로그인 PTY 종료 + 로컬 진행 상태 초기화. */
  const stopLogin = useCallback(() => {
    stop();
    setCode('');
    setShowTerminal(false);
  }, [stop]);

  // 창이 닫히면 진행 중이던 로그인 PTY 도 함께 정리한다(뒤에 유령 프로세스가 남지 않게).
  useEffect(() => {
    if (!shouldOpen && running) stopLogin();
  }, [shouldOpen, running, stopLogin]);

  /**
   * §4 (온보딩) — 닫히며 다음 칸(프로젝트 폴더)으로 넘긴다. 로그인 직후 스냅샷이 한 박자 늦어 순서 판정이 'pending' 이 되면 온보딩이 끊겨 보인다
   * — 그 순간의 스토어 값으로 판정한다(오래된 클로저 값 ❌).
   */
  const handOffToProjectFolder = useCallback(() => {
    const now = useGraphStore.getState();
    const hasFolder = hasProjectFolder({ projects: now.projects, stubProjects: now.stubProjects });
    if (!shouldSummonProjectFolder({ hasFolder })) return;
    now.setProjectGate({ forced: true, dismissed: false, reason: 'onboarding' });
  }, []);

  // 성공 표시 후 잠깐 뒤 자동 닫기.
  useEffect(() => {
    if (!succeeded) return;
    // (H) 계정 추가가 끝났으면 그 계정을 고른다 — 한 번 로그인해 둔 계정을 곧바로 쓰게.
    if (addAccountId !== null && addAccountId !== activeAccountId) void selectClaudeAccount(addAccountId, true);
    const id = setTimeout(() => {
      setSucceeded(false);
      setLoginGate({ forced: false });
      handOffToProjectFolder();
      // §5.25 (C) — 클로드 버블을 열려다 이 창으로 왔으면 그 버블로 되돌아간다.
      useGraphStore.getState().resumeClaudeEntry();
    }, 1_200);
    return () => clearTimeout(id);
    // 성공 한 번에 한 번만 — 고른 계정이 바뀌어 activeAccountId 가 달라져도 다시 돌지 않게 succeeded 만 본다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [succeeded, setLoginGate, handOffToProjectFolder]);

  /** (I) 저장된 계정으로 전환 — 로그인 없이 끝나므로 성공 표시·다음 칸 넘기기를 로그인 성공과 같은 길로 탄다. */
  const handleSwitch = useCallback(async (id: string) => {
    setSwitchingTo(id);
    setSwitchFailed(false);
    const ok = await selectClaudeAccount(id);
    setSwitchingTo(null);
    if (ok) setSucceeded(true);
    else setSwitchFailed(true);
  }, [setSucceeded]);

  /** 창 닫기 — 계정 추가였으면 로그인 안 된 빈 슬롯을 치운다. */
  const handleLater = useCallback(() => {
    stopLogin();
    if (addAccountId !== null) void discardClaudeAccountSlotIfEmpty(addAccountId);
    // 계정 추가를 접는 것은 "고른 계정 로그인을 미룬다"가 아니다 — 그 기억(dismissed)은 건드리지 않는다.
    setLoginGate(addAccountId === null ? { forced: false, dismissed: true } : { forced: false });
  }, [stopLogin, addAccountId, setLoginGate]);

  // URL 을 제때 못 찾으면 터미널을 펼친다 — 우리가 모르는 프롬프트가 떠도 사용자가 직접 응답 가능.
  useEffect(() => {
    if (!running || checking || showTerminal) return;
    const id = setTimeout(() => {
      if (!scan.url) setShowTerminal(true);
    }, CLAUDE_AUTH_TERMINAL_REVEAL_MS);
    return () => clearTimeout(id);
  }, [running, checking, showTerminal, scan.url]);

  const handleStart = useCallback(async () => {
    setInputError(null);
    if (!isClaudeLoginEmailValid(email)) {
      setInputError('email');
      return;
    }
    setCode('');
    setShowTerminal(false);
    const bin = claudeBinPath && claudeBinPath.length > 0 ? claudeBinPath : 'claude';
    let launch: ReturnType<typeof buildClaudeLoginCommand>;
    try {
      launch = buildClaudeLoginCommand(bin, mode, email, claudeLoginPlatform(bin, installCommand), targetAccountId);
    } catch {
      setInputError('path');
      return;
    }
    await start(launch);
  }, [start, mode, email, claudeBinPath, installCommand, targetAccountId]);

  const handleSendCode = useCallback(() => {
    const value = code.trim();
    if (!value || !transport || !terminal) return;
    void transport.write(terminal.termId, `${value}\r`).catch(() => {});
    setCode('');
  }, [code, transport, terminal]);

  const handleOpenUrl = useCallback(() => {
    if (!scan.url) return;
    window.open(scan.url, '_blank', 'noopener,noreferrer');
  }, [scan.url]);

  const handleCopyUrl = useCallback(() => {
    if (!scan.url) return;
    void navigator.clipboard.writeText(scan.url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1_500);
    }).catch(() => {});
  }, [scan.url]);

  // 이 창의 입력칸(인증 코드·이메일) 우클릭 메뉴는 **부팅 지점의 전역 메뉴**가 맡는다
  // (`GlobalTextFieldContextMenu`) — 여기 개별 배선을 두면 전역과 두 벌이 되고, 전역이 capture
  // 단계에서 먼저 가로채므로 그 배선은 영영 불리지 않는 죽은 코드가 된다.

  if (!shouldOpen) return null;

  return createPortal(
    <>
      <div className="fixed inset-0 bg-black/70 backdrop-blur-[2px]" style={{ zIndex: Z - 1 }} />
      <LayerRoot modal={{ labelledBy: 'claude-login-title' }} className="pointer-events-none fixed inset-0 flex items-center justify-center p-4" style={{ zIndex: Z }}>
        <div
          className="pointer-events-auto flex max-h-[90dvh] w-[600px] max-w-[94vw] flex-col overflow-hidden rounded-xl border border-violet-500/40 bg-gray-900 shadow-2xl"
          style={{ boxShadow: '0 0 0 1px rgba(139,92,246,0.2), 0 25px 50px -12px rgba(0,0,0,0.85), 0 0 40px -8px rgba(139,92,246,0.4)' }}
        >
          {/* 헤더 */}
          <div className="flex items-center gap-2.5 border-b border-gray-800 px-4 py-3">
            <svg viewBox="0 0 24 24" className="h-5 w-5 text-violet-400" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
              <path d="M10 17l5-5-5-5" />
              <path d="M15 12H3" />
            </svg>
            <h3 id="claude-login-title" className="min-w-0 flex-1 truncate text-sm font-bold text-gray-100">
              {addAccountId !== null
                ? t('panel.login.addTitle', { defaultValue: 'Add a Claude account' })
                : t('panel.login.title', { defaultValue: 'Sign in to Claude' })}
            </h3>
            {auth?.error && (
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[12px] font-semibold uppercase tracking-wider text-amber-300">
                {auth.error}
              </span>
            )}
            {/* §4 (온보딩) — 폰 전용 언어 전환기(데스크톱은 헤더 전환기가 떠 두 개가 된다). 폰에선 여기가 유일한 입구라 지우지 않고 `md:hidden` 으로 접는다. */}
            <div className="shrink-0 md:hidden"><LanguageSwitcher portalMenu menuZIndex={Z + 100} /></div>
          </div>

          <div className="flex flex-col gap-3 overflow-y-auto px-4 py-3.5">
            {succeeded ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/5 px-3.5 py-3 text-sm text-emerald-200">
                  <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 6L9 17l-5-5" />
                  </svg>
                  {t('panel.login.success', { defaultValue: 'Signed in. Closing…' })}
                </div>
                {/* §4 (첫 실행 온보딩) — 다음 칸이 무엇인지 먼저 알려 준다(설치 게이트의 `readyNext`
                    와 같은 규약). 이 창은 폴더 선택 창에 자리를 넘기며 닫힌다. */}
                {needsProjectFolder && (
                  <p className="px-0.5 text-[12px] text-gray-500">
                    {t('panel.login.successNext', { defaultValue: 'Next: choose the project folder your agents will work in.' })}
                  </p>
                )}
              </div>
            ) : (
              <>
                <p className="text-[13px] leading-relaxed text-gray-400">
                  {addAccountId !== null
                    ? t('panel.login.addIntro', {
                      defaultValue: 'Sign in once and this account is saved. After that, switch accounts from the list without signing out.',
                    })
                    : t('panel.login.intro', {
                      defaultValue: 'Vibisual runs agents with your Claude Code account. Sign in here — no separate terminal needed.',
                    })}
                </p>

                {/* (I) 저장된 계정으로 전환 — 로그인 방식보다 먼저. 한 번 로그인해 둔 계정은 다시 로그인하지 않는다. */}
                {!running && addAccountId === null && savedAccounts.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[12px] font-semibold text-gray-300">
                      {t('panel.login.savedTitle', { defaultValue: 'Switch to a saved account' })}
                    </span>
                    {savedAccounts.map((slot) => (
                      <button
                        key={slot.id}
                        type="button"
                        onClick={() => { void handleSwitch(slot.id); }}
                        disabled={switchingTo !== null}
                        className="flex items-center gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3.5 py-2.5 text-left transition-colors hover:border-emerald-400/60 disabled:opacity-50"
                      >
                        <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
                        <span className="min-w-0 flex-1 truncate text-[13px] text-gray-200">
                          {slot.status?.email ?? t('panel.options.account.signedIn', { defaultValue: 'Signed in' })}
                        </span>
                        {slot.status?.subscriptionType && (
                          <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[12px] font-semibold uppercase tracking-wider text-emerald-300">
                            {slot.status.subscriptionType}
                          </span>
                        )}
                        <span className="shrink-0 text-[12px] text-emerald-300">
                          {switchingTo === slot.id
                            ? t('panel.options.account.switching', { defaultValue: 'Switching…' })
                            : t('panel.options.account.use', { defaultValue: 'Use' })}
                        </span>
                      </button>
                    ))}
                    {switchFailed && (
                      <p role="alert" className="text-[12px] text-red-300">
                        {t('panel.options.account.actionFailed', { defaultValue: 'That did not work. Try again.' })}
                      </p>
                    )}
                    <span className="pt-1 text-[12px] text-gray-500">
                      {t('panel.login.orSignIn', { defaultValue: 'Or sign in below.' })}
                    </span>
                  </div>
                )}

                {/* 방식 선택 — 시작 전에만 바꿀 수 있다(진행 중 변경은 PTY 인자와 어긋난다). */}
                {!running && (
                  <div className="flex flex-col gap-2">
                    <ModeCard
                      active={mode === 'claudeai'}
                      onClick={() => setMode('claudeai')}
                      title={t('panel.login.modeSubscription', { defaultValue: 'Claude subscription' })}
                      desc={t('panel.login.modeSubscriptionDesc', { defaultValue: 'Pro / Max plan — usage counts against your plan.' })}
                    />
                    <ModeCard
                      active={mode === 'console'}
                      onClick={() => setMode('console')}
                      title={t('panel.login.modeConsole', { defaultValue: 'Anthropic Console' })}
                      desc={t('panel.login.modeConsoleDesc', { defaultValue: 'API account — usage is billed per token.' })}
                    />
                    <label className="mt-0.5 flex flex-col gap-1">
                      <span className="text-[12px] text-gray-500">
                        {t('panel.login.emailLabel', { defaultValue: 'Email (optional — prefills the sign-in page)' })}
                      </span>
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => { setEmail(e.target.value); setInputError(null); }}
                        aria-invalid={inputError === 'email' || undefined}
                        placeholder="you@example.com"
                        className="rounded-md border border-gray-700 bg-gray-950 px-2.5 py-1.5 text-[13px] text-gray-200 outline-none placeholder:text-gray-600 focus:border-violet-500/60"
                      />
                    </label>
                  </div>
                )}

                {/* 진행 중 — 추출한 URL / 코드 입력 */}
                {running && (
                  <div className="flex flex-col gap-2.5">
                    {scan.url ? (
                      <div className="flex flex-col gap-2 rounded-lg border border-violet-500/30 bg-violet-500/5 px-3.5 py-3">
                        <span className="text-[13px] text-violet-200">
                          {t('panel.login.openBrowser', { defaultValue: 'Approve the sign-in in your browser, then come back here.' })}
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={handleOpenUrl}
                            className="rounded-md bg-violet-600 px-3 py-1.5 text-[13px] font-semibold text-white transition-colors hover:bg-violet-500"
                          >
                            {t('panel.login.openBrowserBtn', { defaultValue: 'Open in browser' })}
                          </button>
                          <button
                            type="button"
                            onClick={handleCopyUrl}
                            className="rounded-md border border-gray-700 px-3 py-1.5 text-[13px] text-gray-300 transition-colors hover:border-gray-600 hover:text-white"
                          >
                            {copied
                              ? t('panel.login.copied', { defaultValue: 'Copied' })
                              : t('panel.login.copyUrl', { defaultValue: 'Copy link' })}
                          </button>
                        </div>
                        <code className="truncate text-[12px] text-gray-500">{scan.url}</code>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 rounded-lg border border-gray-800 bg-gray-950/60 px-3.5 py-3 text-[13px] text-gray-400">
                        <span className="h-2 w-2 animate-pulse rounded-full bg-violet-400" />
                        {checking
                          ? t('panel.codexLogin.checking', { defaultValue: 'Checking sign-in…' })
                          : t('panel.login.starting', { defaultValue: 'Starting sign-in…' })}
                      </div>
                    )}

                    {scan.wantsCode && (
                      <div className="flex flex-col gap-1.5 rounded-lg border border-gray-700 bg-gray-950/60 px-3.5 py-3">
                        <span className="text-[12px] text-gray-300">
                          {t('panel.login.codePrompt', { defaultValue: 'Paste the code shown in your browser.' })}
                        </span>
                        <div className="flex items-center gap-2">
                          <input
                            aria-label={t('panel.login.codePrompt', { defaultValue: 'Paste the code shown in your browser.' })}
                            value={code}
                            onChange={(e) => setCode(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') handleSendCode(); }}
                            placeholder={t('panel.login.codePlaceholder', { defaultValue: 'Authorization code' })}
                            className="min-w-0 flex-1 rounded-md border border-gray-700 bg-gray-900 px-2.5 py-1.5 font-mono text-[13px] text-gray-200 outline-none placeholder:text-gray-600 focus:border-violet-500/60"
                          />
                          <button
                            type="button"
                            onClick={handleSendCode}
                            disabled={!code.trim()}
                            className="rounded-md bg-violet-600 px-3 py-1.5 text-[13px] font-semibold text-white transition-colors hover:bg-violet-500 disabled:opacity-40"
                          >
                            {t('panel.login.sendCode', { defaultValue: 'Send' })}
                          </button>
                        </div>
                      </div>
                    )}

                  </div>
                )}

                {scan.failed && !running && (
                  <div className="rounded-lg border border-red-500/40 bg-red-500/5 px-3.5 py-2.5 text-[12px] text-red-300">
                    {t('panel.codexLogin.ended', { defaultValue: 'Sign-in did not complete. Try again.' })}
                  </div>
                )}

                {inputError && (
                  <div role="alert" className="rounded-lg border border-red-500/40 bg-red-500/5 px-3.5 py-2.5 text-[12px] text-red-300">
                    {inputError === 'email'
                      ? t('panel.login.invalidEmail', { defaultValue: 'Enter a valid email address, or leave it blank.' })
                      : t('panel.login.startFailed', { defaultValue: 'Could not start the sign-in process.' })}
                  </div>
                )}

                {startError && (
                  <div className="rounded-lg border border-red-500/40 bg-red-500/5 px-3.5 py-2.5 text-[12px] text-red-300">
                    {startError === 'no-transport'
                      ? t('panel.login.noTerminal', {
                        defaultValue: 'This window cannot run a terminal here. Open Vibisual on the desktop app to sign in.',
                      })
                      : t('panel.login.startFailed', { defaultValue: 'Could not start the sign-in process.' })}
                    {/* 실제 실패 사유를 함께 보인다 — 없으면 mac `posix_spawnp failed.`(node-pty spawn-helper 실행 권한 없음) 같은 원인이 한 줄 안내에 묻힌다. */}
                    {startError !== 'no-transport' && (
                      <span className="mt-1.5 block break-all font-mono text-[12px] text-red-300/70">{startError}</span>
                    )}
                  </div>
                )}

                {/* 터미널 폴백 — 우리가 못 알아본 프롬프트가 떠도 여기서 직접 응답한다. */}
                {running && !checking && (
                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowTerminal((v) => !v)}
                      className="flex items-center gap-1.5 self-start text-[12px] text-gray-500 transition-colors hover:text-gray-300 pointer-coarse:min-h-8"
                    >
                      <svg viewBox="0 0 24 24" className={`h-3.5 w-3.5 transition-transform ${showTerminal ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M9 18l6-6-6-6" />
                      </svg>
                      {t('panel.login.showTerminal', { defaultValue: 'Terminal' })}
                    </button>
                    {showTerminal && terminal && <LoginTerminal termId={terminal.termId} command={terminal.command} env={terminal.env} />}
                  </div>
                )}
              </>
            )}
          </div>

          {/* 푸터 */}
          {!succeeded && (
            <div className="flex items-center justify-between gap-2 border-t border-gray-800 px-4 py-3">
              <button
                type="button"
                onClick={() => { void recheck(); }}
                className="text-[12px] text-gray-500 transition-colors hover:text-gray-300 pointer-coarse:min-h-8"
              >
                {t('panel.login.recheck', { defaultValue: 'Check again' })}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleLater}
                  className="rounded-md border border-gray-700 px-3 py-1.5 text-[13px] text-gray-300 transition-colors hover:border-gray-600 hover:text-white"
                >
                  {t('panel.login.later', { defaultValue: 'Later' })}
                </button>
                {running ? (
                  <button
                    type="button"
                    onClick={stopLogin}
                    className="rounded-md border border-gray-700 px-3 py-1.5 text-[13px] text-gray-300 transition-colors hover:border-gray-600 hover:text-white"
                  >
                    {t('panel.login.stop', { defaultValue: 'Stop' })}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => { void handleStart(); }}
                    className="rounded-md bg-violet-600 px-4 py-1.5 text-[13px] font-semibold text-white transition-colors hover:bg-violet-500"
                  >
                    {t('panel.login.start', { defaultValue: 'Sign in' })}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </LayerRoot>
    </>,
    document.body,
  );
}

function ModeCard({ active, onClick, title, desc }: {
  active: boolean;
  onClick: () => void;
  title: string;
  desc: string;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
        active
          ? 'border-violet-500/60 bg-violet-500/10'
          : 'border-gray-800 bg-gray-950/50 hover:border-gray-700'
      }`}
    >
      <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${active ? 'border-violet-400' : 'border-gray-600'}`}>
        {active && <span className="h-2 w-2 rounded-full bg-violet-400" />}
      </span>
      <span className="flex flex-col gap-0.5">
        <span className={`text-[13px] font-semibold ${active ? 'text-violet-100' : 'text-gray-300'}`}>{title}</span>
        <span className="text-[12px] text-gray-500">{desc}</span>
      </span>
    </button>
  );
}
