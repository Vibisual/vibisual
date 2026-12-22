import { SUBAGENT_DEPTH_MAX } from '@vibisual/shared';
import { type SelectOption, InfoTip, CustomSelect } from './agentConfigParts.js';
import type { TFunction } from 'i18next';
import type { AgentFieldTips } from './useFieldTips.js';
import type { AgentConfigComparedField } from '@vibisual/shared';
import type { Dispatch, SetStateAction } from 'react';

interface LimitsSectionProps {
  readonly isProviderAgent: boolean;
  readonly t: TFunction<"translation", undefined>;
  readonly FIELD_TIPS: AgentFieldTips;
  readonly diffDot: (field: AgentConfigComparedField) => React.JSX.Element | null;
  readonly setMaxTurns: Dispatch<SetStateAction<number>>;
  readonly maxTurns: number;
  readonly isolation: string;
  readonly setIsolation: Dispatch<SetStateAction<string>>;
  readonly ISOLATION_OPTIONS: SelectOption[];
  readonly effortField: JSX.Element;
  readonly memory: string;
  readonly setMemory: Dispatch<SetStateAction<string>>;
  readonly MEMORY_OPTIONS: SelectOption[];
  readonly setSubagentDepth: Dispatch<SetStateAction<number>>;
  readonly subagentDepth: number;
  readonly maxBudgetUsd: number;
  readonly setMaxBudgetUsd: Dispatch<SetStateAction<number>>;
  readonly thinkingToggle: JSX.Element;
}

/** 턴 · 예산 · 격리 · 메모리 · 하위 에이전트 깊이. */
export function LimitsSection({
  isProviderAgent, t, FIELD_TIPS, diffDot, setMaxTurns, maxTurns, isolation, setIsolation, ISOLATION_OPTIONS, effortField,
  memory, setMemory, MEMORY_OPTIONS, setSubagentDepth, subagentDepth, maxBudgetUsd, setMaxBudgetUsd, thinkingToggle,
}: LimitsSectionProps): React.JSX.Element {
  return (
    <>
            {/* Compact row: Max Turns / Isolation / Effort / Memory
                §5.19 (G) — 여섯 칸 전부 클로드 스폰 인자·env 라 로컬에는 뜨지 않는다
                (왕복 상한은 러너의 `LOCAL_TOOL_MAX_ROUNDS`, 비용은 0, 격리·기억·깊이는 CLI 축). */}
            {!isProviderAgent && (
            <div className="grid grid-cols-2 gap-2 max-md:grid-cols-1">
              <div className="flex flex-col gap-1">
                <label className="flex items-center text-xs font-medium text-gray-400">{t('panel.agentConfig.maxTurns')}<InfoTip text={FIELD_TIPS.maxTurns} />{diffDot('maxTurns')}</label>
                <div className="flex items-stretch rounded border border-gray-700 bg-gray-800 focus-within:border-blue-500">
                  <button type="button" aria-label={`${t('panel.agentConfig.maxTurns')}: ${t('panel.folderFileTree.maxDecrease')}`} onClick={() => setMaxTurns((v) => { const step = v <= 100 ? 10 : v <= 1000 ? 50 : 100; return Math.max(1, v - step); })} className="flex w-7 items-center justify-center text-gray-500 transition-colors hover:bg-gray-700 hover:text-gray-200 pointer-coarse:w-9">
                    <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2}><line x1="2" y1="6" x2="10" y2="6" /></svg>
                  </button>
                  <input aria-label={t('panel.agentConfig.maxTurns')} type="number" min={1} max={10000} value={maxTurns} onChange={(e) => setMaxTurns(Number(e.target.value) || 3000)} className="w-full min-w-0 flex-1 border-x border-gray-700 bg-transparent px-2 py-1.5 text-center text-sm text-gray-200 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" />
                  <button type="button" aria-label={`${t('panel.agentConfig.maxTurns')}: ${t('panel.folderFileTree.maxIncrease')}`} onClick={() => setMaxTurns((v) => { const step = v < 100 ? 10 : v < 1000 ? 50 : 100; return Math.min(10000, v + step); })} className="flex w-7 items-center justify-center text-gray-500 transition-colors hover:bg-gray-700 hover:text-gray-200 pointer-coarse:w-9">
                    <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2}><line x1="2" y1="6" x2="10" y2="6" /><line x1="6" y1="2" x2="6" y2="10" /></svg>
                  </button>
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <label className="flex items-center text-xs font-medium text-gray-400">{t('panel.agentConfig.isolation.label')}<InfoTip text={FIELD_TIPS.isolation} />{diffDot('isolation')}</label>
                <CustomSelect ariaLabel={t('panel.agentConfig.isolation.label')} value={isolation} onChange={setIsolation} options={ISOLATION_OPTIONS} />
              </div>
              {effortField}
              <div className="flex flex-col gap-1">
                <label className="flex items-center text-xs font-medium text-gray-400">{t('panel.agentConfig.memory.label')}<InfoTip text={FIELD_TIPS.memory} />{diffDot('memory')}</label>
                <CustomSelect ariaLabel={t('panel.agentConfig.memory.label')} value={memory} onChange={setMemory} options={MEMORY_OPTIONS} />
              </div>
              {/* §5.3 — 0 = 미지정(CLI 기본 3층). */}
              <div className="flex flex-col gap-1">
                {/* §5.3 #10-6 (E) — 하위 에이전트를 늘리기 전 한 줄(두 번째 ⓘ — 종전 설명은 그대로). */}
                <label className="flex items-center text-xs font-medium text-gray-400">{t('panel.agentConfig.subagentDepth.label')}<InfoTip text={FIELD_TIPS.subagentDepth} /><InfoTip text={t('panel.agentConfig.subagentDepth.splitHint')} />{diffDot('subagentDepth')}</label>
                <div className="flex items-stretch rounded border border-gray-700 bg-gray-800 focus-within:border-blue-500">
                  <button type="button" aria-label={`${t('panel.agentConfig.subagentDepth.label')}: ${t('panel.folderFileTree.maxDecrease')}`} onClick={() => setSubagentDepth((v) => Math.max(0, v - 1))} className="flex w-7 items-center justify-center text-gray-500 transition-colors hover:bg-gray-700 hover:text-gray-200 pointer-coarse:w-9">
                    <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2}><line x1="2" y1="6" x2="10" y2="6" /></svg>
                  </button>
                  <input
                    aria-label={t('panel.agentConfig.subagentDepth.label')}
                    type="number"
                    min={0}
                    max={SUBAGENT_DEPTH_MAX}
                    value={subagentDepth}
                    onChange={(e) => setSubagentDepth(Math.max(0, Math.min(SUBAGENT_DEPTH_MAX, Number(e.target.value) || 0)))}
                    className="w-full min-w-0 flex-1 border-x border-gray-700 bg-transparent px-2 py-1.5 text-center text-sm text-gray-200 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  />
                  <button type="button" aria-label={`${t('panel.agentConfig.subagentDepth.label')}: ${t('panel.folderFileTree.maxIncrease')}`} onClick={() => setSubagentDepth((v) => Math.min(SUBAGENT_DEPTH_MAX, v + 1))} className="flex w-7 items-center justify-center text-gray-500 transition-colors hover:bg-gray-700 hover:text-gray-200 pointer-coarse:w-9">
                    <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2}><line x1="2" y1="6" x2="10" y2="6" /><line x1="6" y1="2" x2="6" y2="10" /></svg>
                  </button>
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <label className="flex items-center text-xs font-medium text-gray-400">{t('panel.agentConfig.maxBudgetUsd', { defaultValue: 'Budget ($, 0=∞)' })}<InfoTip text={FIELD_TIPS.maxBudgetUsd} />{diffDot('maxBudgetUsd')}</label>
                <div className="flex items-stretch rounded border border-gray-700 bg-gray-800 focus-within:border-blue-500">
                  <span className="flex w-7 items-center justify-center text-sm text-gray-500">$</span>
                  <input
                    aria-label={t('panel.agentConfig.maxBudgetUsd', { defaultValue: 'Budget ($, 0=∞)' })}
                    type="number"
                    min={0}
                    step={1}
                    value={maxBudgetUsd}
                    onChange={(e) => setMaxBudgetUsd(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full min-w-0 flex-1 border-l border-gray-700 bg-transparent px-2 py-1.5 text-center text-sm text-gray-200 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  />
                </div>
              </div>
              {/* §4 (Thinking on/off) — 바로 위 Effort(사고 **깊이**) 와 직교하는 축: 사고 자체를 켜고 끈다.
                  그래서 같은 블록 안, 그 칸 아래 전체 폭에 둔다. 기본이 켬이라 끄면 값이 남는다. */}
              {thinkingToggle}
            </div>
            )}
    </>
  );
}
