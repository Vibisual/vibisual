/** 입력칸 위의 상태줄 — 지금 하는 일 · 모델 · 보기 · 따라가기(§5.5). */
import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { QueuedCommand, SubAgentStreamEvent } from '@vibisual/shared';
import { STREAM_DENSITIES } from '@vibisual/shared';
import { isBackgroundShellTask } from '@vibisual/shared';
import { latestPlanProgress } from './streamItems.js';
import { describeCommandError, joinCommandErrorLine } from './commandError.js';
import { turnStopLabelKey } from './turnStopLabel.js';
import { statusRowBackgroundShells } from './statusRowBackground.js';
import { useGraphStore } from '../../stores/graphStore.js';
import { useIDEPaneValue } from './idePane.js';
import { useSplitCellSession } from './splitCellContext.js';
import { useImageLightboxOrigin } from './imageLightboxOrigin.js';
import type { EditorFollowMark } from '../../stores/graphStore.js';
import { type StreamRendererHandle } from './StreamRenderer.js';
import { useAttachmentThumbs } from './attachmentThumb.js';
import { providerBadgeOf } from './ideProviderViews.js';
import { FOLLOW_SKIP_SHORT_KEYS, followSessionKey } from './editorFollow.js';
import { statusBarPinsToRunning, VIEWED_TOP_MARGIN } from './streamViewedCommand.js';
import { latestTurnInput, resolveViewedInput } from './statusBarInput.js';
import { SESSION_STATUS_DOT, SESSION_STATUS_LABEL_KEY } from '../../utils/sessionStatus.js';

// ─── Stream 하단 상태바 — 실행 중 스피너 / 완료 후 요약+스크롤점프 ───

interface StreamStatusBarProps {
  commands: QueuedCommand[];
  scrollRef: React.RefObject<HTMLDivElement>;
  /** Sub 탭 가상 리스트 핸들 — 점프 시 미렌더 항목을 scrollToIndex 로 먼저 렌더시키기 위함. */
  streamRef: React.RefObject<StreamRendererHandle>;
  /** 점프 직전 호출: 부모가 바닥 추종을 해제해 워치독이 점프 위치를 되끌지 않게 한다. */
  onJump?: () => void;
  /** §5.5 #17-12 — 이 세션의 스트림 이벤트(마지막 TodoWrite 로 "지금 무엇을" 판정). */
  events: SubAgentStreamEvent[];
  /** 이 세션이 돌고 있나(`isSessionRunning`) — 명령 상태만 보면 봉인 만료 뒤 깨어난 세션이 "완료"로 보인다. */
  sessionRunning: boolean;
  /** §2.4 — 정말 `executing` 인 명령이 있나(원본 큐 + 세션 필터). 표시용 사본 `commands` 로 세면 영영 스피너가 남는다. */
  hasExecutingCommand: boolean;
  /** §5.5 #17-50 — 칸이 버블 지도를 보이고 있으면 받는다: 줄을 누르면 대화로 돌아가 그 줄이 말하는 입력(③-2 (b) — 덧말이면 덧말 id)으로 간다. */
  returnToStream?: (inputId: string) => void;
  /** §5.5 #17-50 (C) — 이 줄이 가리키는 명령의 세션. 메인 탭의 지도는 이 세션 하나를 그린다([버블]이 이 줄 안에 있다). */
  onTargetSession?: (sessionId: string | null) => void;
}

const STATUS_SUMMARY_MAX = 80;

/**
 * §5.5 #17-12 · #17-50 — 보기 묶음 [버블 | 간결 | 표준 | 원문](넷 중 하나). [버블] = 이 세션만의 버블 지도(`SessionBubbleView`, 캔버스 부품),
 * 켜진 [버블]을 다시 누르면 지금 밀도로. 버블 켜짐은 칸마다 휘발, 밀도는 전역. 바깥 줄이 `role="button"` 이라 `stopPropagation`.
 */
function StreamViewToggle(): React.JSX.Element {
  const { t } = useTranslation();
  const agentId = useIDEPaneValue((o) => o.agentId);
  const paneSessionId = useIDEPaneValue((o) => o.activeSessionId);
  // §5.5 #17-34 — 창을 나눴으면 **이 칸의** 세션, 안 나눴으면 종전대로 창의 활성 세션.
  const activeSessionId = useSplitCellSession(paneSessionId);
  const viewKey = followSessionKey(agentId ?? '', activeSessionId);
  const bubbleOn = useGraphStore((s) => s.ideBubbleView[viewKey] === true);
  const setBubbleView = useGraphStore((s) => s.setIdeBubbleView);
  const density = useGraphStore((s) => s.ideStreamDensity);
  const setDensity = useGraphStore((s) => s.setIdeStreamDensity);
  const segmentClass = (active: boolean): string => `rounded px-1.5 py-0.5 text-[12px] font-medium transition-colors pointer-coarse:py-1 ${
    active ? 'bg-gray-700 text-gray-100' : 'text-gray-500 hover:bg-gray-800 hover:text-gray-300'
  }`;
  return (
    <div className="flex flex-shrink-0 items-center gap-0.5 rounded border border-gray-700/60 p-0.5" title={t('ide.density.label')}>
      <button
        type="button"
        aria-pressed={bubbleOn}
        onClick={(e) => { e.stopPropagation(); setBubbleView(viewKey, !bubbleOn); }}
        title={bubbleOn ? t('ide.bubbles.tipOn') : t('ide.bubbles.tipOff')}
        className={segmentClass(bubbleOn)}
      >
        {t('ide.bubbles.toggle')}
      </button>
      {STREAM_DENSITIES.map((d) => (
        <button
          key={d}
          type="button"
          aria-pressed={!bubbleOn && density === d}
          onClick={(e) => {
            e.stopPropagation();
            setDensity(d);
            if (bubbleOn) setBubbleView(viewKey, false);
          }}
          className={segmentClass(!bubbleOn && density === d)}
        >
          {t(`ide.density.${d}`)}
        </button>
      ))}
    </div>
  );
}

/** §5.19 (G) — 로컬 LLM 버블이 문 모델(하단 상태바, 밀도·추종 옆). 로컬이 아니면 안 그린다. 바깥 줄 클릭은 `stopPropagation`. */
/** §5.19 (D) — 대화 창이 얼마나 찼나(넘치기 전에 보인다 — 엔진이 왕복마다 프롬프트 토큰 수를 준다). 값이 없으면 안 그린다(빈 막대 = "0%" 거짓말). */
function StreamLocalContextGauge({ used, limit }: { used: number; limit: number }): React.JSX.Element | null {
  const { t } = useTranslation();
  if (!(limit > 0) || used <= 0) return null;
  const ratio = Math.min(1, used / limit);
  const percent = Math.round(ratio * 100);
  // 색은 셋뿐이다 — 여유 / 슬슬 / 곧 넘침. 눈금을 더 쪼개도 사람이 하는 일은 같다.
  const tone = ratio >= 0.9 ? 'bg-rose-400' : ratio >= 0.75 ? 'bg-amber-400' : 'bg-slate-400';
  const label = `${String(Math.round(used / 100) / 10)}K / ${String(Math.round(limit / 1024))}K`;
  return (
    <span
      className="flex flex-shrink-0 items-center gap-1"
      title={t('ide.overlay.localContextUsed', {
        defaultValue: '대화 창 {{used}} / {{limit}} 토큰 ({{percent}}%) — 넘치면 오래된 말부터 덜어 냅니다',
        used,
        limit,
        percent,
      })}
    >
      <span className="h-1 w-8 overflow-hidden rounded-full bg-gray-700">
        <span className={`block h-full ${tone}`} style={{ width: `${String(percent)}%` }} />
      </span>
      <span className="text-[12px] font-normal text-slate-400">{label}</span>
    </span>
  );
}

/**
 * §5.19 (G) · §5.25 (B) — 프로바이더 버블 정체 뱃지. `!!provider` 로 묶지 마라 — 코덱스가 `All Model` 로 뜨고 로컬 설치 창이 열린다
 * (`openIDEOverlay` `kind` 분기와 한 쌍). 코덱스 뱃지는 일부러 못 누른다(모델은 버블 설정 창에서).
 */
function StreamProviderModelButton(): React.JSX.Element | null {
  const { t } = useTranslation();
  const agentId = useIDEPaneValue((o) => o.agentId);
  const provider = useGraphStore((s) => (agentId ? s.agentConfigs[agentId]?.provider : undefined));
  const openLocalModelWindow = useGraphStore((s) => s.openLocalModelWindow);
  const badge = providerBadgeOf(provider);
  if (!agentId || !provider || !badge) return null;
  const engineLabel = badge.engine === 'codex'
    ? t('ide.overlay.codexLabel', { defaultValue: 'Codex' })
    : t('ide.overlay.localLabel', { defaultValue: 'All Model' });
  const body = (
    <>
      <span className="flex-shrink-0">{engineLabel}</span>
      {badge.model && (
        <span className="max-w-[180px] truncate font-normal text-slate-400">{badge.model}</span>
      )}
      {/* 코덱스는 문맥 **상한**을 신고하지 않는다 — 그래서 물결이 차지 않고, 여기서도 게이지가 없다. */}
      {provider.contextUsed !== undefined && provider.contextLimit !== undefined && (
        <StreamLocalContextGauge used={provider.contextUsed} limit={provider.contextLimit} />
      )}
    </>
  );
  const shell = 'flex min-w-0 items-center gap-1.5 rounded bg-slate-500/15 px-1.5 py-0.5 text-[12px] font-semibold text-slate-300';
  if (!badge.switchable) return <span className={shell}>{body}</span>;
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); openLocalModelWindow(agentId); }}
      className={`${shell} transition-colors hover:bg-slate-500/25`}
      title={t('ide.overlay.localSwitchModel', { defaultValue: '이 버블이 쓸 모델 바꾸기' })}
    >
      {body}
    </button>
  );
}

/** §5.5 #17-27 ⑪ (h) — 따라간 알림이 화면에 머무는 시간(ms). `index.css` 의 `follow-flyout` 길이와 맞춘다. */
const FOLLOW_FLYOUT_MS = 2200;

/**
 * §5.5 #17-27 ⑪ — [추종](밀도와 별개): 이 세션이 고치는 파일을 편집창이 따라 연다. (h) 옆에 칩·배지를 상주시키지 않는다 —
 * 따라간 순간만 버튼 위에 한 줄(`absolute`). 켜짐은 파란 채움 + 맥동 점.
 */
function StreamFollowToggle(): React.JSX.Element {
  const { t } = useTranslation();
  const agentId = useIDEPaneValue((o) => o.agentId);
  const paneSessionId = useIDEPaneValue((o) => o.activeSessionId);
  // §5.5 #17-34 — 창을 나눴으면 **이 칸의** 세션, 안 나눴으면 종전대로 창의 활성 세션.
  const activeSessionId = useSplitCellSession(paneSessionId);
  const sessionKey = followSessionKey(agentId ?? '', activeSessionId);
  const follow = useGraphStore((s) => s.ideEditorFollow[sessionKey] === true);
  const setFollow = useGraphStore((s) => s.setIdeEditorFollow);
  const followNow = useGraphStore((s) => s.followPendingEditNow);
  const lastMark = useGraphStore((s) => s.ideEditorFollowLast);
  // 자국은 **그 세션의 것**만 본다 — 옆 세션이 따라간 파일이 여기 뜨면 세션 격리가 무너져 보인다.
  const mark = follow && lastMark && lastMark.sessionKey === sessionKey ? lastMark : null;

  /** 지금 떠 있는 알림 — 자국이 **새로** 찍힐 때만 서고 스스로 걷힌다(`at` 이 곧 그 알림의 신원). */
  const [flyout, setFlyout] = useState<EditorFollowMark | null>(null);
  /** 이미 띄운 자국의 시각. `null` = 아직 아무것도 안 띄웠다. */
  const flyoutSeenRef = useRef<number | null>(null);
  /** 이 컴포넌트가 처음 그려지는 중인가 — 처음 본 자국은 **옛 것**이라 띄우면 거짓말이 된다. */
  const flyoutMountedRef = useRef(false);
  useEffect(() => {
    const at = mark?.at ?? null;
    // 화면을 다시 그릴 때(뷰 전환·재마운트) 남아 있던 자국이 "방금 따라갔다" 로 둔갑하지 않게 한 번 건너뛴다.
    if (!flyoutMountedRef.current) {
      flyoutMountedRef.current = true;
      flyoutSeenRef.current = at;
      return;
    }
    if (at === null) { flyoutSeenRef.current = null; setFlyout(null); return; }
    if (at === flyoutSeenRef.current) return;
    flyoutSeenRef.current = at;
    setFlyout(mark);
    const timer = window.setTimeout(() => setFlyout(null), FOLLOW_FLYOUT_MS);
    return () => window.clearTimeout(timer);
    // 자국의 시각이 바뀔 때가 곧 "새로 따라갔다" 이다 — 같은 편집으로 두 번 띄우지 않는다.
  }, [mark?.at]); // eslint-disable-line react-hooks/exhaustive-deps

  const flySkip = flyout?.skip ?? null;

  return (
    <span className="relative flex flex-shrink-0 items-center">
      {flyout && (
        // 줄을 밀지 않게 절대 배치 · 읽기 전용(사라지는 것을 누르게 하면 헛클릭이 된다).
        <span
          key={flyout.at}
          role="status"
          className={`animate-follow-flyout pointer-events-none absolute bottom-[calc(100%+6px)] right-0 z-20 flex max-w-[min(18rem,calc(100vw-16px))] items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-1 text-[12px] shadow-lg shadow-black/40 ${
            flySkip
              ? 'border-amber-400/60 bg-amber-950/95 text-amber-200'
              : 'border-blue-400/60 bg-blue-950/95 text-blue-100'
          }`}
        >
          {flySkip ? (
            <svg
              className="h-3 w-3 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden
            >
              <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          ) : (
            <svg
              className="h-3 w-3 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden
            >
              <path d="M12 20V6" />
              <path d="m6 12 6-6 6 6" />
            </svg>
          )}
          <span className="min-w-0 truncate font-semibold">{flyout.name}</span>
          {flySkip ? (
            <span className="flex-shrink-0 text-amber-300/80">{t(FOLLOW_SKIP_SHORT_KEYS[flySkip])}</span>
          ) : flyout.startLine !== null && (
            <span className="flex-shrink-0 tabular-nums text-blue-300/80">
              {flyout.endLine !== null && flyout.endLine !== flyout.startLine
                ? t('ide.follow.lineRange', { from: flyout.startLine, to: flyout.endLine })
                : t('ide.follow.lineShort', { line: flyout.startLine })}
            </span>
          )}
        </span>
      )}
      <button
        type="button"
        aria-pressed={follow}
        onClick={(e) => {
          e.stopPropagation();
          // 켤 때는 켜는 것으로 끝내지 않는다 — 기억해 둔 마지막 편집이 있으면 **거기까지** 데려간다.
          if (follow) setFollow(sessionKey, false);
          else followNow(sessionKey);
        }}
        title={follow ? t('ide.follow.tipOn') : t('ide.follow.tipOff')}
        className={`flex flex-shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-[12px] font-semibold transition-colors ${
          follow
            ? 'border-blue-400/80 bg-blue-500/25 text-blue-100'
            : 'border-gray-600/70 text-gray-400 hover:bg-gray-800 hover:text-gray-100'
        }`}
      >
        {follow ? (
          <span className="relative flex h-2 w-2 flex-shrink-0" aria-hidden>
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-blue-400/70" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-blue-400" />
          </span>
        ) : (
          <svg
            className="h-3.5 w-3.5 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden
          >
            <circle cx="12" cy="12" r="7" />
            <circle cx="12" cy="12" r="2.5" />
            <line x1="12" y1="1.5" x2="12" y2="4" />
            <line x1="12" y1="20" x2="12" y2="22.5" />
            <line x1="1.5" y1="12" x2="4" y2="12" />
            <line x1="20" y1="12" x2="22.5" y2="12" />
          </svg>
        )}
        {follow ? t('ide.follow.labelOn') : t('ide.follow.label')}
      </button>
    </span>
  );
}

/** 하단 상태바 한 줄 — `flex-wrap` 으로 접힌다(한 줄 고정이면 좁은 창에서 손잡이가 밀려나 `justify-end` 줄이 사이드바를 덮는다). */
const STATUS_ROW_CLASS = 'flex w-full flex-shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-gray-800 bg-gray-900/70 px-4';

/** 요약 글줄 — `min-w-*` 가 있어야 손잡이보다 먼저 사라지지 않는다(`flex-1` 만이면 기준 폭 0 이라 0px 로 접힌다). */
const STATUS_SUMMARY_CLASS = 'min-w-[6rem] flex-1 truncate text-[12px]';

/** 밀도·추종·(로컬)모델 한 묶음 — 모자라면 묶음째 다음 줄로, 묶음도 `flex-wrap`(분할 칸 하한 280px 에서도 안 넘친다). */
function StreamControls({ jumpHint = false }: { jumpHint?: boolean }): React.JSX.Element {
  return (
    <div className="ml-auto flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
      <StreamProviderModelButton />
      {/* §5.5 #17-12 · #17-50 — [버블 | 간결 | 표준 | 원문] 한 묶음([버블]을 따로 두지 않는다). */}
      <StreamViewToggle />
      <StreamFollowToggle />
      {jumpHint && (
        <span className="flex-shrink-0 text-[12px] text-gray-600 group-hover:text-gray-300">{'↑'}</span>
      )}
    </div>
  );
}

export function StreamStatusBar({ commands, scrollRef, streamRef, onJump, events, sessionRunning, hasExecutingCommand: hasRealExecuting, returnToStream, onTargetSession }: StreamStatusBarProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const openImageLightbox = useGraphStore((s) => s.openImageLightbox);
  const lightboxOrigin = useImageLightboxOrigin();
  // 우선순위(기본): 실행 중 > 최신 완료/에러. queued 단독은 하단 표시 대상 아님.
  const defaultTarget = useMemo(() => {
    const executing = commands.find((c) => c.status === 'executing');
    if (executing) return executing;
    let latest: QueuedCommand | null = null;
    for (const c of commands) {
      if ((c.status === 'completed' || c.status === 'error') && (!latest || c.timestamp > latest.timestamp)) {
        latest = c;
      }
    }
    return latest;
  }, [commands]);

  // 스크롤 추종 — 사용자가 위로 스크롤해 과거 대화를 보면, 상태바가 "지금 뷰포트 상단에 걸친
  //   커맨드 블록"을 가리키게 한다. 그래서 버튼을 누르면 그때그때 보고 있는 프롬프트로 이동.
  //   바닥 근처(=마지막 대화 추적)면 viewedId=null → 위 defaultTarget(실행중 스피너/최신) 유지.
  const [viewedId, setViewedId] = useState<string | null>(null);
  // §5.5 #17-50 (C) — 지도를 보는 동안은 대화가 화면에 없다. 재지 않고 보던 턴을 붙든다(재면 바닥으로 읽혀 지도가 최신 세션으로 튄다).
  const onMap = returnToStream !== undefined;

  useEffect(() => {
    if (onMap) return;
    const container = scrollRef.current;
    if (!container) return;
    const measure = (): void => {
      const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 40;
      if (atBottom) { setViewedId((p) => (p === null ? p : null)); return; }
      // Sub 탭 — DOM 의 명령 블록만 훑지 마라(virtuoso 는 밖을 안 그려 긴 턴에선 줄이 안 바뀐다). 렌더러가 맨 위 항목의 소속 입력을 인덱스로 준다.
      const owned = streamRef.current?.viewedInputId() ?? null;
      if (owned !== null) { setViewedId((p) => (p === owned ? p : owned)); return; }
      // 메인(Agent) 탭 — 스트림 렌더러가 없고 타임라인에 명령 블록도 없다. 종전 DOM 판정을 그대로 둔다.
      const containerTop = container.getBoundingClientRect().top;
      const blocks = Array.from(container.querySelectorAll<HTMLElement>('[data-cmd-id]'));
      let current: string | null = null;
      for (const el of blocks) {
        // 뷰포트 상단(여백 보정)을 지난 마지막 블록 = 사용자가 보고 있는 입력(턴 명령 또는 실린 덧말).
        if (el.getBoundingClientRect().top - containerTop <= VIEWED_TOP_MARGIN) current = el.dataset.cmdId ?? null;
      }
      // 맨 위로 스크롤해 어떤 블록도 상단을 지나지 못했으면 첫 블록을 대상으로.
      if (current === null && blocks[0]) current = blocks[0].dataset.cmdId ?? null;
      setViewedId((p) => (p === current ? p : current));
    };
    // 스크롤 한 번에 측정 한 번(프레임 단위 합침) — 휠을 굴리는 동안 레이아웃을 되풀이해 재지 않게.
    let raf = 0;
    const recompute = (): void => {
      if (raf !== 0) return;
      raf = window.requestAnimationFrame(() => { raf = 0; measure(); });
    };
    measure();
    container.addEventListener('scroll', recompute, { passive: true });
    return () => {
      if (raf !== 0) window.cancelAnimationFrame(raf);
      container.removeEventListener('scroll', recompute);
    };
  }, [scrollRef, streamRef, commands, onMap]);

  // §5.5 #17-12 ③-2 (a) — 실행 중을 말하는 동안 스크롤 위치를 묻지 않는다(앞 턴을 보면 돌던 일이 사라진 듯 보인다). 측정은 계속해 끝나면 보는 턴으로.
  const pinnedToRunning = statusBarPinsToRunning({
    defaultStatus: defaultTarget?.status ?? null,
    sessionRunning,
    hasRealExecuting,
  });

  // viewedId(=data-cmd-id, `cmd-${id}`)가 가리키는 입력 말풍선을 우선, 없으면 기본 대상.
  // §5.5 #17-12 ③-2 (b) — 대상은 턴(상태·사유·세션), 줄이 말하는 글·첨부·이동은 입력이다. 덧말은 바탕 턴의 `followUps` 에만 있어
  //   `target.text` 를 읽으면 빠진다. 기본 대상이면 그 턴의 마지막 입력.
  const viewed = useMemo(
    () => (viewedId !== null && !pinnedToRunning ? resolveViewedInput(commands, viewedId) : null),
    [viewedId, commands, pinnedToRunning],
  );
  const target = viewed?.command ?? defaultTarget;
  const input = useMemo(
    () => viewed?.input ?? (defaultTarget ? latestTurnInput(defaultTarget) : null),
    [viewed, defaultTarget],
  );
  const targetSessionId = target?.subAgentId ?? null;
  useEffect(() => { onTargetSession?.(targetSessionId); }, [onTargetSession, targetSessionId]);

  // 첨부 썸네일(basename 조회, blob preview 우선 + 서버 파일 라우트 폴백) — 줄이 말하는 입력의 것. 훅은 조건부 return 위에서 부른다(입력 없으면 빈 배열).
  const attachmentThumbs = useAttachmentThumbs(input?.attachments);

  // §5.5 #17-12 — 마지막 TodoWrite 기준 "지금 무엇을 하는 중" + 완료/전체. 이벤트가 바뀔 때만 재계산.
  const planProgress = useMemo(() => latestPlanProgress(events), [events]);
  // §5.3 #12-1 — 이 세션이 백단에 띄운 작업 수(훅 대차대조 + 스트림 칩 합산, 서버가 합쳐 보낸다).
  const agentId = useIDEPaneValue((o) => o.agentId);
  const paneSessionId = useIDEPaneValue((o) => o.activeSessionId);
  // §5.5 #17-34 — 창을 나눴으면 **이 칸의** 세션, 안 나눴으면 종전대로 창의 활성 세션.
  const activeSessionId = useSplitCellSession(paneSessionId);
  // §5.5 #17-9 ⑰ — 기다릴 것(모델 자식)만 센다 — 셸까지 세면 `tail -f` 하나로 "기다리는 중"이 영영 선다.
  const bgTaskCount = useGraphStore((s) => {
    const tasks = agentId ? s.runningSubagentTasks[agentId] : undefined;
    if (!tasks) return 0;
    const mine = activeSessionId === null
      ? tasks
      : tasks.filter((x) => x.subAgentId === activeSessionId);
    return mine.filter((x) => !isBackgroundShellTask(x)).length;
  });
  // §5.5 #17-9 ⑲ — 셸은 따로 센다: 실행 축이 아니라 끝난 턴의 셋째 상태(「백그라운드 실행 중」)의 근거다.
  const bgShellCount = useGraphStore((s) => {
    const tasks = agentId ? s.runningSubagentTasks[agentId] : undefined;
    if (!tasks) return 0;
    let n = 0;
    for (const x of tasks) {
      if ((activeSessionId === null || x.subAgentId === activeSessionId) && isBackgroundShellTask(x)) n += 1;
    }
    return n;
  });

  const handleJump = useCallback(() => {
    if (!target) return;
    // §5.5 #17-12 ③-2 (b) — 줄이 말하는 입력의 말풍선으로(덧말이면 그 덧말). 처음 프롬프트로 가면 줄의 글과 도착한 자리가 어긋난다.
    const inputId = input?.id ?? target.id;
    // §5.5 #17-50 — 버블 지도를 보고 있으면 대화가 화면에 없다. 대화로 돌아가 그 입력으로 간다.
    if (returnToStream) { returnToStream(inputId); return; }
    // 점프 전 부모 추종 해제(워치독이 점프 위치를 바닥으로 되끌지 않게).
    onJump?.();
    // 가상 리스트는 뷰포트 밖 항목을 렌더하지 않는다 — DOM 조회만으로는 바닥에서 누를 때 타깃 프롬프트가
    //   미렌더라 el===null → 안 올라간다. virtuoso scrollToIndex(렌더 보장)+정밀 스크롤을 한 핸들이 담당.
    if (streamRef.current) { streamRef.current.scrollToCommand(inputId); return; }
    // 폴백 — 핸들이 아직 없으면(드문 타이밍) 렌더된 항목 한정 DOM 스크롤.
    if (!scrollRef.current) return;
    const container = scrollRef.current;
    const el = container.querySelector<HTMLElement>(`[data-cmd-id="cmd-${inputId}"]`);
    if (!el) return;
    const containerRect = container.getBoundingClientRect();
    const targetRect = el.getBoundingClientRect();
    container.scrollTo({
      top: container.scrollTop + (targetRect.top - containerRect.top) - 16,
      behavior: 'smooth',
    });
  }, [target, input, scrollRef, streamRef, onJump, returnToStream]);

  // §5.5 #17-12 — 보여줄 명령이 없어도 **밀도 토글만 있는 얇은 줄**은 남긴다 — 어느 화면에서든 밀도를 바꿀 수 있어야 한다.
  if (!target) {
    return (
      <div className={`${STATUS_ROW_CLASS} py-1`}>
        <StreamControls />
      </div>
    );
  }

  // 되살아난 턴(세션은 도는데 이 세션의 executing 명령이 없음 — 봉인 만료 후) = 실행 중 줄. 단 과거 명령을 보는 중(`target !== defaultTarget`)이면 그대로.
  const resumedTurn = sessionRunning
    && target === defaultTarget
    && !hasRealExecuting;
  // §2.4 — `executing` 만으로 스피너를 돌리지 마라: 표시용 사본은 조용한 압축 중 대기 명령을 승격시키고(`constants.ts`), 좀비 명령은 영영 executing 이다.
  // 세션이 실제로 도는가와 둘 다 참일 때만.
  const isExecuting = (target.status === 'executing' && sessionRunning) || resumedTurn;
  const isError = target.status === 'error' && !resumedTurn;
  // §5.5 #17-12 ③-6 — 실패가 아닌데 평범하게 끝나지 않은 턴(중지·상한·거절·한도)은 초록 "끝남" 대신
  //   호박색 이유 낱말. 되살아난 턴은 끝난 턴이 아니므로 읽지 않는다.
  const stopLabelKey = isExecuting ? null : turnStopLabelKey(target.stopReason, target.status);
  // §5.5 #17-12 — 실행 중에는 "내가 친 프롬프트" 대신 **에이전트가 지금 하는 단계**를 보여준다(계획이 있을 때).
  //   계획이 없으면 종전대로 프롬프트 앞부분(덧말이 실렸으면 그 덧말, ③-2 (b)) — 어떤 경우에도 빈 줄이 되지 않게.
  const plan = isExecuting ? planProgress : null;
  // §5.5 #17-12 ③ — 오류면 프롬프트 대신 실패 사유를 말한다. 사유 없는 옛 명령은 결과 → 프롬프트 폴백.
  const errorDesc = isError && target.error ? describeCommandError(target.error) : null;
  const errorGuidance = errorDesc?.guidance;
  const errorLine = errorDesc
    ? joinCommandErrorLine(t(errorDesc.labelKey, errorDesc.labelParams), errorGuidance ? null : errorDesc.detail)
    : (isError && target.result ? target.result.replace(/\s*\n+\s*/g, ' ') : null);
  const errorTitle = errorDesc && errorGuidance
    ? [errorLine, t(errorGuidance.explanationKey), t(errorGuidance.actionKey), errorDesc.detail].filter(Boolean).join('\n')
    : errorLine;
  // §5.3 #12-1 — 자기 턴은 끝났는데 **백단 자식이 아직 도는** 상태. 이 줄이 그때 내가 친 프롬프트를
  //   되뇌면 "왜 멈춰 있지?"로 읽힌다 — 무엇을 기다리는지(몇 개가 도는지)를 말해야 한다.
  const waitingOnBackground = isExecuting && bgTaskCount > 0 && !hasRealExecuting;
  const rawSummary = waitingOnBackground
    ? t('ide.activityBar.runningSubagents', { count: bgTaskCount })
    : plan ? plan.current : (errorLine ?? input?.text ?? target.text);
  const preview = rawSummary.length > STATUS_SUMMARY_MAX
    ? `${rawSummary.slice(0, STATUS_SUMMARY_MAX)}…`
    : rawSummary;

  if (isExecuting) {
    // 첨부 썸네일 버튼이 안에 있어 <button> 중첩이 불가 → div[role=button] 으로 점프 처리.
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={handleJump}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleJump(); } }}
        title={t('ide.mainArea.scrollPrompt')}
        className={`group cursor-pointer text-left transition-colors hover:bg-gray-800/70 ${STATUS_ROW_CLASS} py-1.5`}
      >
        <span className="inline-block h-3 w-3 flex-shrink-0 animate-spin rounded-full border-[1.5px] border-blue-400 border-t-transparent" />
        <span className="flex-shrink-0 text-[12px] text-blue-300">{t('ide.mainArea.executing')}</span>
        {attachmentThumbs.length > 0 && (
          <div className="flex flex-shrink-0 items-center gap-1">
            {attachmentThumbs.map((a) => (
              <button
                key={a.basename}
                type="button"
                onClick={(e) => { e.stopPropagation(); openImageLightbox(a.url, lightboxOrigin()); }}
                className="h-5 w-5 flex-shrink-0 overflow-hidden rounded border border-gray-700"
              >
                <img src={a.url} alt={a.basename} className="h-full w-full cursor-zoom-in object-cover" />
              </button>
            ))}
          </div>
        )}
        <span className={`${STATUS_SUMMARY_CLASS} ${plan ? 'text-gray-200' : 'font-mono text-gray-400 group-hover:text-gray-200'}`}>{preview}</span>
        {/* 계획이 있으면 완료/전체 — "얼마나 남았나"가 중지 판단의 재료가 된다. */}
        {plan && (
          <span className="flex-shrink-0 tabular-nums text-[12px] text-gray-500">
            {t('ide.plan.progress', { done: plan.done, total: plan.total })}
          </span>
        )}
        {/* §5.5 #17-12 ③ — 이 줄에 [중지]를 두지 마라(입력창 [중지]와 두 벌, #17-10). */}
        <StreamControls jumpHint />
      </div>
    );
  }

  // §5.5 #17-9 ⑲ (d) — 끝난 최신 턴인데 셸이 돌면 「✓ 완료」가 아니라 「백그라운드 실행 중」. 새 띠 ❌ — 이 줄의 아이콘·낱말만 바뀐다.
  const backgroundShells = statusRowBackgroundShells({
    executing: isExecuting, error: isError, stopped: stopLabelKey !== null, latest: target === defaultTarget, shellCount: bgShellCount,
  });
  const rowTip = errorTitle ?? (backgroundShells > 0 ? t('ide.mainArea.statusBackgroundTip') : null);

  // 밀도 토글(버튼)이 안에 들어가므로 바깥은 button 중첩이 불가 → div[role=button] 으로 점프 처리(실행 중 줄과 동형).
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handleJump}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleJump(); } }}
      className={`group cursor-pointer text-left transition-colors hover:bg-gray-800/70 ${STATUS_ROW_CLASS} py-1.5`}
      // §5.5 #17-12 ③ — 한 줄이라 80자에서 잘린다. 잘린 사유 전문은 툴팁이 받는다(잘려서 못 읽는 일 방지).
      title={rowTip ? `${rowTip}

${t('ide.mainArea.scrollPrompt')}` : t('ide.mainArea.scrollPrompt')}
    >
      <span className={`flex flex-shrink-0 items-center ${errorGuidance ? 'text-gray-400' : isError ? 'text-red-400' : stopLabelKey ? 'text-amber-400' : backgroundShells > 0 ? 'text-sky-400' : 'text-emerald-400'}`}>
        {isError ? (
          <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></svg>
        ) : stopLabelKey ? (
          <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="M8 12h8" /></svg>
        ) : backgroundShells > 0 ? (
          // 탭 도트와 같은 점·같은 몸짓(번지는 고리) — 이 줄만 다른 그림을 쓰면 같은 상태가 두 모양이 된다.
          <span className="flex h-3 w-3 items-center justify-center" aria-hidden>
            <span className={`h-2 w-2 rounded-full ${SESSION_STATUS_DOT.background}`} />
          </span>
        ) : (
          <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
        )}
      </span>
      {!errorGuidance && <span className={`flex-shrink-0 text-[12px] ${isError ? 'text-red-400' : stopLabelKey ? 'text-amber-400' : backgroundShells > 0 ? 'text-sky-300' : 'text-emerald-400'}`}>
        {isError ? t('ide.mainArea.statusError') : stopLabelKey ? t(stopLabelKey)
          : backgroundShells > 0 ? t(SESSION_STATUS_LABEL_KEY.background) : t('ide.mainArea.statusCompleted')}
      </span>}
      {backgroundShells > 0 && (
        <span className="flex-shrink-0 rounded bg-sky-500/15 px-1 text-[12px] tabular-nums text-sky-200">
          {t('ide.mainArea.statusShellCount', { count: backgroundShells })}
        </span>
      )}
      <span className={`${STATUS_SUMMARY_CLASS} ${
        isError && !errorGuidance ? 'text-red-200/90 group-hover:text-red-100' : 'text-gray-300 group-hover:text-gray-100'
      }`}>
        {preview}
      </span>
      <StreamControls jumpHint />
    </div>
  );
}
