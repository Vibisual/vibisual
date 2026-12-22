/** 본문의 한 줄과 도구 묶음이 그려지는 모습(§5.5). */
import { useTranslation } from 'react-i18next';
import { type StreamDensity } from '@vibisual/shared';
import { type SpeechRunPos } from './streamDensity.js';
import { CommandErrorNotice } from './CommandErrorNotice.js';
import { TurnStopNotice } from './TurnStopNotice.js';
import { toolPreview } from './toolPreview.js';
import { useGraphStore } from '../../stores/graphStore.js';
import { useImageLightboxOrigin } from './imageLightboxOrigin.js';
import { StreamImageThumb } from './StreamImageThumb.js';
import { useAttachmentThumbs } from './attachmentThumb.js';
import { isTurnInputBubble } from './statusBarInput.js';
import { useStreamToggle, streamToggleProps } from './streamToggle.js';
import { SystemNode, parseSystemSubtype, parseSystemTaskInfo } from './SystemNode.js';
import { StepTraceLine } from './ThinkingIndicator.js';
import { shouldTraceWriting, toolGroupElapsedMs, toolCallElapsedMs } from './turnSteps.js';
import { thinkTraceText, writeTraceText, toolElapsedText, toolCallElapsedText } from './stepTraceText.js';
import { CollapsiblePrompt, AiSpeakerGlyph } from './CollapsiblePrompt.js';
import { TransportRecoveryLine } from './TransportRecoveryLine.js';
import { ProcessGuardLine } from './ProcessGuardLine.js';
import { parseProcessGuardNotice } from '@vibisual/shared';
import { formatLocaleTime } from '../../utils/localeTime.js';
import type { TerminalEntry, TerminalGroup } from './mainAreaEntries.js';

// ─── 터미널 출력 라인 ───

function CommandAttachments({ attachments }: { attachments?: string[] }): React.JSX.Element | null {
  const thumbs = useAttachmentThumbs(attachments);
  const openImageLightbox = useGraphStore((s) => s.openImageLightbox);
  const lightboxOrigin = useImageLightboxOrigin();
  if (thumbs.length === 0) return null;
  return <div className="mb-1.5 flex flex-wrap justify-end gap-2">
    {thumbs.map((image) => <button key={image.basename} type="button"
      onClick={() => openImageLightbox(image.url, lightboxOrigin())}
      className="h-16 w-16 overflow-hidden rounded border border-gray-700 bg-gray-800 hover:opacity-80">
      <img src={image.url} alt={image.basename} className="h-full w-full cursor-zoom-in object-cover" />
    </button>)}
  </div>;
}

const TYPE_STYLES: Record<string, { color: string; prefix: string }> = {
  command:     { color: 'text-blue-300',       prefix: '>' },
  text:        { color: 'text-gray-200',       prefix: ' ' },
  tool_use:    { color: 'text-amber-300/90',   prefix: '\u2192' },
  tool_result: { color: 'text-gray-400',       prefix: '\u2190' },
  result:      { color: 'text-emerald-300/90', prefix: '\u2713' },
  error:       { color: 'text-red-300/90',     prefix: '!' },
  system:      { color: 'text-gray-500',       prefix: '*' },
};

/** §5.5 #17-39 — 메인 탭 단계 자국. 훅을 써서 별도 조각이다(`TerminalLine` 은 분기마다 early return). */
function TerminalStepLine({ entry }: { entry: TerminalEntry }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const ms = (entry.endedAt ?? entry.timestamp) - entry.timestamp;
  return <StepTraceLine text={thinkTraceText(t, i18n.language, ms, entry.stepChars ?? 0)} />;
}

/** 메인 탭 AI 본문 — §5.5 #17-49 어느 밀도에서도 접지 않는다(Sub 탭 `TextBlock` 과 같다). 훅을 써서 별도 컴포넌트. */
function TerminalTextLine({ entry, density, run }: { entry: TerminalEntry; density: StreamDensity; run: SpeechRunPos }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  // §5.5 #17-39 — 작성 자국(Sub 탭 TextBlock 과 같은 문턱·같은 문구 함수). 메인 탭의 본문 항목은
  //   buildEntries 가 연속 델타를 합쳐 만든 것이라 끝 시각이 따로 없다 — 분량만 적는다(시간은 0).
  const writeTrace = density !== 'compact' && shouldTraceWriting(entry.text.length)
    ? writeTraceText(t, i18n.language, (entry.endedAt ?? entry.timestamp) - entry.timestamp, entry.text.length)
    : null;
  return (
    // §5.5 #17-45 — 세로 여백은 본문 칸이 갖는다(Sub 탭 `TextBlock` 과 같은 구조 — 왼쪽 말머리 칸이
    //   항목 높이를 꽉 채워야 런의 실선이 끊기지 않는다). `solo` 는 종전과 높이가 같다.
    <div className="px-3 max-md:px-1.5">
      <div className="flex gap-2">
        <AiSpeakerGlyph run={run} />
        <div className={`min-w-0 flex-1 ${run === 'mid' || run === 'tail' ? 'py-0.5' : 'py-1'}`}>
          <span className="block whitespace-pre-wrap break-words text-[13px] leading-relaxed text-gray-200">
            {entry.sessionLabel && (
              <span className="mr-1.5 rounded bg-cyan-500/15 px-1 py-0.5 text-[12px] font-semibold text-cyan-400/80">
                {entry.sessionLabel}
              </span>
            )}
            {entry.text}
          </span>
        </div>
      </div>
    </div>
  );
}

export function TerminalLine({ entry, density, run, agentId }: { entry: TerminalEntry; density?: StreamDensity; run?: SpeechRunPos; agentId?: string }): React.JSX.Element {
  if (entry.type === 'turnstop' && entry.stopLabelKey) {
    return <TurnStopNotice labelKey={entry.stopLabelKey} sessionLabel={entry.sessionLabel} />;
  }
  if (entry.transportRecovery) {
    return <TransportRecoveryLine recovery={entry.transportRecovery} content={entry.text} sessionLabel={entry.sessionLabel} />;
  }
  if (entry.type === 'error' && entry.error) {
    return <div className="mx-2 my-1">
      {entry.sessionLabel && <div className="mb-1 px-3 text-[12px] text-cyan-400/80">{entry.sessionLabel}</div>}
      <CommandErrorNotice error={entry.error} />
    </div>;
  }
  // §5.5 #17-39 — 단계 자국(끝난 사고 런). Sub 탭과 **같은 조각·같은 문구 함수**를 쓴다.
  if (entry.type === 'step') return <TerminalStepLine entry={entry} />;
  // SDK system 메시지 subtype([task_started] 등)은 날 텍스트 대신 깔끔한 칩으로.
  if (entry.type === 'system') {
    // §5.3 #9-2 — 메모리 보호 알림은 세션 탭과 같은 줄로(문장은 로케일로 만든다).
    const guard = parseProcessGuardNotice(entry.text);
    if (guard) return <ProcessGuardLine notice={guard} content={entry.text} sessionLabel={entry.sessionLabel} />;
    const subtype = parseSystemSubtype(entry.text);
    // §5.5 #17-13 ⑤-3 — 작업 칩이면 payload(이름·결과·소요 시간)를 함께 넘긴다(없으면 종전 모양).
    if (subtype) return <SystemNode subtype={subtype} task={parseSystemTaskInfo(entry.text)} />;
  }
  // 사용자 입력(command)은 길이와 무관하게 StreamRenderer(Sub 탭)와 동일한 "내 메시지" 말풍선으로.
  // (탭에 따라 옛 평문으로 뜨던 불일치 제거 — 두 경로가 같은 CollapsiblePrompt 사용.)
  if (entry.type === 'command') {
    // 대기 중 명령의 컨트롤은 큐 좌표(agentId + commandId)를 알아야 동작한다 — 여기서 합쳐 넘긴다.
    const command = entry.command
      ? (agentId ? { ...entry.command, agentId } : entry.command)
      : undefined;
    return (
      // §4 — 폰(max-md)에선 좌우 여백 압축(Sub 탭 블록들과 같은 방침).
      // §5.5 #17-12 ③-2 (b) — `data-cmd-id` = 상태바가 세는 입력(턴 명령 + 실린 덧말). Sub 탭 `CommandBlock` 과 같은 술어.
      <div className="px-3 py-1 max-md:px-1.5" data-cmd-id={isTurnInputBubble(entry.isFollowUp, entry.command?.liveDelivery) ? entry.id : undefined}>
        <CollapsiblePrompt prompt={entry.text} command={command} submittedAt={entry.submittedAt} />
        <CommandAttachments attachments={entry.attachments} />
      </div>
    );
  }
  // AI 일상 대화(assistant text)는 Sub 탭 TextBlock 과 동일하게 박스 없이 평범한 본문 + 왼쪽 스파클
  // 글리프로만 표식한다(도구/생각=좌측 세로바 박스, 내 입력=우측 sky 말풍선과 자연히 구분).
  if (entry.type === 'text') {
    return <TerminalTextLine entry={entry} density={density ?? 'standard'} run={run ?? 'solo'} />;
  }
  // §5.25 (O) — 엔진이 내건 그림. **Sub 탭과 같은 조각**을 쓴다(두 벌로 두면 한쪽만 고쳐진다).
  //   밀도로 접지 않는다 — 그림은 줄이면 아무 말도 못 한다.
  if (entry.type === 'image') {
    return (
      <div className="px-3 py-1.5 max-md:px-1.5">
        {entry.sessionLabel && (
          <span className="mb-0.5 mr-1.5 inline-block rounded bg-cyan-500/15 px-1 py-0.5 text-[12px] font-semibold text-cyan-400/80">
            {entry.sessionLabel}
          </span>
        )}
        <StreamImageThumb
          agentId={agentId}
          subAgentId={entry.imageSubAgentId}
          eventId={entry.id}
          name={entry.text}
        />
      </div>
    );
  }
  const style = TYPE_STYLES[entry.type] ?? TYPE_STYLES['text']!;

  return (
    <div className="group flex gap-2 px-3 py-1 max-md:px-1.5 hover:bg-gray-800/40">
      <span className="flex-shrink-0 select-none pt-px text-[12px] text-gray-500">{formatLocaleTime(entry.timestamp, 'clockSeconds')}</span>
      <span className={`w-3 flex-shrink-0 select-none text-center font-mono text-[13px] ${style.color}`}>{style.prefix}</span>
      <div className="min-w-0 flex-1">
        {entry.sessionLabel && (
          <span className="mr-1.5 rounded bg-cyan-500/15 px-1 py-0.5 text-[12px] font-semibold text-cyan-400/80">
            {entry.sessionLabel}
          </span>
        )}
        {entry.toolName && (
          <span className="mr-1.5 rounded bg-amber-500/15 px-1 py-0.5 text-[12px] font-semibold text-amber-400/80">
            {entry.toolName}
          </span>
        )}
        {/* §5.5 #17-21 ⑤ — 간결에서는 내용 있는 system·도구 잔줄만 한 줄로 자른다(내용을 지우진 않는다).
            결론(result)과 오류(error)는 어느 밀도에서도 온전히 보여준다 — 그게 핵심이다. */}
        <span className={`break-words text-[13px] leading-relaxed ${style.color} ${
          density === 'compact' && entry.type !== 'result' && entry.type !== 'error' ? 'block truncate' : 'whitespace-pre-wrap'
        }`}>
          {entry.text}
        </span>
      </div>
    </div>
  );
}

// ─── 접을 수 있는 그룹 (VS Code 스타일) ───

/** 활성 상태 스피너 */
function Spinner(): React.JSX.Element {
  return (
    <span className="inline-block h-3 w-3 animate-spin rounded-full border-[1.5px] border-blue-400 border-t-transparent" />
  );
}

/** tool_use 입력의 한 줄 요약 — §5.5 #17-13 로 Sub 탭과 **같은 순수 함수**를 쓴다(원본 JSON 노출 제거). */
function toolInputPreview(entry: TerminalEntry): string {
  return toolPreview(entry.text);
}

/** §5.5 #17-13 — 묶음 헤더에 보여줄 도구 이름 칩 개수(초과분은 `+N`). */
const TOOL_GROUP_NAME_CHIPS = 3;

/** §5.5 #17-16 — 접힌 묶음이 그리는 최근 도구 한 줄(Sub 탭 ToolGroupLatestLine 과 같은 규칙·같은 높이). */
function TerminalRunLatestLine({ entry, active }: { entry: TerminalEntry; active: boolean }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    // 이 줄은 항상 헤더 아래에 붙는다(§5.5 #17-24 ① 로 헤더 없는 `bare` 자리는 사라졌다).
    <div className="flex items-center gap-2 border-t border-gray-800/40 px-2.5 py-1">
      <span className="flex h-3 w-3 flex-shrink-0 items-center justify-center">
        {active ? <Spinner /> : (
          <svg className="h-3 w-3 text-gray-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        )}
      </span>
      <span className={`flex-shrink-0 rounded px-1 py-0.5 text-[12px] font-semibold ${active ? 'bg-blue-500/15 text-blue-300' : 'bg-amber-500/10 text-amber-400/70'}`}>
        {entry.toolName ?? t('ide.mainArea.toolFallback')}
      </span>
      <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-gray-500">{toolInputPreview(entry)}</span>
    </div>
  );
}

export function TerminalGroupLine({ group, density }: { group: TerminalGroup; density?: StreamDensity }): React.JSX.Element {
  const { t } = useTranslation();
  // §5.5 #17-16 ④ — 펼침은 모듈 저장소에 보관(가상 리스트 언마운트에도 유지).
  const [open, toggleOpen] = useStreamToggle(group.id, false);
  const isTool = group.groupType === 'tool';
  // §5.5 #17-16 ① — 도구 묶음은 1개짜리부터 존재하므로 개수와 무관하게 "명령 실행됨 ×N" 머리를 쓴다.
  const isRun = group.runCount !== undefined;
  // 접혀 있을 때 보여줄 가장 최근 도구 호출(진행 중이면 그게 지금 하는 일).
  const latestUse = isRun ? [...group.entries].reverse().find((e) => e.type === 'tool_use') : undefined;
  // §5.5 #17-39 — 이 묶음이 걸린 시간(Sub 탭 ToolGroupBlock 과 같은 함수·같은 규칙).
  //   **진행 중에는 재지 않는다** — 끝을 모르는 채로 적으면 매 틱 숫자가 바뀌며 헤더가 깜빡인다.
  const elapsed = group.isActive ? '' : toolElapsedText(t, toolGroupElapsedMs(group.entries.map((e) => e.timestamp)));
  // §5.5 #17-39 ⑪ — 묶이지 않은 도구 하나(원문 밀도)의 머리줄에도 그 도구가 쓴 시간 — Sub 탭 ToolBlock 과
  //   같은 함수·같은 규칙(1초 미만도 적는다). 끝은 **짝 결과 줄이 도착한 시각**이고, 결과 줄이 없으면 잴 수 없다.
  let callResultAt: number | undefined;
  if (isTool && !isRun && !group.isActive) {
    for (let k = group.entries.length - 1; k >= 0; k--) {
      const e = group.entries[k]!;
      if (e.type === 'tool_result') { callResultAt = e.timestamp; break; }
    }
  }
  const callElapsed = callResultAt === undefined ? '' : toolCallElapsedText(t, toolCallElapsedMs(group.timestamp, callResultAt));

  // §5.5 #17-24 ① — 간결에는 도구 묶음이 **아예 도달하지 않는다**(진행 중이든 완료든 applyMainDensity 가
  //   배열에서 뺐다). 종전의 "진행 중 한 줄" 분기는 그 줄이 생겼다 사라지며 화면을 깜빡이게 해 없앴다.

  // 활성 상태 색상
  const accentColor = group.isActive
    ? 'border-blue-500/70'
    : isTool
      ? 'border-amber-500/40'
      : 'border-gray-600/40';

  const headerBg = group.isActive
    ? 'bg-blue-500/5 hover:bg-blue-500/10'
    : 'bg-gray-800/30 hover:bg-gray-800/60';

  // tool_use의 입력 미리보기
  const preview = isTool ? toolInputPreview(group.entries[0]!) : '';

  return (
    <div className={`mx-1.5 my-0.5 overflow-hidden rounded border-l-2 ${accentColor} transition-colors`}>
      {/* 헤더 — 클릭으로 토글 */}
      <button
        type="button"
        onClick={toggleOpen}
        {...streamToggleProps(open)}
        className={`group/hdr flex w-full items-center gap-2 px-2.5 py-1 text-left transition-colors ${headerBg}`}
        title={open ? t('ide.streamRenderer.clickToCollapse') : t('ide.streamRenderer.clickToExpand')}
      >
        {/* 시간 */}
        <span className="flex-shrink-0 select-none text-[12px] text-gray-500">
          {formatLocaleTime(group.timestamp, 'clockSeconds')}
        </span>

        {/* 셰브론 — hover 시 강조 */}
        <span className="flex h-4 w-4 flex-shrink-0 items-center justify-center rounded transition-colors group-hover/hdr:bg-gray-700/50">
          <svg
            className={`h-2.5 w-2.5 text-gray-500 transition-transform group-hover/hdr:text-gray-300 ${open ? 'rotate-90' : ''}`}
            viewBox="0 0 24 24"
            fill="currentColor"
          >
            <path d="M8 5v14l11-7z" />
          </svg>
        </span>

        {/* 라벨 영역 */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {group.sessionLabel && (
            <span className="rounded bg-cyan-500/15 px-1 py-0.5 text-[12px] font-semibold text-cyan-400/80">
              {group.sessionLabel}
            </span>
          )}
          {/* §5.5 #17-13 — 묶음이면 도구 이름 대신 "명령 실행됨 ×N" + 이름 칩 몇 개. 단일 호출이면 종전대로. */}
          {isRun ? (
            <>
              <span className="flex-shrink-0 text-[12px] text-gray-400">{t('ide.streamRenderer.activity')}</span>
              <span className="flex-shrink-0 tabular-nums text-[12px] text-gray-500">
                {t('ide.streamRenderer.toolRun', { count: group.runCount })}
              </span>
              {/* §5.5 #17-39 — 이 묶음이 걸린 시간. 잴 수 없으면(호출 하나) 아무것도 붙이지 않는다. */}
              {elapsed && <span className="flex-shrink-0 tabular-nums text-[12px] text-gray-600">{elapsed}</span>}
              {(group.toolNames ?? []).slice(0, TOOL_GROUP_NAME_CHIPS).map((name) => (
                <span key={name} className="flex-shrink-0 rounded bg-gray-700/40 px-1 py-0.5 text-[12px] font-medium text-gray-500">
                  {name}
                </span>
              ))}
              {(group.toolNames?.length ?? 0) > TOOL_GROUP_NAME_CHIPS && (
                <span className="flex-shrink-0 text-[12px] text-gray-600">+{(group.toolNames?.length ?? 0) - TOOL_GROUP_NAME_CHIPS}</span>
              )}
            </>
          ) : (
            <>
              {isTool && group.toolName && (
                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[12px] font-bold text-amber-400/90">
                  {group.toolName}
                </span>
              )}
              {/* §5.5 #17-39 ⑪ — 이 도구가 쓴 시간(이름 바로 뒤 — 묶음의 `×N` 뒤 경과와 같은 모양). */}
              {callElapsed && <span className="flex-shrink-0 tabular-nums text-[12px] text-gray-600">{callElapsed}</span>}
              {/* 미리보기 텍스트 (접힌 상태) */}
              {!open && preview && (
                <span className="truncate font-mono text-[12px] text-gray-400">
                  {preview}
                </span>
              )}
            </>
          )}
          {!isTool && (
            <span className="truncate text-[12px] text-gray-300">
              {group.header}
            </span>
          )}
        </div>

        {/* 오른쪽: 스피너 or 아이템 카운트 */}
        <div className="flex flex-shrink-0 items-center gap-1.5">
          {group.isActive && !isRun && <Spinner />}
          {!group.isActive && isTool && !isRun && group.entries.length > 1 && (
            <span className="rounded bg-gray-700/50 px-1.5 py-0.5 text-[12px] text-gray-400">
              {t('ide.mainArea.toolResults', { count: group.entries.length - 1 })}
            </span>
          )}
          {/* hover 힌트 */}
          <span className="hidden text-[12px] text-gray-500 group-hover/hdr:inline">
            {open ? t('ide.streamRenderer.collapse') : t('ide.streamRenderer.expand')}
          </span>
        </div>
      </button>

      {/* 접혀 있어도 최근 도구 한 줄은 항상(활성/완료 같은 높이 → 스트리밍 중 리스트가 안 움직인다). */}
      {!open && latestUse && <TerminalRunLatestLine entry={latestUse} active={group.isActive} />}

      {/* 펼친 내용 */}
      {open && (
        <div className="border-t border-gray-800/60 bg-gray-950/50">
          {group.entries.map((e) => (
            <TerminalLine key={e.id} entry={e} />
          ))}
        </div>
      )}

      {/* 활성 상태 하단 프로그레스 바 — 묶음은 최근 도구 줄의 스피너가 대신한다(2px 출렁임 방지). */}
      {group.isActive && !isRun && (
        <div className="h-[2px] w-full overflow-hidden bg-gray-800/30">
          <div className="h-full w-1/3 animate-pulse rounded-full bg-blue-500/60"
            style={{ animation: 'slide 1.5s ease-in-out infinite' }}
          />
        </div>
      )}
    </div>
  );
}
