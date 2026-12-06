import { memo, useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import type { QueuedCommand, ActivityEdge, SessionGoalStepStatus } from '@vibisual/shared';
import { agentEngineOf } from '@vibisual/shared';
import { useGraphStore, selectIDEOverlay } from '../../stores/graphStore.js';
import { useIDEPaneValue, useIDEPaneActions } from './idePane.js';
import { useIDEBodyLayout } from './ideBodyLayoutContext.js';
import type { IDEViewType } from '../../stores/graphStore.js';
import { IDEClaudeSkillsView } from './IDEClaudeSkillsView.js';
import { usesCodexPane } from './ideProviderViews.js';
import { IDELoopView } from './IDELoopView.js';
import { IDELocalAssistView } from './IDELocalAssistView.js';
import { IDEVerifyView } from './IDEVerifyView.js';
import { IDEReadingView } from './IDEReadingView.js';
import { IDEExplorerView } from './IDEExplorerView.js';
import { IDEMcpView } from './IDEMcpView.js';
import {
  IDECodexMcpView, IDECodexHooksView, IDECodexPluginsView, IDECodexSkillsView,
} from './IDECodexViews.js';
import { IDEHooksView } from './IDEHooksView.js';
import { IDEPluginsView } from './IDEPluginsView.js';
import { IDEDebugView } from './IDEDebugView.js';
import { IDEContextView } from './IDEContextView.js';
import { IDEBookmarkView } from './IDEBookmarkView.js';
import { IDERunningSubagentsView } from './IDERunningSubagentsView.js';
import { StepMark } from './StageGlyph.js';
import { ScrollFade } from '../ScrollFade.js';
// §5.10 (P) — 절차 감지(되풀이한 일을 스킬로 굳힌다). 목표에서 갈라져 나온 **제 뷰**다.
import { IDEAutoGoalView } from './IDEAutoGoalView.js';
import { GoalActivationRules } from './GoalActivationRules.js';
// §5.3 #10-4 — 오케스트라(지휘 모드). 스위치·세부 설정·방안 표·런 기록이 제 뷰에 산다.
import { IDEOrchestraView } from './IDEOrchestraView.js';
import { IDEConfigTrimView } from './IDEConfigTrimView.js';

interface IDESidebarProps {
  agentId: string;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
}

// §5.5 #17-31 — 종전 이 자리의 `TerminalView`(세션 목록)는 **MCP 인벤토리**(`IDEMcpView`)로
//   대체됐다. 세션 목록은 탭 바(#17-5)와 세션 요약(#17-8)이 이미 두 벌로 보여 주고 있었다.

// §5.5 #17-19 — "이 에이전트가 만진 파일"은 탐색기(`IDEExplorerView`) 안 접이식 구역에 있다.

// §5.5 #17-28 — 훅 이벤트 목록 뷰는 두지 않는다(스트림·카드·목표창이 이미 보인다).

// §5.5 #17-4 — Claude 스킬 칸은 제 파일(`IDEClaudeSkillsView`)에 산다. 코덱스 칸과 같은 부품을 쓴다.

// §5.5 #17-17 ⑬ — 목표 뷰. 읽는 창이다 — 쓰기는 세션(①), 손보기는 무대(⑫) 몫이라 쓰기 입구를 두지 않는다. 퍼센트는 서버 값 그대로.
// 손잡이는 끝내는 셋뿐([달성]·[다시 열기]·[포기] — ⑩).

/** ⑬(d) — 예시 창의 단계 셋. 실제 목록과 같은 세 상태(끝남·지금·아직)를 그대로 보여 준다. */
const GOAL_SAMPLE_STEPS: readonly { key: string; status: SessionGoalStepStatus }[] = [
  { key: 'stepDone', status: 'done' },
  { key: 'stepRunning', status: 'in_progress' },
  { key: 'stepPending', status: 'pending' },
];

/** ⑬(d) — 목표가 없을 때의 예시 창(실제 카드와 같은 뼈대 + `예시` 배지). `aria-hidden` — 없는 목표를 읽어 주지 않게. */
function GoalSample({ note }: { note: string }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 flex-col gap-2 overflow-x-hidden break-words p-2">
      <p className="px-1 text-[12px] leading-relaxed text-gray-500">{note}</p>
      <div
        aria-hidden
        className="flex min-w-0 flex-col gap-2 rounded border border-dashed border-gray-700/70 p-2 opacity-60"
      >
        <span className="self-start rounded bg-gray-700/50 px-1.5 py-0.5 text-[12px] font-semibold uppercase tracking-wider text-gray-400">
          {t('ide.goal.sample.badge')}
        </span>
        <p className="min-w-0 break-words rounded border border-gray-700/70 bg-gray-900/60 px-2 py-1.5 text-[12px] leading-relaxed text-gray-300">
          {t('ide.goal.sample.text')}
        </p>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-700/70">
          <div className="h-full w-1/3 rounded-full bg-emerald-500/70" />
        </div>
        <ul className="flex flex-col gap-0.5">
          {GOAL_SAMPLE_STEPS.map((s) => (
            <li key={s.key} className="flex items-start gap-1.5 px-1">
              <StepMark status={s.status} className="mt-[1px] h-3.5 w-3.5 flex-shrink-0" />
              <span className={`min-w-0 flex-1 break-words text-[12px] leading-snug ${
                s.status === 'done' ? 'text-gray-500 line-through' : s.status === 'in_progress' ? 'text-amber-200' : 'text-gray-300'
              }`}>
                {t(`ide.goal.sample.${s.key}`)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function GoalView({ agentId }: { agentId: string }): React.JSX.Element {
  const { t } = useTranslation();
  const activeSessionId = useIDEPaneValue((o) => o.activeSessionId);
  // §5.5 #17-17 ⑪(k) — 무대는 창 단위 상태(로컬이면 사이드바가 내려갈 때 닫힌다). ㉔ 눌림 표시는 "열림"이 아니라 "지금 보임" — 판이 파일 탭이면 무대는 안 보인다.
  const stageShowing = useIDEPaneValue((o) => o.stageOpen && o.activeEditorPath === null);
  const { setStageOpen } = useIDEPaneActions();
  const goal = useGraphStore((s) => (activeSessionId ? s.sessionGoals[activeSessionId] : undefined));
  // ⑬(b) — 남은 쓰기는 **끝내는 것** 하나뿐이다. 문장은 새로 만들지 않고 있던 것을 그대로 되보낸다.
  const saveSessionGoal = useGraphStore((s) => s.saveSessionGoal);
  const endSessionGoal = useGraphStore((s) => s.endSessionGoal);

  const [historyOpen, setHistoryOpen] = useState(false);
  // 탭이 바뀌면 기록은 접힌 채로 돌아간다 — 다른 세션의 기록이 펼쳐진 채 이어지지 않게.
  useEffect(() => { setHistoryOpen(false); }, [activeSessionId]);

  const steps = goal?.steps ?? [];
  const doneCount = steps.filter((s) => s.status === 'done').length;
  const isActive = goal?.status === 'active';

  return (
    <div className="flex min-h-0 flex-col">
      {/* ⑬(c) — 머리글은 조기 반환 위에 — 무대 입구(⑪(k))는 하나라 세션·목표가 없어도 사라지면 안 된다. `pb-1.5` 는 `.scroll-fade-top`(12px)과 띄우는 자리(루프·검증 뷰 헤더와 같은 규약). */}
      <div className="flex flex-shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 pb-1.5 pt-2">
        <span
          title={t('ide.goal.title')}
          className="min-w-0 flex-1 basis-20 truncate text-[12px] font-semibold uppercase tracking-wider text-gray-500"
        >
          {t('ide.goal.title')}
        </span>
        {/* §5.5 #17-17 ⑪(k) — **무대로 가는 유일한 입구.** 활동바의 「단계 지도」 칸은 회수했다
            (뜻이 겹치는 칸이 둘 나란히 섰고, 열린 곳도 208px 사이드바라 지도가 갇혔다).
            누르면 이 창 우측에 무대가 선다 — 이미지 파일이 열리는 그 자리다. */}
        <button
          type="button"
          onClick={() => setStageOpen()}
          title={t('ide.goal.openStage')}
          aria-label={t('ide.goal.openStage')}
          aria-pressed={stageShowing}
          className={`flex flex-shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[12px] transition-colors ${
            stageShowing
              ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-300'
              : 'border-gray-700 text-gray-400 hover:border-gray-500 hover:text-gray-200'
          }`}
        >
          {/* 이어진 노드 — 지도(그래프)를 뜻하는 글리프(회수한 활동바 칸이 쓰던 그 그림). */}
          <svg
            className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden
          >
            <circle cx="6" cy="6" r="2.5" /><circle cx="18" cy="12" r="2.5" /><circle cx="6" cy="18" r="2.5" />
            <path d="M8.2 7.3 15.8 11M15.8 13 8.2 16.7" />
          </svg>
          {t('ide.goal.openStage')}
        </button>
        {/* 퍼센트는 목표가 있을 때만 — 없는 진행을 `0%` 라고 말하지 않는다(⑩ 이 활동바에서 세운 규칙). */}
        {goal && (
          <span className={`ml-auto flex-shrink-0 text-[13px] font-bold tabular-nums ${isActive ? 'text-emerald-300' : 'text-gray-400'}`}>
            {goal.percent}%
          </span>
        )}
      </div>

      <ScrollFade fill className="min-h-0 flex-1">
        <GoalActivationRules agentId={agentId} subAgentId={activeSessionId} />
        {!goal ? (
          // ⑬(d) — 세션을 아직 고르지 않았을 때와 목표가 아직 없을 때. 안내 문구만 다르고
          //   예시는 같다(둘 다 "여기가 무엇으로 채워지는 칸인가"를 물을 자리다).
          <GoalSample note={t(activeSessionId ? 'ide.goal.waiting' : 'ide.goal.pickSession')} />
        ) : (
          /* break-words 는 상속되므로 여기 한 번이면 목표문·단계·메모 전부가 폭 안에서 접힌다
             (에이전트가 코드/URL 처럼 공백 없는 긴 토큰을 적어 넣어도 패널 밖으로 안 넘어간다). */
          <div className="flex min-w-0 flex-col gap-2 overflow-x-hidden break-words p-2">
            {/* 최종 목표 한 문장 — 읽기 전용(⑬(a)). */}
            <p className="min-w-0 overflow-hidden whitespace-pre-wrap break-words rounded border border-gray-700/70 bg-gray-900/60 px-2 py-1.5 text-[12px] leading-relaxed text-gray-200">
              {goal.text}
            </p>

            {/* 진행 막대 — 체크가 늘면 여기가 찬다. */}
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-700/70">
              <div
                className={`h-full rounded-full transition-all duration-300 ${isActive ? 'bg-emerald-500' : 'bg-gray-500'}`}
                style={{ width: `${goal.percent}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-1.5 px-0.5 text-[12px] text-gray-500">
              <span className="min-w-0 truncate">{steps.length > 0 ? t('ide.goal.stepCount', { done: doneCount, total: steps.length }) : t('ide.goal.noSteps')}</span>
              <span className={`flex-shrink-0 ${isActive ? 'text-emerald-400/80' : 'text-gray-500'}`}>{t(`ide.goal.status.${goal.status}`)}</span>
            </div>
            {/* 이 목표를 누가 썼는지 — 세션이 쓴 것이면 다음 명령에 자동으로 갈아탄다는 뜻이다. */}
            <span className="px-0.5 text-[12px] text-gray-600">
              {goal.authoredBy === 'user' ? t('ide.goal.byUser') : t('ide.goal.bySession')}
            </span>

            {/* 단계 목록 — 읽는 표식이다(⑬(a)). 모양 셋이 서로 달라 색각 이상에서도 갈린다(⑪(n)④). */}
            {steps.length > 0 && (
              <ul className="flex flex-col gap-0.5">
                {steps.map((s, i) => (
                  <li key={s.id} className="flex items-start gap-1.5 rounded px-1 py-1">
                    {/* ⑰(a) — 앞 단계와 같은 행(병렬). 무대와 같은 표식 — 여기서도 읽혀야 "왜 두 개가 같이 도나"가 안 헷갈린다. */}
                    {i > 0 && s.parallel && (
                      <svg
                        viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                        className="mt-[1px] h-3.5 w-3.5 flex-shrink-0 text-violet-300" aria-label={t('ide.stage.parallel.badge')} role="img"
                      >
                        <title>{t('ide.stage.parallel.badge')}</title>
                        <path d="M9 4v16M15 4v16" />
                      </svg>
                    )}
                    <StepMark status={s.status} className="mt-[1px] h-3.5 w-3.5 flex-shrink-0" />
                    <span className={`min-w-0 flex-1 break-words text-[12px] leading-snug ${
                      s.status === 'done' ? 'text-gray-500 line-through' : s.status === 'in_progress' ? 'text-amber-200' : 'text-gray-300'
                    }`}>
                      {s.text}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {/* 마지막 진행 메모 — 지금 어디쯤인지 한 줄. */}
            {goal.note && (
              <p className="break-words px-1 text-[12px] leading-relaxed text-gray-400">{goal.note}</p>
            )}

            {/* 진행 기록 — 기본 접힘(좁은 폭을 먹지 않게). */}
            {goal.history.length > 0 && (
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => setHistoryOpen((v) => !v)}
                  className="flex items-center gap-1 px-1 text-[12px] font-semibold uppercase tracking-wider text-gray-500 transition-colors hover:text-gray-300"
                >
                  <svg className={`h-3 w-3 transition-transform ${historyOpen ? 'rotate-90' : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 18l6-6-6-6" />
                  </svg>
                  {t('ide.goal.historyLabel')}
                </button>
                {historyOpen && (
                  <ul className="flex flex-col gap-0.5">
                    {[...goal.history].reverse().slice(0, 20).map((h, i) => (
                      <li key={`${h.at}-${i}`} className="flex items-start gap-1.5 px-1 text-[12px]">
                        <span className="w-7 flex-shrink-0 text-right font-bold tabular-nums text-emerald-400/80">{h.percent}%</span>
                        <span className="min-w-0 flex-1 break-words text-gray-400">{h.note ?? t(`ide.goal.source.${h.source}`)}</span>
                        <span className="flex-shrink-0 tabular-nums text-gray-600">{formatTime(h.at)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* ⑬(b) 마무리 — 달성/재개/해제. 목표를 **끝내는** 것은 쓰는 것이 아니라 사용자의 몫이다(⑩). */}
            <div className="flex items-center gap-1.5 border-t border-gray-800 pt-2">
              {isActive ? (
                <button
                  type="button"
                  onClick={() => { if (activeSessionId) void saveSessionGoal({ agentId, subAgentId: activeSessionId, text: goal.text, status: 'achieved' }); }}
                  className="rounded border border-emerald-500/40 px-2 py-1 text-[12px] font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/10"
                >
                  {t('ide.goal.achieve')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => { if (activeSessionId) void saveSessionGoal({ agentId, subAgentId: activeSessionId, text: goal.text, status: 'active' }); }}
                  className="rounded border border-gray-600 px-2 py-1 text-[12px] font-semibold text-gray-300 transition-colors hover:bg-gray-800"
                >
                  {t('ide.goal.resume')}
                </button>
              )}
              <button
                type="button"
                onClick={() => { if (activeSessionId) void endSessionGoal(agentId, activeSessionId); }}
                className="ml-auto rounded border border-red-500/40 px-2 py-1 text-[12px] font-semibold text-red-300 transition-colors hover:bg-red-500/10"
              >
                {t('ide.goal.delete')}
              </button>
            </div>
          </div>
        )}

        {/* §5.10 (P) — 자동 목표(절차 감지)는 `IDEAutoGoalView` 칸이 갖는다. 여기에 다시 얹지 마라 — 스위치가 두 자리면 "켰는데 왜 안 도나"를 못 찾는다. */}
      </ScrollFade>
    </div>
  );
}

// ─── 뷰 라우터 ───

const VIEW_MAP: Record<IDEViewType, React.FC<{ agentId: string }>> = {
  // §5.5 #17-31 — 활동바 첫 항목: 이 프로젝트에서 쓸 수 있는 MCP(글로벌·프로젝트·로컬·프리셋).
  mcp: IDEMcpView,
  // §5.5 #17-32 — 이 세션에 적용되는 Claude Code 훅(글로벌·이 프로젝트·로컬·정책) + 발동 표시.
  hooks: IDEHooksView,
  // §5.5 #17-33 — Claude Code 자신의 플러그인(글로벌·이 프로젝트·다른 프로젝트) + 마켓플레이스.
  //   §5.11 의 우리 관측 플러그인과는 다른 물건이다.
  plugins: IDEPluginsView,
  // §5.5 #17-19 — 워크스페이스 탐색기.
  files: IDEExplorerView,
  // §5.5 #17-28 — 컨텍스트 주입원 통제.
  context: IDEContextView,
  skills: IDEClaudeSkillsView,
  goal: GoalView,
  // §5.10 (P) — 절차 감지. 목표 바로 옆이며 화면은 제 파일에 산다(`IDEAutoGoalView`).
  //   목표가 "지금 향하는 그 일"이라면 이 칸은 "늘 하던 그 일"이다 — 칸을 가른 것이 이 항목이다.
  autoGoal: IDEAutoGoalView,
  // §5.3 #10-4 · §5.5 #16-1 (H) — 오케스트라. 절차 감지 바로 뒤. 코덱스도 같은 화면이라 아래 코덱스 표에는 없다
  //   (지휘자 칸이 엔진별 두 벌이라 한 화면이 두 엔진을 다 말한다).
  orchestra: IDEOrchestraView,
  // §5.3 #10-5 — 설정 덜어내기. 오케스트라 바로 뒤. 코덱스도 **같은 화면**이라 아래 코덱스 표에 없다
  //   (덜어낼지의 판단만 엔진별로 갈리고, 그 갈림은 서버 규칙 표가 이미 들고 있다).
  configTrim: IDEConfigTrimView,
  // §5.5 #17-11 ⑨ — 루프.
  loop: IDELoopView,
  // §5.5 #17-35 — 검증(Verify): `/verify` 를 우리 레시피·판정·이력에 물린 자리. 루프 바로 뒤.
  verify: IDEVerifyView,
  // §5.11 정독 게이트 — 검증 바로 옆. 검증이 "만든 것이 도는가"라면 이 칸은 **"기획대로 만들었는가"**다.
  specReading: IDEReadingView,
  // §5.5 #17-20 — 디버그·실행 런처.
  debug: IDEDebugView,
  // §5.5 #17-7 — 북마크.
  bookmarks: IDEBookmarkView,
  // §5.5 #17-9 ③ — 실행 중 서브에이전트.
  subagents: IDERunningSubagentsView,
  // §5.19 (J) — All Model 끝까지 돕기(로컬 버블에만 서는 칸).
  localAssist: IDELocalAssistView,
};

/** §5.25 (M) — 코덱스 버블이면 갈아 끼우는 칸. 활동바가 코덱스에게도 여는 칸이라 내용도 코덱스 것이어야 한다(클로드 목록은 이 대화에 안 실린다). 엔진 무관한 뷰는 위 표를 쓴다(두 벌 ❌). */
export const CODEX_VIEW_MAP: Partial<Record<IDEViewType, React.FC<{ agentId: string }>>> = {
  mcp: IDECodexMcpView,
  hooks: IDECodexHooksView,
  plugins: IDECodexPluginsView,
  skills: IDECodexSkillsView,
  // The inventory endpoint resolves the engine; both engines share the same scope controls.
  context: IDEContextView,
  // Both engines run the app-owned verification tools; Codex code review remains a separate tab.
  verify: IDEVerifyView,
};

export const IDESidebar = memo(function IDESidebar({ agentId }: IDESidebarProps): React.JSX.Element {
  const activeView = useIDEPaneValue((o) => o.activeView);
  const collapsed = useIDEPaneValue((o) => o.sidebarCollapsed);
  // §4 — 서랍으로 띄울지는 뷰포트가 아니라 이 창 폭으로 가른다(`ideResponsive`) — 넓은 화면의 좁은 창에서 대화가 0px 로 찌부러진다.
  const { sidebarDrawer } = useIDEBodyLayout();
  // §5.25 (M) — 코덱스 버블이면 그 다섯 칸은 코덱스 것으로 갈아 끼운다(없으면 종전 표).
  const providerKind = useGraphStore((s) => s.agentConfigs[agentId]?.provider?.kind);
  // §5.25 (M-1) — 스킬 칸만은 공급자가 아니라 실제로 도는 엔진을 따른다(Codex CMD — `usesCodexPane`).
  const engine = useGraphStore((s) => agentEngineOf(s.agentConfigs[agentId]));
  const View = (usesCodexPane(activeView, providerKind, engine) ? CODEX_VIEW_MAP[activeView] : undefined) ?? VIEW_MAP[activeView];

  if (collapsed) return <></>;

  return (
    // §5.5 #17-28 — 주입원 뷰만 한 칸 넓다. 서랍이면 활동바(48px) 옆에 뜬다. 폭 상한은 창 기준 — backdrop 을 눌러 닫을 자리(3rem+2rem)를 남긴다.
    <div className={`flex min-h-0 flex-shrink-0 flex-col border-r border-gray-700 ${
      sidebarDrawer
        ? 'absolute inset-y-0 left-12 z-40 w-64 max-w-[calc(100%-5rem)] bg-gray-900 shadow-2xl shadow-black/60'
        : `${activeView === 'context' || activeView === 'localAssist' ? 'w-72' : 'w-52'} bg-gray-900/50`
    }`}>
      <View agentId={agentId} />
    </div>
  );
});
