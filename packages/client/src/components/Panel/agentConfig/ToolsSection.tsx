import { createPortal } from 'react-dom';
import { AVAILABLE_AGENT_TOOLS, LOCAL_TOOL_NAMES } from '@vibisual/shared';
import { ScrollFade } from '../../ScrollFade.js';
import { CodexToolPermissions } from '../CodexToolPermissions.js';
import { type SelectOption, HoverTip, InfoTip, CHIP_HANDLE_TOUCH, ddWidth, CustomSelect, ToolChip } from './agentConfigParts.js';
import type { TFunction } from 'i18next';
import type { AgentProvider, CodexToolDecision, AgentConfigComparedField } from '@vibisual/shared';
import type { Dispatch, SetStateAction, RefObject, CSSProperties } from 'react';
import type { AgentFieldTips } from './useFieldTips.js';

interface ToolsSectionProps {
  readonly isLocal: boolean;
  readonly t: TFunction<"translation", undefined>;
  readonly retryToolSupport: boolean;
  readonly provider: AgentProvider | undefined;
  readonly setRetryToolSupport: Dispatch<SetStateAction<boolean>>;
  readonly isCodex: boolean;
  readonly isCodexCmd: boolean;
  readonly codexTools: Partial<Record<"agents" | "read" | "shell" | "edit" | "mcp" | "web" | "image" | "computer", CodexToolDecision>>;
  readonly setCodexTools: Dispatch<SetStateAction<Partial<Record<"agents" | "read" | "shell" | "edit" | "mcp" | "web" | "image" | "computer", CodexToolDecision>>>>;
  readonly strictStripSet: Set<string>;
  readonly isProviderAgent: boolean;
  readonly FIELD_TIPS: AgentFieldTips;
  readonly diffDot: (field: AgentConfigComparedField) => React.JSX.Element | null;
  readonly toolTemplate: string;
  readonly applyToolTemplate: (id: string) => void;
  readonly toolTemplateOptions: SelectOption[];
  readonly tools: string[];
  readonly removeTool: (t: string) => void;
  readonly askTools: string[];
  readonly toggleAskTool: (tool: string) => void;
  readonly toolPicker: { btnRef: RefObject<HTMLButtonElement>; panelRef: RefObject<HTMLDivElement>; open: boolean; pos: CSSProperties; toggle: () => void; close: () => void; };
  readonly availableToAdd: string[];
  readonly setTools: Dispatch<SetStateAction<string[]>>;
  readonly TOOL_DESCRIPTIONS: Record<string, string>;
  readonly disallowedTools: string[];
  readonly setDisallowedTools: Dispatch<SetStateAction<string[]>>;
  readonly denyPicker: { btnRef: RefObject<HTMLButtonElement>; panelRef: RefObject<HTMLDivElement>; open: boolean; pos: CSSProperties; toggle: () => void; close: () => void; };
}

/** 허용 도구 · 금지 도구. 로컬 버블은 고를 것이 없어 목록만 보여 준다. */
export function ToolsSection({
  isLocal, t, retryToolSupport, provider, setRetryToolSupport, isCodex, isCodexCmd, codexTools, setCodexTools,
  strictStripSet, isProviderAgent, FIELD_TIPS, diffDot, toolTemplate, applyToolTemplate, toolTemplateOptions, tools,
  removeTool, askTools, toggleAskTool, toolPicker, availableToAdd, setTools, TOOL_DESCRIPTIONS, disallowedTools,
  setDisallowedTools, denyPicker,
}: ToolsSectionProps): React.JSX.Element {
  return (
    <>
            {/* §5.19 (H) — 로컬 버블의 도구. **고를 것이 없다** — 러너는 언제나 같은 목록(`LOCAL_TOOL_DEFS`)을
                싣는다. 그래서 이 자리는 허용 목록이 아니라 "이 모델이 도구를 실제로 쓰는가"를 말한다. */}
            {isLocal && (
              <div className="flex flex-col gap-1.5">
                <label className="flex items-center text-xs font-medium text-gray-400">
                  {t('panel.agentConfig.tools.label')}
                  <InfoTip text={t('panel.agentConfig.local.toolsTip', {
                    defaultValue: '로컬 모델에게는 아래 도구가 통째로 갑니다(고르는 목록이 아닙니다). 실행 직전에는 위 권한 모드와 승인 팝업이 클로드 버블과 똑같이 걸립니다.',
                  })} />
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {LOCAL_TOOL_NAMES.map((tool) => {
                    const desc = t(`panel.agentConfig.tools.${tool}`, { defaultValue: '' });
                    const chip = (
                      <span className="flex items-center rounded-full bg-gray-700/40 px-2.5 py-0.5 text-xs font-medium text-gray-300">
                        {tool}
                      </span>
                    );
                    return desc
                      ? <HoverTip key={tool} text={desc} className="inline-flex">{chip}</HoverTip>
                      : <span key={tool} className="inline-flex">{chip}</span>;
                  })}
                </div>
                {(() => {
                  // 저장하기 전에도 화면은 [다시 확인]을 누른 결과를 보여 준다 — 누르고도 그대로면
                  //   눌리지 않은 줄 알고 또 누른다.
                  const verdict = retryToolSupport ? 'unknown' : (provider?.toolSupport ?? 'unknown');
                  const tone = verdict === 'ok' ? 'text-emerald-400' : verdict === 'none' ? 'text-amber-400' : 'text-gray-500';
                  const line = verdict === 'ok'
                    ? t('panel.agentConfig.local.toolsOk', { defaultValue: '이 모델은 도구를 씁니다 — 파일을 읽고 고칠 수 있습니다.' })
                    : verdict === 'none'
                      ? t('panel.agentConfig.local.toolsNone', { defaultValue: '이 모델은 도구를 못 씁니다 — 대화만 합니다.' })
                      : t('panel.agentConfig.local.toolsUnknown', { defaultValue: '아직 확인 전입니다 — 다음 턴에 도구를 실어 보내 확인합니다.' });
                  return (
                    <div className="flex items-center gap-2 rounded border border-gray-800 bg-gray-900/40 px-2.5 py-1.5">
                      <span className={`min-w-0 flex-1 text-[12px] leading-snug ${tone}`}>{line}</span>
                      {provider?.toolSupport === 'none' && !retryToolSupport && (
                        <button
                          type="button"
                          onClick={() => setRetryToolSupport(true)}
                          className="flex-shrink-0 rounded bg-gray-700 px-2 py-1 text-[12px] text-gray-200 transition-colors hover:bg-gray-600"
                        >
                          {t('panel.agentConfig.local.toolsRecheck', { defaultValue: '다시 확인' })}
                        </button>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Tools — 코덱스의 도구별 허용은 앱이 턴마다 싣는 훅이 집행한다. 터미널의 코덱스에는 그 훅이 없다. */}
            {isCodex && !isCodexCmd && (
              <div className="flex flex-col gap-2 rounded-lg border border-gray-700/60 p-3">
                <label className="text-xs font-medium text-gray-400">{t('panel.agentConfig.tools.label')}</label>
                <CodexToolPermissions value={codexTools} onChange={setCodexTools} />
                {strictStripSet.size > 0 && (
                  <div className="flex flex-col gap-2 rounded border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-xs leading-relaxed text-amber-200/80">
                    <p>{t('panel.agentConfig.codex.edgeDelegationNote')}</p>
                    <ScrollFade maxHeight={96}>
                      <div className="flex flex-wrap gap-1.5">
                        {[...strictStripSet].map((tool) => (
                          <span key={tool} className="rounded-full bg-amber-400/10 px-2 py-0.5">{tool}</span>
                        ))}
                      </div>
                    </ScrollFade>
                  </div>
                )}
              </div>
            )}
            {!isProviderAgent && (
            <div className="flex flex-col gap-1.5">
              {/* §4 (도구 목록 템플릿) — 선택기는 label 밖에 둔다. label 안의 버튼은 라벨 글자를 눌러도
                  눌린다(label 이 첫 버튼을 활성화한다) — "도구" 글자를 눌렀는데 드롭다운이 열리게 된다. */}
              <div className="flex items-center gap-2">
                <label className="flex items-center text-xs font-medium text-gray-400">
                  {t('panel.agentConfig.tools.label')}<InfoTip text={FIELD_TIPS.tools} />{diffDot('tools')}
                  {/* §5.3 #12-1-A — 확인 목록은 Tools 안에 살고 별도 라벨 줄이 없다. 그 축의 표식은
                      이 줄에 함께 붙인다 — 점이 없으면 그 칸만 조용히 "기본값과 같은 것처럼" 보인다. */}
                  {diffDot('askTools')}
                </label>
                <div className="ml-auto flex">
                  <CustomSelect
                    compact
                    value={toolTemplate}
                    onChange={applyToolTemplate}
                    options={toolTemplateOptions}
                    ariaLabel={t('panel.agentConfig.toolTemplate.label')}
                  />
                </div>
              </div>
              {/* 기본값이 도구 45종이라 칩이 아홉 줄까지 늘어나, 이 창에서 아래 칸(권한·스킬)이
                  스크롤 저 밑으로 밀렸다. 네 줄쯤에서 멈추고 그 뒤는 안에서 스크롤한다. */}
              <ScrollFade maxHeight={124}><div className="flex flex-wrap gap-1.5">
                {tools.map((tool) => {
                  const stripped = strictStripSet.has(tool);
                  if (!stripped) {
                    return (
                      <ToolChip
                        key={tool}
                        tool={tool}
                        variant="allowed"
                        onRemove={() => removeTool(tool)}
                        ask={askTools.includes(tool)}
                        onToggleAsk={() => toggleAskTool(tool)}
                      />
                    );
                  }
                  const desc = t(`panel.agentConfig.tools.${tool}`, { defaultValue: '' });
                  const stripHint = t('panel.agentConfig.tools.strippedByEdgeHint', {
                    defaultValue: 'STRICT 엣지로 위임되는 도구 — 이 에이전트는 런타임에 사용 불가 (엣지 해제 시 복구)',
                  });
                  const chip = (
                    <span
                      className="flex cursor-not-allowed items-center gap-1 rounded-full bg-gray-700/30 px-2.5 py-0.5 text-xs font-medium text-gray-500 line-through opacity-70"
                      aria-disabled="true"
                    >
                      {tool}
                      <button
                        type="button"
                        onClick={() => removeTool(tool)}
                        className={`ml-0.5 no-underline text-gray-500 hover:text-red-400 ${CHIP_HANDLE_TOUCH}`}
                        aria-label={t('panel.agentConfig.tools.removeTool', { tool })}
                      >×</button>
                    </span>
                  );
                  const tooltip = desc ? `${stripHint}\n\n${desc}` : stripHint;
                  return (
                    <HoverTip key={tool} text={tooltip} className="inline-flex">
                      {chip}
                    </HoverTip>
                  );
                })}
              </div></ScrollFade>
              {/* §5.3 #12-1-A — 켠 도구가 하나라도 있으면 **관계**를 한 줄로 말한다. 방패 아이콘만
                  보고는 "권한 모드를 이미 bypass 로 뒀는데 왜 물어보나"에 답할 수 없다. */}
              {askTools.length > 0 && (
                <div className="flex items-start gap-1.5 rounded border border-amber-500/25 bg-amber-500/[0.07] px-2 py-1.5 text-[12px] leading-snug text-amber-300/90">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mt-px h-3.5 w-3.5 shrink-0">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                    <path d="M12 8v4" />
                    <path d="M12 16h.01" />
                  </svg>
                  <span>
                    {t('panel.agentConfig.askTools.summary', {
                      defaultValue_one: 'This 1 tool asks for your approval every time — whatever the permission mode is, even Bypass.',
                      defaultValue_other: 'These {{count}} tools ask for your approval every time — whatever the permission mode is, even Bypass.',
                      count: askTools.length,
                    })}
                  </span>
                </div>
              )}
              <div className="relative">
                <button ref={toolPicker.btnRef} type="button" onClick={toolPicker.toggle} disabled={availableToAdd.length === 0} className="rounded border border-dashed border-gray-600 px-2.5 py-1 text-xs text-gray-500 hover:border-blue-500 hover:text-blue-400 disabled:opacity-30 pointer-coarse:min-h-9">{t('panel.agentConfig.tools.addTool')}</button>
                {toolPicker.open && createPortal(
                  <div ref={toolPicker.panelRef} className="fixed z-menu max-h-72 overflow-y-auto rounded border border-gray-700 bg-gray-800 py-1 shadow-xl scrollbar-thin" style={{ ...toolPicker.pos, maxWidth: ddWidth(320) }}>
                    {availableToAdd.map((t) => (
                      <button key={t} type="button" onClick={() => { setTools((p) => [...p, t]); toolPicker.close(); }} className="flex w-full flex-col gap-0.5 px-3 py-1.5 text-left transition-colors hover:bg-blue-500/15">
                        <span className="text-xs font-medium text-gray-200">{t}</span>
                        {TOOL_DESCRIPTIONS[t] && <span className="text-[12px] leading-tight text-gray-500">{TOOL_DESCRIPTIONS[t]}</span>}
                      </button>
                    ))}
                  </div>,
                  document.body,
                )}
              </div>
            </div>
            )}

            {/* §4 — Disallowed Tools: Tools 에 있어도 여기 있으면 `--disallowedTools` 로 차단. CLI 플래그라 로컬에는 안 뜬다. */}
            {!isProviderAgent && (
            <div className="flex flex-col gap-1.5">
              <label className="flex items-center text-xs font-medium text-gray-400">
                {t('panel.agentConfig.disallowedTools.label', { defaultValue: 'Disallowed Tools' })}{diffDot('disallowedTools')}
                <InfoTip text={t('panel.agentConfig.disallowedTools.tip', {
                  defaultValue: 'CLI --disallowedTools 로 강제 차단. Tools(allow) 에 포함되어 있어도 우선됩니다. 모든 도구를 사용자 책임으로 두되, 특정 도구만 한 번에 금지하고 싶을 때 사용.',
                })} />
              </label>
              {/* 금지 목록도 45종까지 갈 수 있다 — 허용 칩과 같은 상한을 준다. */}
              <ScrollFade maxHeight={124}><div className="flex flex-wrap gap-1.5">
                {disallowedTools.map((tool) => {
                  const desc = t(`panel.agentConfig.tools.${tool}`, { defaultValue: '' });
                  const chip = (
                    <span className="flex items-center gap-1 rounded-full bg-red-500/15 px-2.5 py-0.5 text-xs font-medium text-red-400">
                      {tool}
                      <button
                        type="button"
                        onClick={() => setDisallowedTools((p) => p.filter((x) => x !== tool))}
                        className={`ml-0.5 text-red-400/60 hover:text-red-300 ${CHIP_HANDLE_TOUCH}`}
                        aria-label={t('panel.agentConfig.tools.removeTool', { tool })}
                      >×</button>
                    </span>
                  );
                  return desc ? <HoverTip key={tool} text={desc} className="inline-flex">{chip}</HoverTip> : chip;
                })}
              </div></ScrollFade>
              <div className="relative">
                <button
                  ref={denyPicker.btnRef}
                  type="button"
                  onClick={denyPicker.toggle}
                  disabled={AVAILABLE_AGENT_TOOLS.filter((tool) => !disallowedTools.includes(tool)).length === 0}
                  className="rounded border border-dashed border-gray-600 px-2.5 py-1 text-xs text-gray-500 hover:border-red-500 hover:text-red-400 disabled:opacity-30 pointer-coarse:min-h-9"
                >
                  {t('panel.agentConfig.disallowedTools.addTool', { defaultValue: '+ Block tool' })}
                </button>
                {denyPicker.open && createPortal(
                  <div ref={denyPicker.panelRef} className="fixed z-menu max-h-72 overflow-y-auto rounded border border-gray-700 bg-gray-800 py-1 shadow-xl scrollbar-thin" style={{ ...denyPicker.pos, maxWidth: ddWidth(320) }}>
                    {AVAILABLE_AGENT_TOOLS.filter((tool) => !disallowedTools.includes(tool)).map((tool) => (
                      <button
                        key={tool}
                        type="button"
                        onClick={() => { setDisallowedTools((p) => [...p, tool]); denyPicker.close(); }}
                        className="flex w-full flex-col gap-0.5 px-3 py-1.5 text-left transition-colors hover:bg-red-500/15"
                      >
                        <span className="text-xs font-medium text-gray-200">{tool}</span>
                        {TOOL_DESCRIPTIONS[tool] && <span className="text-[12px] leading-tight text-gray-500">{TOOL_DESCRIPTIONS[tool]}</span>}
                      </button>
                    ))}
                  </div>,
                  document.body,
                )}
              </div>
            </div>
            )}
    </>
  );
}
