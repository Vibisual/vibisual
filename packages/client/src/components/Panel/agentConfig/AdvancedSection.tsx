import { TOKEN_SAVER_LIMITS } from '@vibisual/shared';
import { AGENT_DEFINITION_NAME_MAX, AVAILABLE_SETTING_SOURCES, BASH_TIMEOUT_MS_MAX, BASH_DEFAULT_TIMEOUT_MS_CLI_DEFAULT, BASH_MAX_TIMEOUT_MS_CLI_DEFAULT } from '@vibisual/shared';
import { ScrollFade } from '../../ScrollFade.js';
import type { ClaudeAutoCompactHandle } from '../../IDE/useClaudeAutoCompact.js';
import { AutoCompactOwnFields } from '../../IDE/AutoCompactFields.js';
import { AGENT_ROLLOVER_CHOICES } from '../agentRolloverChoice.js';
import { type SelectOption, InfoTip, CustomSelect } from './agentConfigParts.js';
import type { TFunction } from 'i18next';
import type { AgentConfigComparedField, AgentAutoCompact, AgentDefinition } from '@vibisual/shared';
import type { Dispatch, SetStateAction } from 'react';
import type { AgentRolloverChoice } from '../agentRolloverChoice.js';

interface AdvancedSectionProps {
  readonly isProviderAgent: boolean;
  readonly t: TFunction<"translation", undefined>;
  readonly diffDot: (field: AgentConfigComparedField) => React.JSX.Element | null;
  readonly effectiveFallbackValue: string;
  readonly handleFallbackChange: (v: string) => void;
  readonly FALLBACK_MODEL_OPTIONS: SelectOption[];
  readonly fallbackCustom: boolean;
  readonly fallbackModel: string;
  readonly setFallbackModel: Dispatch<SetStateAction<string>>;
  readonly agentCanCompact: boolean;
  readonly requestAgentCanCompact: (next: boolean) => void;
  readonly isShellOnly: boolean;
  readonly autoCompact: ClaudeAutoCompactHandle;
  readonly autoCompactOwn: AgentAutoCompact | undefined;
  readonly setAutoCompactOwn: Dispatch<SetStateAction<AgentAutoCompact | undefined>>;
  readonly settingSources: string[];
  readonly setSettingSources: Dispatch<SetStateAction<string[]>>;
  readonly excludeDynamicSections: boolean;
  readonly setExcludeDynamicSections: Dispatch<SetStateAction<boolean>>;
  readonly safeMode: boolean;
  readonly setSafeMode: Dispatch<SetStateAction<boolean>>;
  readonly forwardSubagentText: boolean;
  readonly setForwardSubagentText: Dispatch<SetStateAction<boolean>>;
  readonly replayUserMessages: boolean;
  readonly setReplayUserMessages: Dispatch<SetStateAction<boolean>>;
  readonly promptSuggestions: boolean;
  readonly setPromptSuggestions: Dispatch<SetStateAction<boolean>>;
  readonly includeHookEvents: boolean;
  readonly setIncludeHookEvents: Dispatch<SetStateAction<boolean>>;
  readonly betas: string;
  readonly setBetas: Dispatch<SetStateAction<string>>;
  readonly agentDefinitions: AgentDefinition[];
  readonly tools: string[];
  readonly setAgentDefinitions: Dispatch<SetStateAction<AgentDefinition[]>>;
  readonly pluginDirs: string;
  readonly setPluginDirs: Dispatch<SetStateAction<string>>;
  readonly bashDefaultTimeoutSec: number;
  readonly setBashDefaultTimeoutSec: Dispatch<SetStateAction<number>>;
  readonly bashMaxTimeoutSec: number;
  readonly setBashMaxTimeoutSec: Dispatch<SetStateAction<number>>;
  readonly bashMaxOutputChars: number;
  readonly setBashMaxOutputChars: Dispatch<SetStateAction<number>>;
  readonly mcpMaxOutputTokens: number;
  readonly setMcpMaxOutputTokens: Dispatch<SetStateAction<number>>;
  readonly maxOutputTokens: number;
  readonly setMaxOutputTokens: Dispatch<SetStateAction<number>>;
  readonly maxThinkingTokens: number;
  readonly setMaxThinkingTokens: Dispatch<SetStateAction<number>>;
  readonly disableNonEssentialModelCalls: boolean;
  readonly setDisableNonEssentialModelCalls: Dispatch<SetStateAction<boolean>>;
  readonly isCmdAgent: boolean;
  readonly sessionRolloverChoice: AgentRolloverChoice;
  readonly setSessionRolloverChoice: Dispatch<SetStateAction<AgentRolloverChoice>>;
}

/** 설치된 claude 가 받는 추가 옵션. 전부 미설정이 기본이다. */
export function AdvancedSection({
  isProviderAgent, t, diffDot, effectiveFallbackValue, handleFallbackChange, FALLBACK_MODEL_OPTIONS, fallbackCustom,
  fallbackModel, setFallbackModel, agentCanCompact, requestAgentCanCompact, isShellOnly, autoCompact, autoCompactOwn,
  setAutoCompactOwn, settingSources, setSettingSources, excludeDynamicSections, setExcludeDynamicSections, safeMode,
  setSafeMode, forwardSubagentText, setForwardSubagentText, replayUserMessages, setReplayUserMessages, promptSuggestions,
  setPromptSuggestions, includeHookEvents, setIncludeHookEvents, betas, setBetas, agentDefinitions, tools,
  setAgentDefinitions, pluginDirs, setPluginDirs, bashDefaultTimeoutSec, setBashDefaultTimeoutSec, bashMaxTimeoutSec,
  setBashMaxTimeoutSec, bashMaxOutputChars, setBashMaxOutputChars, mcpMaxOutputTokens, setMcpMaxOutputTokens,
  maxOutputTokens, setMaxOutputTokens, maxThinkingTokens, setMaxThinkingTokens, disableNonEssentialModelCalls,
  setDisableNonEssentialModelCalls, isCmdAgent, sessionRolloverChoice, setSessionRolloverChoice,
}: AdvancedSectionProps): React.JSX.Element {
  return (
    <>
            {/* §4 (CLI 사양 추종) — 설치된 claude 가 받는 신규 옵션. 전부 "미설정"이 기본이고,
                미설정이면 해당 플래그를 붙이지 않아 종전과 같은 인자로 스폰된다.
                §5.19 (G) — 이름 그대로 CLI 옵션이라 로컬에는 뜨지 않는다. */}
            {!isProviderAgent && (
            <div className="flex flex-col gap-2 rounded border border-gray-800 bg-gray-900/40 p-2.5">
              <span className="flex items-center text-xs font-medium text-gray-400">
                {t('panel.agentConfig.cliOptions.label')}
                <InfoTip text={t('panel.agentConfig.cliOptions.tip')} />
              </span>
              <div className="grid grid-cols-2 gap-2.5 max-md:grid-cols-1">
                <div className="flex flex-col gap-1">
                  <label className="flex items-center text-[12px] font-medium text-gray-500">
                    {t('panel.agentConfig.fallbackModel.label')}{diffDot('fallbackModel')}
                    <InfoTip text={t('panel.agentConfig.fallbackModel.tip')} />
                  </label>
                  <CustomSelect ariaLabel={t('panel.agentConfig.fallbackModel.label')} value={effectiveFallbackValue} onChange={handleFallbackChange} options={FALLBACK_MODEL_OPTIONS} />
                  {fallbackCustom && (
                    <input
                      aria-label={t('panel.agentConfig.fallbackModel.label')}
                      type="text"
                      value={fallbackModel}
                      onChange={(e) => setFallbackModel(e.target.value)}
                      placeholder={t('panel.agentConfig.fallbackModel.placeholder')}
                      className="mt-0.5 min-w-0 rounded border border-gray-700 bg-gray-800 px-2 py-1.5 font-mono text-[12px] text-gray-200 outline-none focus:border-blue-500"
                    />
                  )}
                </div>
                {/* §4 (CLI 사양 추종) (6) — 에이전트가 스스로 압축을 요청하는 축. 언제 접는가는 아래 자동 압축 칸이다. */}
                <div className="flex flex-col md:pt-5">
                  <label className="flex items-start gap-2 text-[12px] text-gray-400">
                    <input
                      type="checkbox"
                      checked={agentCanCompact}
                      onChange={(e) => requestAgentCanCompact(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 accent-blue-500"
                    />
                    <span>
                      {t('panel.agentConfig.agentCanCompact.label')}{diffDot('agentCanCompact')}
                      <span className="ml-1 text-gray-600">{t('panel.agentConfig.agentCanCompact.hint')}</span>
                    </span>
                  </label>
                </div>
              </div>
              {/* §4 상태바 자동 압축 칸 (B)② — 상태바 카드의 「이 에이전트만」 과 같은 값. 공통은 상태바 카드·옵션창에서 고친다. */}
              {!isShellOnly && (
                <div className="flex flex-col gap-1">
                  <span className="flex items-center text-[12px] font-medium text-gray-500">
                    {t('ide.statusBar.autoCompact.label')}{diffDot('autoCompactOwn')}
                  </span>
                  {autoCompact.state && autoCompact.state !== 'failed'
                    ? <AutoCompactOwnFields state={autoCompact.state} value={autoCompactOwn} saving={false} onPick={setAutoCompactOwn} />
                    : (
                      <p className="text-[12px] text-gray-500">
                        {t(autoCompact.state === 'failed' ? 'ide.statusBar.autoCompact.loadFailed' : 'ide.statusBar.autoCompact.loading')}
                      </p>
                    )}
                </div>
              )}
              <div className="flex flex-col gap-1">
                <label className="flex items-center text-[12px] font-medium text-gray-500">
                  {t('panel.agentConfig.settingSources.label')}{diffDot('settingSources')}
                  <InfoTip text={t('panel.agentConfig.settingSources.tip')} />
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {AVAILABLE_SETTING_SOURCES.map((src) => {
                    const on = settingSources.includes(src);
                    return (
                      <button
                        key={src}
                        type="button"
                        onClick={() => setSettingSources((p) => (p.includes(src) ? p.filter((x) => x !== src) : [...p, src]))}
                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors pointer-coarse:py-2 ${
                          on ? 'bg-sky-500/15 text-sky-400' : 'bg-gray-800 text-gray-500 hover:text-gray-300'
                        }`}
                      >
                        {src}
                      </button>
                    );
                  })}
                  {settingSources.length === 0 && (
                    <span className="self-center text-[12px] text-gray-600">{t('panel.agentConfig.settingSources.all')}</span>
                  )}
                </div>
              </div>
              <label className="flex items-start gap-2 text-[12px] text-gray-400">
                <input
                  type="checkbox"
                  checked={excludeDynamicSections}
                  onChange={(e) => setExcludeDynamicSections(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-blue-500"
                />
                <span>
                  {t('panel.agentConfig.excludeDynamicSections.label')}{diffDot('excludeDynamicSystemPromptSections')}
                  <span className="ml-1 text-gray-600">{t('panel.agentConfig.excludeDynamicSections.hint')}</span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-[12px] text-gray-400">
                <input
                  type="checkbox"
                  checked={safeMode}
                  onChange={(e) => setSafeMode(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-amber-500"
                />
                <span>
                  {t('panel.agentConfig.safeMode.label')}{diffDot('safeMode')}
                  <span className="ml-1 text-amber-500/80">{t('panel.agentConfig.safeMode.warn')}</span>
                </span>
              </label>
              {/* §4 (스트림 3종) — CLI 가 주는데 우리가 안 받던 것들. ①만 기본 켬. */}
              <label className="flex items-start gap-2 text-[12px] text-gray-400">
                <input
                  type="checkbox"
                  checked={forwardSubagentText}
                  onChange={(e) => setForwardSubagentText(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-violet-500"
                />
                <span>
                  {t('panel.agentConfig.forwardSubagentText.label')}{diffDot('forwardSubagentText')}
                  <span className="ml-1 text-gray-600">{t('panel.agentConfig.forwardSubagentText.hint')}</span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-[12px] text-gray-400">
                <input
                  type="checkbox"
                  checked={replayUserMessages}
                  onChange={(e) => setReplayUserMessages(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-blue-500"
                />
                <span>
                  {t('panel.agentConfig.replayUserMessages.label')}{diffDot('replayUserMessages')}
                  <span className="ml-1 text-gray-600">{t('panel.agentConfig.replayUserMessages.hint')}</span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-[12px] text-gray-400">
                <input
                  type="checkbox"
                  checked={promptSuggestions}
                  onChange={(e) => setPromptSuggestions(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-blue-500"
                />
                <span>
                  {t('panel.agentConfig.promptSuggestions.label')}{diffDot('promptSuggestions')}
                  <span className="ml-1 text-gray-600">{t('panel.agentConfig.promptSuggestions.hint')}</span>
                </span>
              </label>
              {/* §4 (CLI 사양 추종) — 훅 생명주기를 스트림에도. 훅은 이미 다른 통로로 받고 있지만,
                  그건 대화록 **바깥**이라 어느 자리에서 떴는지는 알 수 없다. 켜면 그 사건이 대화록
                  안에 시간순으로 끼어든다(끄면 종전과 완전히 같다). */}
              <label className="flex items-start gap-2 text-[12px] text-gray-400">
                <input
                  type="checkbox"
                  checked={includeHookEvents}
                  onChange={(e) => setIncludeHookEvents(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-blue-500"
                />
                <span>
                  {t('panel.agentConfig.includeHookEvents.label')}{diffDot('includeHookEvents')}
                  <span className="ml-1 text-gray-600">{t('panel.agentConfig.includeHookEvents.hint')}</span>
                </span>
              </label>
              <div className="flex flex-col gap-1">
                <label className="flex items-center text-[12px] font-medium text-gray-500">
                  {t('panel.agentConfig.betas.label')}{diffDot('betas')}
                  <InfoTip text={t('panel.agentConfig.betas.tip')} />
                </label>
                <input
                  aria-label={t('panel.agentConfig.betas.label')}
                  type="text"
                  value={betas}
                  onChange={(e) => setBetas(e.target.value)}
                  placeholder={t('panel.agentConfig.betas.placeholder')}
                  className="min-w-0 rounded border border-gray-700 bg-gray-800 px-2 py-1.5 text-sm text-gray-200 outline-none focus:border-blue-500"
                />
              </div>

              {/* §4 (CLI 사양 추종) — 이 세션에만 존재하는 서브에이전트 정의(`--agents`).
                  파일(`~/.claude/agents/*.md`)을 만들지 않으므로 다른 프로젝트로 새지 않는다.
                  ⚠ `Task` 도구가 목록에 없으면 정의해도 부를 방법이 없다 — 그 경고를 함께 띄운다. */}
              <div className="flex flex-col gap-1.5">
                <label className="flex items-center text-[12px] font-medium text-gray-500">
                  {t('panel.agentConfig.agentDefinitions.label')}{diffDot('agentDefinitions')}
                  <InfoTip text={t('panel.agentConfig.agentDefinitions.tip')} />
                </label>
                {agentDefinitions.length > 0 && !tools.includes('Task') && (
                  <span className="text-[12px] text-amber-500/80">{t('panel.agentConfig.agentDefinitions.needsTaskTool')}</span>
                )}
                {/* 정의 하나가 이름·설명·프롬프트 세 칸짜리 카드라, 서넛만 넣어도 이 창의 절반을
                    먹는다. 두 장 남짓 높이에서 멈추고 그 안에서 스크롤한다. */}
                {agentDefinitions.length > 0 && (
                <ScrollFade maxHeight={280}><div className="flex flex-col gap-1.5">
                {agentDefinitions.map((def, i) => (
                  <div key={i} className="flex flex-col gap-1 rounded border border-gray-700/70 bg-gray-800/40 p-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={def.name}
                        maxLength={AGENT_DEFINITION_NAME_MAX}
                        onChange={(e) => setAgentDefinitions(agentDefinitions.map((d, j) => (j === i ? { ...d, name: e.target.value } : d)))}
                        placeholder={t('panel.agentConfig.agentDefinitions.namePlaceholder')}
                        className="min-w-0 flex-1 rounded border border-gray-700 bg-gray-800 px-2 py-1 text-[12px] text-gray-200 outline-none focus:border-blue-500"
                      />
                      <button
                        type="button"
                        onClick={() => setAgentDefinitions(agentDefinitions.filter((_, j) => j !== i))}
                        title={t('panel.agentConfig.agentDefinitions.remove')}
                        aria-label={t('panel.agentConfig.agentDefinitions.remove')}
                        className="flex-shrink-0 rounded p-1 text-gray-500 hover:bg-gray-700/60 hover:text-red-400 pointer-coarse:p-2.5"
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5">
                          <path d="M18 6 6 18M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                    <input
                      type="text"
                      value={def.description}
                      onChange={(e) => setAgentDefinitions(agentDefinitions.map((d, j) => (j === i ? { ...d, description: e.target.value } : d)))}
                      placeholder={t('panel.agentConfig.agentDefinitions.descPlaceholder')}
                      className="min-w-0 rounded border border-gray-700 bg-gray-800 px-2 py-1 text-[12px] text-gray-200 outline-none focus:border-blue-500"
                    />
                    <textarea
                      value={def.prompt}
                      onChange={(e) => setAgentDefinitions(agentDefinitions.map((d, j) => (j === i ? { ...d, prompt: e.target.value } : d)))}
                      placeholder={t('panel.agentConfig.agentDefinitions.promptPlaceholder')}
                      rows={2}
                      className="min-w-0 resize-y rounded border border-gray-700 bg-gray-800 px-2 py-1 text-[12px] text-gray-200 outline-none focus:border-blue-500"
                    />
                  </div>
                ))}
                </div></ScrollFade>
                )}
                <button
                  type="button"
                  onClick={() => setAgentDefinitions([...agentDefinitions, { name: '', description: '', prompt: '' }])}
                  className="self-start rounded border border-dashed border-gray-600 px-2.5 py-1 text-xs text-gray-500 hover:border-emerald-500 hover:text-emerald-400 pointer-coarse:min-h-9"
                >
                  {t('panel.agentConfig.agentDefinitions.add')}
                </button>
              </div>

              {/* §4 (CLI 사양 추종) — 세션 한정 플러그인 폴더(`--plugin-dir`). **줄 단위**로 받는다 —
                  경로에 쉼표가 들어갈 수 있어 쉼표 구분이면 그 경로가 두 조각으로 잘린다. */}
              <div className="flex flex-col gap-1">
                <label className="flex items-center text-[12px] font-medium text-gray-500">
                  {t('panel.agentConfig.pluginDirs.label')}{diffDot('pluginDirs')}
                  <InfoTip text={t('panel.agentConfig.pluginDirs.tip')} />
                </label>
                <textarea
                  aria-label={t('panel.agentConfig.pluginDirs.label')}
                  value={pluginDirs}
                  onChange={(e) => setPluginDirs(e.target.value)}
                  placeholder={t('panel.agentConfig.pluginDirs.placeholder')}
                  rows={2}
                  className="min-w-0 resize-y rounded border border-gray-700 bg-gray-800 px-2 py-1.5 font-mono text-[12px] text-gray-200 outline-none focus:border-blue-500"
                />
              </div>
              {/* §4 (CLI 사양 추종) — Bash 타임아웃(초). 0 = 미설정(CLI 기본 유지).
                  상한을 올려야 10분(600초)에서 잘리던 긴 빌드·테스트가 끝까지 간다. */}
              <div className="flex flex-col gap-1.5">
                <span className="flex items-center text-[12px] font-medium text-gray-500">
                  {t('panel.agentConfig.bashTimeout.label')}
                  <InfoTip text={t('panel.agentConfig.bashTimeout.tipEffective', {
                    defaultSec: BASH_DEFAULT_TIMEOUT_MS_CLI_DEFAULT / 1000,
                    maxSec: BASH_MAX_TIMEOUT_MS_CLI_DEFAULT / 1000,
                  })} />
                </span>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="flex flex-col gap-1">
                    <label className="text-[12px] text-gray-500">{t('panel.agentConfig.bashTimeout.defaultLabelSec', { sec: BASH_DEFAULT_TIMEOUT_MS_CLI_DEFAULT / 1000 })}{diffDot('bashDefaultTimeoutMs')}</label>
                    <div className="flex items-stretch rounded border border-gray-700 bg-gray-800 focus-within:border-blue-500">
                      <input
                        aria-label={t('panel.agentConfig.bashTimeout.defaultLabelSec', { sec: BASH_DEFAULT_TIMEOUT_MS_CLI_DEFAULT / 1000 })}
                        type="number"
                        min={0}
                        max={BASH_TIMEOUT_MS_MAX / 1000}
                        value={bashDefaultTimeoutSec}
                        onChange={(e) => setBashDefaultTimeoutSec(Math.max(0, Number(e.target.value) || 0))}
                        className="w-full min-w-0 flex-1 bg-transparent px-2 py-1.5 text-center text-sm text-gray-200 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      />
                      <span className="flex w-7 items-center justify-center border-l border-gray-700 text-xs text-gray-500">s</span>
                    </div>
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[12px] text-gray-500">{t('panel.agentConfig.bashTimeout.maxLabelSec', { sec: BASH_MAX_TIMEOUT_MS_CLI_DEFAULT / 1000 })}{diffDot('bashMaxTimeoutMs')}</label>
                    <div className="flex items-stretch rounded border border-gray-700 bg-gray-800 focus-within:border-blue-500">
                      <input
                        aria-label={t('panel.agentConfig.bashTimeout.maxLabelSec', { sec: BASH_MAX_TIMEOUT_MS_CLI_DEFAULT / 1000 })}
                        type="number"
                        min={0}
                        max={BASH_TIMEOUT_MS_MAX / 1000}
                        value={bashMaxTimeoutSec}
                        onChange={(e) => setBashMaxTimeoutSec(Math.max(0, Number(e.target.value) || 0))}
                        className="w-full min-w-0 flex-1 bg-transparent px-2 py-1.5 text-center text-sm text-gray-200 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      />
                      <span className="flex w-7 items-center justify-center border-l border-gray-700 text-xs text-gray-500">s</span>
                    </div>
                  </div>
                </div>
                <span className="text-[12px] text-gray-600">
                  {t('panel.agentConfig.bashTimeout.hintEffective', {
                    defaultSec: bashDefaultTimeoutSec > 0 ? bashDefaultTimeoutSec : BASH_DEFAULT_TIMEOUT_MS_CLI_DEFAULT / 1000,
                    maxSec: bashMaxTimeoutSec > 0 ? bashMaxTimeoutSec : BASH_MAX_TIMEOUT_MS_CLI_DEFAULT / 1000,
                  })}
                </span>
              </div>
              {/* §5.3 #9-1 (J~M) — 이 에이전트만의 토큰 절약. 전부 **0 = 전역 설정을 따름**이고,
                  전역보다 더 조이는 값만 뜻이 있다(옵션창 > 고급 > 토큰 절약이 전역 자리다). */}
              <div className="flex flex-col gap-1.5">
                <span className="flex items-center text-[12px] font-medium text-gray-500">
                  {t('panel.agentConfig.tokenSaver.label')}
                  <InfoTip text={t('panel.agentConfig.tokenSaver.tip')} />
                </span>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="flex flex-col gap-1">
                    <label className="text-[12px] text-gray-500">{t('panel.agentConfig.tokenSaver.bashOutput')}{diffDot('bashMaxOutputChars')}</label>
                    <input
                      aria-label={t('panel.agentConfig.tokenSaver.bashOutput')}
                      type="number"
                      min={0}
                      max={TOKEN_SAVER_LIMITS.bashMaxOutputChars.max}
                      value={bashMaxOutputChars}
                      onChange={(e) => setBashMaxOutputChars(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full min-w-0 rounded border border-gray-700 bg-gray-800 px-2 py-1.5 text-center text-sm text-gray-200 outline-none focus:border-blue-500 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[12px] text-gray-500">{t('panel.agentConfig.tokenSaver.mcpOutput')}{diffDot('mcpMaxOutputTokens')}</label>
                    <input
                      aria-label={t('panel.agentConfig.tokenSaver.mcpOutput')}
                      type="number"
                      min={0}
                      max={TOKEN_SAVER_LIMITS.mcpMaxOutputTokens.max}
                      value={mcpMaxOutputTokens}
                      onChange={(e) => setMcpMaxOutputTokens(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full min-w-0 rounded border border-gray-700 bg-gray-800 px-2 py-1.5 text-center text-sm text-gray-200 outline-none focus:border-blue-500 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[12px] text-gray-500">{t('panel.agentConfig.tokenSaver.output')}{diffDot('maxOutputTokens')}</label>
                    <input
                      aria-label={t('panel.agentConfig.tokenSaver.output')}
                      type="number"
                      min={0}
                      max={TOKEN_SAVER_LIMITS.maxOutputTokens.max}
                      value={maxOutputTokens}
                      onChange={(e) => setMaxOutputTokens(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full min-w-0 rounded border border-gray-700 bg-gray-800 px-2 py-1.5 text-center text-sm text-gray-200 outline-none focus:border-blue-500 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[12px] text-gray-500">{t('panel.agentConfig.tokenSaver.thinking')}{diffDot('maxThinkingTokens')}</label>
                    <input
                      aria-label={t('panel.agentConfig.tokenSaver.thinking')}
                      type="number"
                      min={0}
                      max={TOKEN_SAVER_LIMITS.maxThinkingTokens.max}
                      value={maxThinkingTokens}
                      onChange={(e) => setMaxThinkingTokens(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full min-w-0 rounded border border-gray-700 bg-gray-800 px-2 py-1.5 text-center text-sm text-gray-200 outline-none focus:border-blue-500 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 self-end pb-1.5">
                    <input
                      type="checkbox"
                      checked={disableNonEssentialModelCalls}
                      onChange={(e) => setDisableNonEssentialModelCalls(e.target.checked)}
                      className="h-3.5 w-3.5 cursor-pointer accent-blue-500"
                    />
                    <span className="text-[12px] text-gray-400">{t('panel.agentConfig.tokenSaver.noExtraCalls')}{diffDot('disableNonEssentialModelCalls')}</span>
                  </label>
                </div>
                <span className="text-[12px] text-gray-600">{t('panel.agentConfig.tokenSaver.hint')}</span>
                {/* §5.26 (P) R축 — 세 값. 숫자 칸과 달리 전역을 끌 수도 있어 따로 적는다. */}
                {!isCmdAgent && (
                  <div className="flex flex-col gap-1">
                    <span className="flex items-center text-[12px] text-gray-500">
                      {t('panel.agentConfig.sessionRollover.label')}{diffDot('sessionRollover')}
                      <InfoTip text={t('panel.agentConfig.sessionRollover.tip')} />
                    </span>
                    <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={t('panel.agentConfig.sessionRollover.label')}>
                      {AGENT_ROLLOVER_CHOICES.map((c) => (
                        <button
                          key={c}
                          type="button"
                          role="radio"
                          aria-checked={sessionRolloverChoice === c}
                          onClick={() => setSessionRolloverChoice(c)}
                          className={`rounded border px-2 py-1 text-[12px] pointer-coarse:min-h-8 ${
                            sessionRolloverChoice === c
                              ? 'border-blue-500 bg-blue-500/15 text-blue-200'
                              : 'border-gray-700 text-gray-300 hover:bg-white/[0.04]'}`}
                        >
                          {t(`panel.agentConfig.sessionRollover.${c}`)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
            )}
    </>
  );
}
