import { useMemo } from 'react';
import { AVAILABLE_AGENT_TOOLS, SUBAGENT_DEPTH_CLI_DEFAULT } from '@vibisual/shared';
import { RECENT_USE_RING } from '@vibisual/shared';
import type { TFunction } from 'i18next';

interface FieldTipsDeps {
  readonly t: TFunction<"translation", undefined>;
}

/** 설정 칸과 도구에 붙는 도움말 글. */
export function useFieldTips({ t }: FieldTipsDeps) {
  // §4 (CLI 사양 추종) — 목록을 손으로 따로 적으면 도구가 늘 때마다 여기만 빠진다(실제로 `TodoWrite` 가
  //   그래서 설명 자리에 키 문자열이 그대로 찍혔다). 도구 목록 SSOT 를 그대로 돌고, 번역이 없는 도구는
  //   빈 문자열로 두어 설명 줄 자체가 생기지 않게 한다.
  const TOOL_DESCRIPTIONS: Record<string, string> = useMemo(() => Object.fromEntries(
    AVAILABLE_AGENT_TOOLS.map((tool) => [tool, t(`panel.agentConfig.tools.${tool}`, { defaultValue: '' })]),
  ), [t]);
  const FIELD_TIPS = useMemo(() => ({
    model: t('panel.agentConfig.fieldTips.model'),
    permissionMode: t('panel.agentConfig.fieldTips.permissionMode'),
    rules: t('panel.agentConfig.fieldTips.rules'),
    tools: t('panel.agentConfig.fieldTips.tools'),
    maxTurns: t('panel.agentConfig.fieldTips.maxTurns'),
    recentUseRings: t('panel.agentConfig.fieldTips.recentUseRings', { count: RECENT_USE_RING.defaultCount }),
    maxBudgetUsd: t('panel.agentConfig.fieldTips.maxBudgetUsd'),
    isolation: t('panel.agentConfig.fieldTips.isolation'),
    memory: t('panel.agentConfig.fieldTips.memory'),
    subagentDepth: t('panel.agentConfig.fieldTips.subagentDepthEffective', { depth: SUBAGENT_DEPTH_CLI_DEFAULT }),
    effort: t('panel.agentConfig.fieldTips.effort'),
    skills: t('panel.agentConfig.fieldTips.skills'),
    color: t('panel.agentConfig.fieldTips.color'),
  }), [t]);

  return { TOOL_DESCRIPTIONS, FIELD_TIPS };
}

export type AgentFieldTips = ReturnType<typeof useFieldTips>['FIELD_TIPS'];
