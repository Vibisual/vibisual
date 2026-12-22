import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { AVAILABLE_AGENT_TOOLS, AGENT_TOOL_TEMPLATE_CUSTOM, AGENT_TOOL_TEMPLATES, findAgentToolTemplate, resolveAgentToolTemplate } from '@vibisual/shared';
import { type SelectOption } from './agentConfigParts.js';
import type { Dispatch, SetStateAction } from 'react';
import type { TFunction } from 'i18next';

interface ToolSelectionDeps {
  readonly setTools: Dispatch<SetStateAction<string[]>>;
  readonly setAskTools: Dispatch<SetStateAction<string[]>>;
  readonly tools: string[];
  readonly askTools: string[];
  readonly t: TFunction<"translation", undefined>;
  readonly setSkills: Dispatch<SetStateAction<string[]>>;
}

/** 도구 목록 넣고 빼기와 목록 템플릿. */
export function useToolSelection({ setTools, setAskTools, tools, askTools, t, setSkills }: ToolSelectionDeps) {
  const removeTool = useCallback((t: string) => {
    setTools((p) => p.filter((x) => x !== t));
    // §5.3 #12-1-A — 능력에서 뺀 도구가 확인 목록에 남으면, 화면 어디에도 안 보이는 채로 저장된다
    //   (칩이 사라지면 토글도 함께 사라진다). 다시 추가했을 때 사용자가 켠 적 없는 확인이 되살아난다.
    setAskTools((p) => (p.includes(t) ? p.filter((x) => x !== t) : p));
  }, [setAskTools, setTools]);

  /**
   * §4 (도구 목록 템플릿) — "도구" 라벨 오른쪽 선택기. 1번 = 커스텀, 2번부터 = `AGENT_TOOL_TEMPLATES`.
   * 선택 상태는 저장하지 않는다 — 저장되는 것은 `tools` 뿐이고, 보이는 값은 매번 그 목록에서 계산한다.
   */
  const [toolTemplatePick, setToolTemplatePick] = useState<string | undefined>(undefined);
  const toolTemplate = resolveAgentToolTemplate(tools, toolTemplatePick);
  // 템플릿을 둘러보다 커스텀으로 돌아오면 손으로 고른 목록이 되살아나야 한다 — 칩을 다시 하나씩
  // 고르게 두면 템플릿을 한 번 눌러 보는 것이 곧 설정을 잃는 일이 된다. 확인 표식도 함께 되돌린다.
  const customToolsRef = useRef<{ tools: string[]; askTools: string[] } | null>(null);
  useEffect(() => {
    if (toolTemplate === AGENT_TOOL_TEMPLATE_CUSTOM) customToolsRef.current = { tools, askTools };
  }, [toolTemplate, tools, askTools]);
  const applyToolTemplate = useCallback((id: string) => {
    if (id === AGENT_TOOL_TEMPLATE_CUSTOM) {
      setToolTemplatePick(id);
      const saved = customToolsRef.current;
      if (saved) { setTools([...saved.tools]); setAskTools([...saved.askTools]); }
      return;
    }
    const tmpl = findAgentToolTemplate(id);
    if (!tmpl) return;
    // 창을 템플릿 목록으로 열었으면 아직 커스텀 기록이 없다 — 덮어쓰기 전 목록을 커스텀 자리로 남긴다.
    if (!customToolsRef.current) customToolsRef.current = { tools, askTools };
    setToolTemplatePick(id);
    setTools([...tmpl.tools]);
    // removeTool 과 같은 규칙 — 목록에서 빠진 도구의 확인 표식은 화면에 안 보이는 채로 저장되지 않게 걷는다.
    setAskTools((p) => p.filter((x) => tmpl.tools.includes(x)));
  }, [tools, askTools, setAskTools, setTools]);
  const toolTemplateOptions = useMemo<SelectOption[]>(() => [
    {
      value: AGENT_TOOL_TEMPLATE_CUSTOM,
      label: t('panel.agentConfig.toolTemplate.option', { index: 1, name: t('panel.agentConfig.toolTemplate.custom.name') }),
      description: t('panel.agentConfig.toolTemplate.custom.desc'),
    },
    ...AGENT_TOOL_TEMPLATES.map((tmpl, i) => ({
      value: tmpl.id,
      label: t('panel.agentConfig.toolTemplate.option', { index: i + 2, name: t(`panel.agentConfig.toolTemplate.${tmpl.id}.name`) }),
      description: t(`panel.agentConfig.toolTemplate.${tmpl.id}.desc`, { total: tmpl.tools.length }),
      // 전체 목록은 이름을 늘어놓으면 칸이 열 줄이 된다 — 개수는 설명 문장이 말한다.
      detail: tmpl.tools.length === AVAILABLE_AGENT_TOOLS.length ? undefined : tmpl.tools.join(', '),
    })),
  ], [t]);
  const removeSkill = useCallback((s: string) => setSkills((p) => p.filter((x) => x !== s)), [setSkills]);

  const addSkill = useCallback((name: string) => {
    setSkills((p) => p.includes(name) ? p : [...p, name]);
  }, [setSkills]);

  return { removeTool, toolTemplate, applyToolTemplate, toolTemplateOptions, removeSkill, addSkill };
}
