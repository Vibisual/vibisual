import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ClaudeUsageLimit, UsageCollectorStatus } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { ScrollFade } from '../ScrollFade.js';
import { useBackdropDismiss } from '../../hooks/usePopupDismiss.js';
import { ProviderTabs } from '../Engine/ProviderTabs.js';
import { useCodexUsage, refreshCodexUsage } from '../../hooks/useCodexUsage.js';
import { CostPill } from './CostPill.js';
import { LimitGauge } from './LimitGauge.js';
import { LocalResourceSection } from './LocalResourceSection.js';
import { CreditPages } from './CreditPages.js';
import { isSessionLimit, isWeeklyAllLimit } from '../../utils/usageLimits.js';
import { formatLocaleTime } from '../../utils/localeTime.js';
import { LayerRoot } from '../Layout/LayerRoot.js';

// SCENARIO.md §4 — 사용량 팝업. 원천은 `claude -p "/usage"` probe 와 statusLine 수집기 — 서버가 더 최근 것을 골라 준다(팝업은 고르지 않는다). OAuth 직접 조회 ❌(약관).

const API_BASE = '';

interface UsagePopupProps {
  onClose: () => void;
}

/** 직접 조회가 막혔을 때만 뜨는 안내 + statusLine 폴백 스위치 자리. */
function ErrorNotice({ error }: { error: string }): React.JSX.Element {
  const { t } = useTranslation();
  const msg =
    error === 'no-credentials' ? t('panel.usage.errNoCredentials')
      : error === 'awaiting-statusline' ? t('panel.usage.errAwaitingStatusLine')
        : error === 'cli-unavailable' ? t('panel.usage.errCliUnavailable')
          : error === 'unauthorized' ? t('panel.usage.errUnauthorized')
            : t('panel.usage.errNetwork');
  return (
    <div className="flex gap-2 rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[12px] leading-relaxed text-amber-200">
      <svg className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 16v-4" />
        <path d="M12 8h.01" />
      </svg>
      <span>{msg}</span>
    </div>
  );
}

interface CollectorSectionProps {
  status: UsageCollectorStatus | null;
  failed: boolean;
  busy: boolean;
  onToggle: (enable: boolean) => void;
}

/** statusLine 폴백 스위치 — 직접 조회가 안 될 때만 보인다. */
function CollectorSection({ status, failed, busy, onToggle }: CollectorSectionProps): React.JSX.Element {
  const { t } = useTranslation();
  const installed = status?.installed === true;

  return (
    <div className="flex flex-col gap-2 border-t border-gray-700 px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <span className="text-xs font-semibold text-gray-200">{t('panel.usage.collectorTitle')}</span>
          <span className="text-[12px] text-gray-500">
            {installed ? t('panel.usage.collectorOnHint') : t('panel.usage.collectorOffHint')}
          </span>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => onToggle(!installed)}
          className={`flex-shrink-0 rounded px-3 py-1.5 text-[12px] font-semibold transition-colors duration-150 disabled:opacity-50 ${
            installed
              ? 'border border-gray-700 text-gray-300 hover:bg-gray-800'
              : 'bg-blue-600 text-white hover:bg-blue-500'
          }`}
        >
          {installed ? t('panel.usage.collectorDisable') : t('panel.usage.collectorEnable')}
        </button>
      </div>

      {installed && status?.passthroughCommand && (
        <div className="rounded border border-gray-700 bg-gray-800/40 px-2.5 py-1.5 text-[12px] leading-relaxed text-gray-400">
          {t('panel.usage.collectorPassthrough')}
        </div>
      )}
      {!installed && status?.foreign && (
        <div className="rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[12px] leading-relaxed text-amber-200">
          {t('panel.usage.collectorForeign')}
        </div>
      )}
      {(failed || status?.error) && (
        <div className="rounded border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-[12px] leading-relaxed text-red-300">
          {status?.error ?? t('panel.usage.collectorFailed')}
        </div>
      )}
      {installed && (
        <div className="text-[12px] leading-relaxed text-gray-600">
          {t('panel.usage.collectorRestartHint')}
        </div>
      )}
    </div>
  );
}

export const UsagePopup = memo(function UsagePopup({ onClose }: UsagePopupProps): React.JSX.Element {
  const { t } = useTranslation();
  const main = useGraphStore(s => s.userDefaults?.engineChoice?.kind ?? 'claude');
  const [engine, setEngine] = useState(main);
  useEffect(() => setEngine(main), [main]);
  const codexAuth = useGraphStore(s => s.codexAuth);
  const codexLoggedIn = codexAuth?.loggedIn === true;
  const claudeLoggedIn = useGraphStore(s => s.claudeAuth?.loggedIn === true);
  const codex = useCodexUsage(engine === 'codex' && codexLoggedIn, codexAuth);
  const claudeUsage = useGraphStore((s) => s.claudeUsage);
  const rateLimits = useGraphStore((s) => s.rateLimits);
  const agents = useGraphStore((s) => s.agents);
  const agentProjects = useGraphStore((s) => s.agentProjects);
  const activeProject = useGraphStore((s) => s.activeProject);

  // 리셋 카운트다운용 1초 틱 — 팝업이 열려 있는 동안만 돈다.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // §7.19 — 하단 비용 줄이 여는 비용·토큰 지도. 상태를 **여기서** 드는 이유는 Esc 때문이다:
  //   위에 비용 팝업이 떠 있으면 Esc 는 그것부터 닫아야 하는데, 그 사실을 이 팝업이 알아야
  //   자기 차례를 비켜설 수 있다(전역 플래그로 두면 이 팝업이 닫힌 뒤에도 켜진 채 남는다).
  const [costOpen, setCostOpen] = useState(false);

  useEffect(() => {
    function handleKey(e: KeyboardEvent): void {
      // 위에 있는 것부터 닫는다 — 비용 팝업이 자기 Esc 로 먼저 닫히고, 그다음 차례가 이 팝업.
      if (e.key === 'Escape' && !costOpen) onClose();
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, costOpen]);

  // 열 때 한 번 최신값을 받아온다(스냅샷으로도 오지만, 팝업을 연 순간이 가장 보고 싶은 시점).
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const refresh = useCallback((): void => {
    if (engine === 'local') return;
    if (engine === 'codex') { if (codexLoggedIn) void refreshCodexUsage(); return; }
    if (!claudeLoggedIn) return;
    setRefreshing(true);
    void (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/claude-usage/refresh`, { method: 'POST' });
        setRefreshFailed(!res.ok);
      } catch {
        // 스냅샷에 남아 있는 직전 값으로 계속 보여주되, 실패 사실은 숨기지 않는다.
        setRefreshFailed(true);
      } finally {
        setRefreshing(false);
      }
    })();
  }, [engine, codexLoggedIn, claudeLoggedIn]);
  useEffect(() => { refresh(); }, [refresh]);

  const limits = claudeUsage?.limits ?? [];
  const sessionLimit = useMemo(() => limits.find(isSessionLimit), [limits]);
  const weeklyAll = useMemo(() => limits.find(isWeeklyAllLimit), [limits]);
  const scopedWeekly = useMemo(
    () => limits.filter((l): l is ClaudeUsageLimit & { scopeLabel: string } => Boolean(l.scopeLabel)),
    [limits],
  );

  // 직접 조회가 비면 statusLine 값으로 대체한다.
  const usingFallback = limits.length === 0;
  // 값을 받은 뒤엔 CLI 가 보고한 줄만 — 인증된 Ultra 는 5시간 한도가 없어 그 줄이 없다. 아무것도 모를 때만 두 자리를 비워 둔다.
  const showSession = usingFallback || sessionLimit !== undefined;
  const showWeekly = usingFallback || weeklyAll !== undefined;
  const sessionPct = usingFallback ? rateLimits?.used5h : sessionLimit?.percent;
  const sessionReset = usingFallback ? rateLimits?.resetAt5h : sessionLimit?.resetsAt;
  const weeklyPct = usingFallback ? rateLimits?.used7d : weeklyAll?.percent;
  const weeklyReset = usingFallback ? rateLimits?.resetAt7d : weeklyAll?.resetsAt;

  const updatedAt = claudeUsage?.fetchedAt ?? rateLimits?.updatedAt;
  const showCollector = engine === 'claude' && (usingFallback || Boolean(claudeUsage?.error));

  /** §4 — 카운트다운이 0 을 지나면 한 번 다시 받는다(리셋 후 100% 고착의 클라 안전망). 같은 리셋 시각엔 한 번만. */
  const reactedResets = useRef<Set<number>>(new Set());
  useEffect(() => {
    if (engine !== 'claude') return;
    for (const target of [sessionReset, weeklyReset]) {
      if (typeof target !== 'number') continue;
      if (now <= target + 2_000) continue;
      if (reactedResets.current.has(target)) continue;
      reactedResets.current.add(target);
      refresh();
    }
  }, [engine, now, sessionReset, weeklyReset, refresh]);

  // statusLine 폴백 스위치 상태 — 직접 조회가 막혔을 때만 쓰인다.
  const [collector, setCollector] = useState<UsageCollectorStatus | null>(null);
  const [collectorBusy, setCollectorBusy] = useState(false);
  const [collectorFailed, setCollectorFailed] = useState(false);

  useEffect(() => {
    if (!showCollector) return;
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/usage-collector`);
        if (!alive) return;
        if (!res.ok) { setCollectorFailed(true); return; }
        setCollector(await res.json() as UsageCollectorStatus);
        setCollectorFailed(false);
      } catch {
        if (alive) setCollectorFailed(true);
      }
    })();
    return () => { alive = false; };
  }, [showCollector]);

  const handleToggle = useCallback((enable: boolean): void => {
    setCollectorBusy(true);
    void (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/usage-collector`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enable }),
        });
        if (!res.ok) { setCollectorFailed(true); return; }
        setCollector(await res.json() as UsageCollectorStatus);
        setCollectorFailed(false);
      } catch {
        setCollectorFailed(true);
      } finally {
        setCollectorBusy(false);
      }
    })();
  }, []);

  // Vibisual 자신이 굴린 몫 — 활성 탭 스코프(헤더 배지와 같은 집계 기준).
  const local = useMemo(() => {
    const inProject = activeProject
      ? agents.filter((a) => agentProjects[a.id] === activeProject)
      : [];
    let input = 0;
    let output = 0;
    for (const a of inProject) {
      input += a.totalInputTokens ?? 0;
      output += a.totalOutputTokens ?? 0;
    }
    return { count: inProject.length, input, output };
  }, [agents, agentProjects, activeProject]);

  const backdrop = useBackdropDismiss(onClose);

  return (
    <LayerRoot
      modal={{ labelledBy: 'usage-popup-title' }}
      className="fixed inset-0 z-usage flex items-center justify-center bg-black/60 backdrop-blur-sm"
      {...backdrop}
    >
      <div
        className="mx-4 flex h-[min(80dvh,36rem)] w-full max-w-md flex-col rounded-lg border border-gray-700 bg-gray-900 shadow-2xl shadow-black/50"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header — 제목 + 플랜 배지 + 새로고침 + 닫기 */}
        <div className="flex shrink-0 items-center gap-2 border-b border-gray-700 px-4 py-3">
          <svg className="h-4 w-4 flex-shrink-0 text-blue-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 20v-6" />
            <path d="M6 20V10" />
            <path d="M18 20V4" />
          </svg>
          <span id="usage-popup-title" className="min-w-0 truncate text-sm font-semibold text-gray-100">{t('providers.usage')} · {t(`providers.${engine}`)}</span>
          {engine === 'claude' && claudeUsage?.plan && (
            <span className="rounded bg-violet-500/20 px-1.5 py-0.5 text-[12px] font-semibold text-violet-300">
              {claudeUsage.plan}
            </span>
          )}
          {engine === 'codex' && codexLoggedIn && codex.usage?.plan && (
            <span className="rounded bg-violet-500/20 px-1.5 py-0.5 text-[12px] font-semibold text-violet-300">
              {codex.usage.plan}
            </span>
          )}
          <div className="flex-1" />
          <button
            type="button"
            onClick={refresh}
            disabled={refreshing || codex.busy || engine === 'local'}
            title={t('panel.usage.refresh')}
            aria-label={t('panel.usage.refresh')}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-gray-400 hover:bg-gray-800 hover:text-gray-200 disabled:opacity-40 pointer-coarse:h-9 pointer-coarse:w-9"
          >
            <svg className={`h-3.5 w-3.5 ${(engine === 'codex' ? codex.busy : refreshing) ? 'animate-spin' : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <polyline points="21 3 21 9 15 9" />
            </svg>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-gray-400 hover:bg-gray-800 hover:text-gray-200 pointer-coarse:h-9 pointer-coarse:w-9"
            aria-label={t('panel.usage.close')}
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* §5.25 (C) — 탭은 보기만, 메인 제공자는 [기본으로 설정]이 바꾼다. */}
        <div className="px-4 pt-3"><ProviderTabs value={engine} onChange={setEngine} showSetMain /></div>
        <ScrollFade fill className="min-h-0 flex-1">
          {/* 올모델은 구독 한도가 아니라 **이 PC 의 자원**을 쓴다 — 그것이 이 탭의 사용량이다(§5.19 (F)). */}
          {engine === 'local' && <LocalResourceSection />}
          {/* §4 OpenAI 비즈니스 크레딧 — 코덱스도 Claude 와 같은 페이지 묶음(구독 한도·개인·비즈니스). 구독 한도 페이지에 이 탭의 게이지가 들어간다. */}
          {engine === 'codex' && <CreditPages variant="popup" vendor="openai" codexUsage={codexLoggedIn ? codex.usage : null} subscription={<div className="flex flex-col gap-4 py-3">
            {!codexLoggedIn ? <button type="button" className="text-left text-xs text-blue-400" onClick={() => { const state = useGraphStore.getState(); if (state.codexSetup?.phase === 'ready') state.setCodexLoginGate({ forced: true, dismissed: false }); else state.setCodexSetupGate({ forced: true, dismissed: false }); }}>{t('providers.signIn')}</button> : <>
              {codex.usage?.windows.map(window => <LimitGauge key={window.id} label={`${window.label} · ${window.windowDurationMins === 300 ? t('panel.usage.session5h') : window.windowDurationMins === 10080 ? t('panel.usage.weekly7d') : window.windowDurationMins ? t('providers.window', { minutes: window.windowDurationMins }) : window.id}`} used={window.usedPercent} resetAt={window.resetsAt} now={now} showRemaining />)}
              <div className="flex flex-col gap-1 text-xs" role="status" aria-live="polite">
                <p className={`min-h-4 ${codex.usage?.error ? 'text-amber-300' : 'text-gray-400'}`}>
                  {codex.busy ? t('panel.options.account.checking') : codex.usage?.error
                    ? t(codex.usage.windows.length || codex.usage.credits || codex.usage.resetCredits ? 'panel.usage.refreshFailed' : 'providers.noUsage') : '\u00a0'}
                </p>
                <p className="min-h-4 text-gray-500">
                  {codex.usage?.fetchedAt && (codex.usage.windows.length || codex.usage.credits || codex.usage.resetCredits)
                    ? t('panel.usage.lastUpdated', { time: formatLocaleTime(codex.usage.fetchedAt, 'time') })
                    : t('panel.usage.neverUpdated')}
                </p>
              </div>
            </>}
          </div>} />}
          {/* §4 API 크레딧 — 구독 한도 페이지에 이 팝업의 게이지·수집기·토큰 합이 들어간다. */}
          {engine === 'claude' && <CreditPages variant="popup" subscription={<div className="-mx-4 flex flex-col">
          <div className="flex flex-col gap-4 px-4 py-3">
            {claudeUsage?.error && <ErrorNotice error={claudeUsage.error} />}

            {showSession && (
              <LimitGauge
                label={t('panel.usage.fiveHourLimit')}
                used={sessionPct}
                resetAt={sessionReset}
                now={now}
                showRemaining
              />
            )}
            {showWeekly && (
              <LimitGauge
                label={t('panel.usage.weeklyAll')}
                used={weeklyPct}
                resetAt={weeklyReset}
                now={now}
                showRemaining
              />
            )}

            {/* 모델별 주간 한도 — Claude 앱 /usage 의 모델 행과 같은 자리 */}
            {scopedWeekly.map((l) => (
              <LimitGauge
                key={`${l.kind}-${l.scopeLabel}`}
                label={t('panel.usage.weeklyScoped', { model: l.scopeLabel })}
                used={l.percent}
                resetAt={l.resetsAt}
                now={now}
                subdued
                showRemaining
              />
            ))}

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px]">
              <span className="text-gray-600">
                {updatedAt
                  ? t('panel.usage.lastUpdated', { time: formatLocaleTime(updatedAt, 'time') })
                  : t('panel.usage.neverUpdated')}
              </span>
              {refreshFailed && <span className="text-red-400">{t('panel.usage.refreshFailed')}</span>}
            </div>
          </div>

          {/* statusLine 폴백 — 직접 조회가 막혔을 때만 */}
          {showCollector && (
            <CollectorSection
              status={collector}
              failed={collectorFailed}
              busy={collectorBusy}
              onToggle={handleToggle}
            />
          )}

          {/* Vibisual 자신이 굴린 몫 */}
          <div className="flex flex-col gap-1.5 border-t border-gray-700 px-4 py-3">
            <span className="text-xs font-semibold text-gray-200">{t('panel.usage.localTitle')}</span>
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-gray-500">{t('panel.usage.localAgents')}</span>
              <span className="font-mono text-gray-300">{local.count}</span>
            </div>
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-gray-500">{t('panel.usage.localInput')}</span>
              <span className="font-mono text-gray-300">{local.input.toLocaleString()}</span>
            </div>
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-gray-500">{t('panel.usage.localOutput')}</span>
              <span className="font-mono text-emerald-400">{local.output.toLocaleString()}</span>
            </div>
            <div className="mt-0.5 text-[12px] leading-relaxed text-gray-600">
              {t('panel.usage.localHint')}
            </div>
          </div>
          </div>} />}
        </ScrollFade>
        {/* 관리하는 곳은 페이지마다 설명 칸이 말한다(claude.ai·Console·클라우드 / chatgpt.com·Platform 이 서로 다르다) — 바닥 링크는 두지 않는다. */}

        {/* §5.21 / §7.19 — 오늘 비용. 헤더에서 옮겨 온 자리이고, 스크롤 **밖** 바닥에 고정한다
            (아래로 내려야 보이는 입구는 없는 입구와 같다). 누르면 비용·토큰 지도가 이 위에 겹친다. */}
        <CostPill open={costOpen} onOpenChange={setCostOpen} />
      </div>
    </LayerRoot>
  );
});
