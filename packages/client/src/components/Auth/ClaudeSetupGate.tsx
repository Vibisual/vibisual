import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { CLAUDE_SETUP_READY_HOLD_MS } from '@vibisual/shared';
import { useBackdropDismiss } from '../../hooks/usePopupDismiss.js';
import { useGraphStore } from '../../stores/graphStore.js';
import { isSetupGateOpen, shouldSummonLogin } from './setupGateFlow.js';
import { hasProjectFolder } from './projectFolderGateFlow.js';
import { LanguageSwitcher } from '../Layout/LanguageSwitcher.js';
import { useOnboardingGate } from '../../stores/onboardingGates.js';
import { Z_LAYER } from '../../theme/zLayers.js';
import { LayerRoot } from '../Layout/LayerRoot.js';

/**
 * §4 (첫 실행 설치 온보딩) — CLI 설치 게이트 + 배너. CLI 없음을 알리는 유일한 자리다(`LoginWindow` 는 `error` 면 안 뜬다).
 * 권장형(차단 ❌ — [나중에] 면 배너가 남는다) · z-index 는 `LoginWindow` 위 · `ready` 면 성공 표시 후 로그인으로 넘긴다([계속]·바깥 클릭도)
 * · 수동 명령 + 공식 문서는 늘 보인다. ⚠ 판정은 `setupGateFlow.ts` 에 — `useEffect` deps 에 얽히면 "준비 완료" 타이머가 자기를 지워 멈춘다.
 */

const Z = Z_LAYER.GATE_SETUP;

export function ClaudeSetupGate(): React.JSX.Element | null {
  const { t } = useTranslation();
  const setup = useGraphStore((s) => s.claudeSetup);
  const progress = useGraphStore((s) => s.claudeSetupProgress);
  const dismissed = useGraphStore((s) => s.setupGateDismissed);
  const forced = useGraphStore((s) => s.setupGateForced);
  const setSetupGate = useGraphStore((s) => s.setSetupGate);
  const install = useGraphStore((s) => s.installClaudeSetup);
  const refresh = useGraphStore((s) => s.refreshClaudeSetup);
  const setLoginGate = useGraphStore((s) => s.setLoginGate);
  const refreshAuth = useGraphStore((s) => s.refreshClaudeAuth);
  // §5.25 (C) — 코덱스·로컬을 고른 사람에게 이 창이 저절로 뜨지 않게 하는 축.
  const engineChoice = useGraphStore((s) => s.userDefaults?.engineChoice);

  const [copied, setCopied] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const outputRef = useRef<HTMLPreElement | null>(null);

  /** 설치 직후 잠깐 남는 "완료" 표시 — 없으면 `needsSetup`·`forced` 가 동시에 꺼져 창이 확인 없이 사라진다. 게이트를 보고 있던 사람에게만. */
  const [justCompleted, setJustCompleted] = useState(false);
  const wasOpenRef = useRef(false);
  const wasForcedRef = useRef(false);
  /** 인계는 한 번만 — 자동 만료와 [계속] 이 겹쳐도 로그인 창을 두 번 부르지 않게. */
  const handedOffRef = useRef(false);

  const shouldOpen = isSetupGateOpen({ setup, justCompleted, forced, dismissed, engineChoice });

  // §4 (첫 실행 온보딩) — 이 창의 백드롭이 헤더까지 덮으므로, 그 동안 헤더 언어 전환기를
  //   창 위로 띄우게 알린다(HeaderLanguageSlot). 새 OS 에 갓 깔면 이 창이 첫 화면이다.
  useOnboardingGate('setup', shouldOpen);

  /** 다음 단계(로그인)로 넘긴다 — 닫히는 모든 경로(자동 만료·[계속]·바깥 클릭)가 여기로 모인다. 판정은 그 순간의 스토어 값으로(오래된 클로저 값 ❌). */
  const handOffToLogin = useCallback(() => {
    if (handedOffRef.current) return;
    const now = useGraphStore.getState();
    // 확인 표시를 보여 주는 사이에 실행본이 다시 사라졌다면(재판정 실패 등) 넘길 단계가 아니다.
    if (now.claudeSetup?.phase !== 'ready') return;
    handedOffRef.current = true;
    if (shouldSummonLogin(now.claudeAuth)) {
      setLoginGate({ forced: true, dismissed: false });
      return;
    }
    // 로그인이 이미 확인됐다 — 로그인 창이 하던 다음 칸(폴더)·버블 복귀를 여기서 잇는다(`CodexSetupGate` 와 같은 결).
    if (!hasProjectFolder({ projects: now.projects, stubProjects: now.stubProjects })) {
      now.setProjectGate({ forced: true, dismissed: false, reason: 'onboarding' });
    }
    now.resumeClaudeEntry();
  }, [setLoginGate]);

  /** [계속] / 바깥 클릭 — 확인 시간을 기다리지 않고 곧바로 다음 단계로. */
  const continueNow = useCallback(() => {
    setJustCompleted(false);
    setSetupGate({ forced: false, dismissed: false });
    handOffToLogin();
  }, [setSetupGate, handOffToLogin]);

  // ① 게이트를 보고 있었는지만 기록한다. 준비 완료 뒤에는 갱신하지 않는다 — 완료 확인 구간이
  //    스스로 `shouldOpen` 을 참으로 만들기 때문에, 여기서 덮으면 "보고 있었다"가 지워진다.
  useEffect(() => {
    if (setup?.phase !== 'ready') wasOpenRef.current = shouldOpen;
  }, [setup?.phase, shouldOpen]);

  // ② 준비 완료 전이 감지 — 확인 표시를 켜고, 로그인 상태를 미리 다시 물어 둔다(설치 전에
  //    캐시된 값은 실행본이 없던 시절의 'cli-missing' 이라, 그대로면 로그인 창이 안 뜬다).
  //    이미 설치된 상태에서 새로 forced 로 열린 경우(엔진 선택)도 같은 완료다 — phase 가 안 바뀌어 전이만 보면 "계속하는 중"에 멈춘다.
  //    판정 전(setup 없음)에는 forced 상승을 소비하지 않는다 — 판정이 ready 로 도착했을 때 인계해야 한다.
  useEffect(() => {
    if (!setup?.phase) return;
    const newlyForced = forced && !wasForcedRef.current;
    wasForcedRef.current = forced;
    if (setup.phase !== 'ready') return;
    if (!wasOpenRef.current && !newlyForced) return;
    wasOpenRef.current = false;
    handedOffRef.current = false;
    setJustCompleted(true);
    void refreshAuth();
  }, [setup?.phase, forced, refreshAuth]);

  /**
   * ③ 확인 표시 만료 → 닫고 로그인으로 인계. forced 도 내린다 — 이미 설치된 경로는 `applyClaudeSetup` 이 내려 주지 않아 창이 남는다.
   * ⚠ deps 에 열림 판정(`shouldOpen`)을 달지 않는다(`continueNow` 는 고정 참조) — 달면 효과가 다시 돌며 정리가 방금 건 타이머를 지워, 게이트가 "준비 완료"에서 멈추고 뒤의 로그인 창까지 막힌다.
   */
  useEffect(() => {
    if (!justCompleted) return;
    const id = setTimeout(continueNow, CLAUDE_SETUP_READY_HOLD_MS);
    return () => clearTimeout(id);
  }, [justCompleted, continueNow]);

  // 설치 로그 자동 스크롤 — 마지막 줄이 항상 보이게.
  useEffect(() => {
    if (outputRef.current) outputRef.current.scrollTop = outputRef.current.scrollHeight;
  }, [progress?.output]);

  const handleCopy = useCallback(() => {
    if (!setup?.installCommand) return;
    void navigator.clipboard.writeText(setup.installCommand).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1_500);
    }).catch(() => {});
  }, [setup?.installCommand]);

  const handleRecheck = useCallback(() => {
    setRechecking(true);
    void refresh(true).finally(() => setRechecking(false));
  }, [refresh]);

  // 백드롭 닫기는 공통 규약(useBackdropDismiss)에 위임한다 — 창 안에서 시작한 제스처(드래그·
  // 텍스트 선택)는 밖에서 끝나도 닫지 않는다. 준비 완료 전에는 아무 일도 하지 않는다.
  const backdrop = useBackdropDismiss(() => {
    if (setup?.phase === 'ready') continueNow();
  });

  if (!shouldOpen || !setup) return null;

  const installing = setup.phase === 'installing' || progress?.status === 'running' || progress?.status === 'starting';
  const failed = setup.phase === 'failed' || progress?.status === 'error';
  const ready = setup.phase === 'ready';

  return createPortal(
    <>
      {/* 준비가 끝난 뒤에는 바깥을 눌러도 넘어간다 — 설치 중에 누르는 것은 무시(중단 아님). */}
      <div className="fixed inset-0 bg-black/70 backdrop-blur-[2px]" style={{ zIndex: Z - 1 }} {...backdrop} />
      <LayerRoot modal={{ labelledBy: 'claude-setup-title' }} className="pointer-events-none fixed inset-0 flex items-center justify-center p-4" style={{ zIndex: Z }}>
        <div
          className="pointer-events-auto flex max-h-[90dvh] w-[620px] max-w-[94vw] flex-col overflow-hidden rounded-xl border border-sky-500/40 bg-gray-900 shadow-2xl"
          style={{ boxShadow: '0 0 0 1px rgba(56,189,248,0.2), 0 25px 50px -12px rgba(0,0,0,0.85), 0 0 40px -8px rgba(56,189,248,0.35)' }}
        >
          {/* 헤더 */}
          <div className="flex items-center gap-2.5 border-b border-gray-800 px-4 py-3">
            <svg viewBox="0 0 24 24" className="h-5 w-5 text-sky-400" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <path d="M7 10l5 5 5-5" />
              <path d="M12 15V3" />
            </svg>
            <h3 id="claude-setup-title" className="min-w-0 flex-1 truncate text-sm font-bold text-gray-100">
              {t('panel.setup.title', { defaultValue: 'Install Claude Code' })}
            </h3>
            {setup.version && (
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[12px] font-semibold text-emerald-300">
                {setup.version}
              </span>
            )}
            {/* §4 (온보딩) — 폰 전용 언어 전환기. 데스크톱은 헤더 전환기(HeaderLanguageSlot)가 이 창 위로 떠 두 개가 되고, 폰(max-md)은 그 띄우기가 없고
               (liftedSlotPosition → null) 옵션창도 백드롭 뒤라 여기가 유일한 입구다. */}
            <div className="shrink-0 md:hidden"><LanguageSwitcher portalMenu menuZIndex={Z + 100} /></div>
          </div>

          <div className="flex flex-col gap-3 overflow-y-auto px-4 py-3.5">
            {ready ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/5 px-3.5 py-3 text-sm text-emerald-200">
                  <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 6L9 17l-5-5" />
                  </svg>
                  {t('panel.setup.ready', { defaultValue: 'Claude Code is ready. Continuing…' })}
                </div>
                {/* 다음 칸이 무엇인지 먼저 알려 준다 — 이 창은 로그인 창에 자리를 넘기며 닫힌다. */}
                <p className="px-0.5 text-[12px] text-gray-500">
                  {t('panel.setup.readyNext', { defaultValue: 'Next: sign in to your Claude account.' })}
                </p>
              </div>
            ) : (
              <>
                <p className="text-[13px] leading-relaxed text-gray-400">
                  {t('panel.setup.intro', {
                    defaultValue: 'Vibisual runs its agents with the Claude Code CLI, which is not installed on this computer yet. Install it here — no terminal needed.',
                  })}
                </p>

                {/* 설치 명령 — 자동 설치가 실제로 실행하는 것과 같은 문자열(서버가 조립해 내려준다). */}
                <div className="flex flex-col gap-1.5 rounded-lg border border-gray-800 bg-gray-950/70 px-3.5 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] uppercase tracking-wider text-gray-500">
                      {t('panel.setup.commandLabel', { defaultValue: 'Install command' })}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="shrink-0 text-[12px] text-gray-500 transition-colors hover:text-gray-300 pointer-coarse:min-h-8 pointer-coarse:px-2"
                    >
                      {copied
                        ? t('panel.setup.copied', { defaultValue: 'Copied' })
                        : t('panel.setup.copy', { defaultValue: 'Copy' })}
                    </button>
                  </div>
                  <code className="block overflow-x-auto whitespace-pre font-mono text-[12px] text-gray-300">
                    {setup.installCommand}
                  </code>
                </div>

                {!setup.canAutoInstall && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-3.5 py-2.5 text-[12px] text-amber-200">
                    {t('panel.setup.manualOnly', {
                      defaultValue: 'Automatic install is not available on this platform. Run the command above in a terminal, then choose "Check again".',
                    })}
                  </div>
                )}

                {failed && (
                  <div className="flex flex-col gap-1.5 rounded-lg border border-red-500/40 bg-red-500/5 px-3.5 py-2.5 text-[12px] text-red-300">
                    <span>{t('panel.setup.failed', { defaultValue: 'The install did not complete. Run the command above in a terminal, then choose "Check again".' })}</span>
                    {(setup.error ?? progress?.error) && (
                      <span className="break-all font-mono text-[12px] text-red-400/80">{setup.error ?? progress?.error}</span>
                    )}
                  </div>
                )}

                {/* 진행 로그 */}
                {progress && (
                  <div className="flex flex-col gap-1.5 rounded-lg border border-gray-800 bg-gray-950/70 px-3.5 py-2.5">
                    <div className="flex items-center gap-2 text-[12px]">
                      <span
                        className={`inline-block h-2 w-2 rounded-full ${
                          installing ? 'animate-pulse bg-sky-400' :
                          progress.status === 'done' ? 'bg-emerald-400' :
                          progress.status === 'error' ? 'bg-red-400' : 'bg-gray-500'
                        }`}
                      />
                      <span className="font-semibold text-gray-300">
                        {installing
                          ? t('panel.setup.installing', { defaultValue: 'Installing…' })
                          : progress.status === 'done'
                            ? t('panel.setup.installDone', { defaultValue: 'Installed' })
                            : t('panel.setup.installFailed', { defaultValue: 'Install failed' })}
                      </span>
                    </div>
                    {progress.output && (
                      <pre
                        ref={outputRef}
                        className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-black/40 px-2 py-1 font-mono text-[12px] leading-relaxed text-gray-400"
                      >
                        {progress.output}
                      </pre>
                    )}
                  </div>
                )}

                <a
                  href={setup.docsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="self-start text-[12px] text-sky-400 underline transition-colors hover:text-sky-300"
                >
                  {t('panel.setup.docs', { defaultValue: 'Official installation guide' })}
                </a>
              </>
            )}
          </div>

          {/* 푸터 — 준비 완료면 [계속] 하나. 자동으로도 넘어가지만, 누를 자리가 항상 있어야 한다. */}
          {ready ? (
            <div className="flex items-center justify-end gap-2 border-t border-gray-800 px-4 py-3">
              <button
                type="button"
                autoFocus
                onClick={continueNow}
                className="rounded-md bg-sky-600 px-4 py-1.5 text-[13px] font-semibold text-white transition-colors hover:bg-sky-500"
              >
                {t('panel.setup.continue', { defaultValue: 'Continue' })}
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 border-t border-gray-800 px-4 py-3">
              <button
                type="button"
                onClick={handleRecheck}
                disabled={rechecking}
                className="text-[12px] text-gray-500 transition-colors hover:text-gray-300 disabled:opacity-50 pointer-coarse:min-h-8"
              >
                {rechecking
                  ? t('panel.setup.rechecking', { defaultValue: 'Checking…' })
                  : t('panel.setup.recheck', { defaultValue: 'Check again' })}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSetupGate({ forced: false, dismissed: true })}
                  className="rounded-md border border-gray-700 px-3 py-1.5 text-[13px] text-gray-300 transition-colors hover:border-gray-600 hover:text-white"
                >
                  {t('panel.setup.later', { defaultValue: 'Later' })}
                </button>
                {setup.canAutoInstall && (
                  <button
                    type="button"
                    onClick={() => { void install(); }}
                    disabled={installing}
                    className="rounded-md bg-sky-600 px-4 py-1.5 text-[13px] font-semibold text-white transition-colors hover:bg-sky-500 disabled:opacity-50"
                  >
                    {installing
                      ? t('panel.setup.installing', { defaultValue: 'Installing…' })
                      : failed
                        ? t('panel.setup.retry', { defaultValue: 'Try again' })
                        : t('panel.setup.install', { defaultValue: 'Install' })}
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

/** [나중에] 로 닫으면 남는 상단 배너 — 누르면 게이트가 다시 열린다(막지 않되 없다는 사실은 계속 보이게). */
export function ClaudeSetupBanner(): React.JSX.Element | null {
  const { t } = useTranslation();
  const setup = useGraphStore((s) => s.claudeSetup);
  const dismissed = useGraphStore((s) => s.setupGateDismissed);
  const forced = useGraphStore((s) => s.setupGateForced);
  const setSetupGate = useGraphStore((s) => s.setSetupGate);

  const needsSetup = setup !== null && (setup.phase === 'missing' || setup.phase === 'failed');
  if (!needsSetup || !dismissed || forced) return null;

  return (
    <button
      type="button"
      onClick={() => setSetupGate({ forced: true })}
      className="flex w-full items-center justify-center gap-2 border-b border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-[12px] text-sky-200 transition-colors hover:bg-sky-500/20"
    >
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 8v5" />
        <path d="M12 16h.01" />
      </svg>
      {/* 폰에서는 한 줄로 접는다(… 로 줄임) — 헤더 위에 쌓이는 띠가 두세 줄씩 화면을 먹었다. 눌러 여는 창이 전문을 말한다. */}
      <span className="min-w-0 max-md:truncate">
        {t('header.setupBanner.text', { defaultValue: 'Claude Code is not installed — agents cannot run yet.' })}
      </span>
      <span className="shrink-0 whitespace-nowrap font-semibold underline">
        {t('header.setupBanner.action', { defaultValue: 'Install' })}
      </span>
    </button>
  );
}
