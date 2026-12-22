import { createPortal } from 'react-dom';
import { ScrollFade } from '../../ScrollFade.js';
import { DD_LEFT_MIN_WIDTH } from '../panelPopupPlacement.js';
import type { AvailableSkill } from '@vibisual/shared';
import { resolveSkillPluginState, skillLoadsNow } from '@vibisual/shared';
import { SkillStateTag } from '../../SkillStateTag.js';
import { HoverTip, InfoTip, CHIP_HANDLE_TOUCH, ddWidth } from './agentConfigParts.js';
import type { TFunction } from 'i18next';
import type { AgentFieldTips } from './useFieldTips.js';
import type { AgentConfigComparedField } from '@vibisual/shared';
import type { RefObject, CSSProperties } from 'react';

interface SkillsSectionProps {
  readonly isProviderAgent: boolean;
  readonly t: TFunction<"translation", undefined>;
  readonly FIELD_TIPS: AgentFieldTips;
  readonly diffDot: (field: AgentConfigComparedField) => React.JSX.Element | null;
  readonly skills: string[];
  readonly availableSkills: AvailableSkill[];
  readonly skillInstalling: string | null;
  readonly skillError: Record<string, string>;
  readonly activateSkill: (s: AvailableSkill, action: "install" | "enable") => Promise<void>;
  readonly removeSkill: (s: string) => void;
  readonly skillPicker: { btnRef: RefObject<HTMLButtonElement>; panelRef: RefObject<HTMLDivElement>; open: boolean; pos: CSSProperties; toggle: () => void; close: () => void; };
  readonly addSkill: (name: string) => void;
}

/** 이 에이전트가 쓸 스킬 고르기. */
export function SkillsSection({
  isProviderAgent, t, FIELD_TIPS, diffDot, skills, availableSkills, skillInstalling, skillError, activateSkill,
  removeSkill, skillPicker, addSkill,
}: SkillsSectionProps): React.JSX.Element {
  return (
    <>
            {/* Skills
                §5.19 (G) — 스킬은 클로드 CLI 가 해석하는 것이라 로컬 모델에게는 그저 텍스트로 흘러간다.
                IDE 입력창의 스킬 드롭다운을 로컬에서 감춘 것과 같은 이유로 여기서도 뜨지 않는다. */}
            {!isProviderAgent && (
            <div className="flex flex-col gap-1.5">
              <label className="flex items-center text-xs font-medium text-gray-400">{t('panel.agentConfig.defaultSkills')}<InfoTip text={FIELD_TIPS.skills} />{diffDot('skills')}</label>
              {/* 스킬은 플러그인이 딸려 오면서 늘어난다 — 고른 만큼 세 줄까지만 펼치고 그 뒤는 스크롤. */}
              <ScrollFade maxHeight={96}><div className="flex flex-wrap gap-1.5">
                {skills.map((s) => {
                  const info = availableSkills.find((a) => a.name === s);
                  const chipTone = info?.source === 'project'
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : info?.source === 'global'
                      ? 'bg-sky-500/15 text-sky-400'
                      : 'bg-purple-500/15 text-purple-400';
                  const xTone = info?.source === 'project'
                    ? 'text-emerald-400/60'
                    : info?.source === 'global'
                      ? 'text-sky-400/60'
                      : 'text-purple-400/60';
                  /* §5.5 #17-33 ⑦ — 고른 스킬이 실제로 실리는지 말한다. 플러그인이 없거나 꺼져 있으면 CLI 가 `/이름` 을 못 풀고 평문으로 흘린다. */
                  // `ready`·`unknown` 은 손댈 것이 없다 — 칩 바탕을 바꾸는 것은 나머지 셋뿐이다.
                  const dormant = !!info && !skillLoadsNow(resolveSkillPluginState(info));
                  const chip = (
                    <span key={s} className={`flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${dormant ? 'bg-amber-500/15 text-amber-300' : chipTone}`}>
                      {s}
                      {info && (
                        <SkillStateTag
                          skill={info}
                          busy={skillInstalling === s}
                          error={skillError[s]}
                          onFix={(action) => { void activateSkill(info, action); }}
                        />
                      )}
                      <button type="button" onClick={() => removeSkill(s)} aria-label={t('panel.agentConfig.tools.removeTool', { tool: s })} className={`ml-0.5 ${CHIP_HANDLE_TOUCH} ${dormant ? 'text-amber-300/60' : xTone} hover:text-red-400`}>×</button>
                    </span>
                  );
                  return info?.description ? <HoverTip key={s} text={info.description} className="inline-flex">{chip}</HoverTip> : chip;
                })}
              </div></ScrollFade>
              <div className="relative">
                <button ref={skillPicker.btnRef} type="button" onClick={skillPicker.toggle} disabled={availableSkills.filter((s) => !skills.includes(s.name)).length === 0} className="rounded border border-dashed border-gray-600 px-2.5 py-1 text-xs text-gray-500 hover:border-emerald-500 hover:text-emerald-400 disabled:opacity-30 pointer-coarse:min-h-9">{t('panel.agentConfig.addSkill')}</button>
                {/* 'left' 배치 — 왼쪽에 자리가 없으면(폰 폭) 계산이 버튼 아래로 내린다. 최소 폭은 그 판정과 같은 상수다. */}
                {skillPicker.open && createPortal(
                  <div ref={skillPicker.panelRef} className="fixed z-menu max-h-80 overflow-y-auto rounded border border-gray-700 bg-gray-800 py-1 shadow-xl scrollbar-thin" style={{ ...skillPicker.pos, minWidth: ddWidth(DD_LEFT_MIN_WIDTH), maxWidth: ddWidth(360) }}>
                    {/* Project Skills */}
                    {availableSkills.some((s) => s.source === 'project' && !skills.includes(s.name)) && (
                      <>
                        <div className="px-3 py-1 text-[12px] font-semibold uppercase tracking-wider text-emerald-500/70">{t('panel.agentConfig.skillSourceProject')}</div>
                        {availableSkills.filter((s) => s.source === 'project' && !skills.includes(s.name)).map((s) => (
                          <button key={s.name} type="button" onClick={() => { addSkill(s.name); skillPicker.close(); }} className="flex w-full flex-col gap-0.5 px-3 py-1.5 text-left transition-colors hover:bg-emerald-500/10">
                            <span className="text-xs font-medium text-emerald-400">{s.name}</span>
                            {s.description && <span className="line-clamp-2 text-[12px] leading-tight text-gray-500">{s.description}</span>}
                          </button>
                        ))}
                      </>
                    )}
                    {/* Global Skills — 홈 ~/.claude (전 프로젝트 공통) */}
                    {availableSkills.some((s) => s.source === 'global' && !skills.includes(s.name)) && (
                      <>
                        <div className="px-3 py-1 text-[12px] font-semibold uppercase tracking-wider text-sky-500/70">{t('panel.agentConfig.skillSourceGlobal')}</div>
                        {availableSkills.filter((s) => s.source === 'global' && !skills.includes(s.name)).map((s) => (
                          <button key={s.name} type="button" onClick={() => { addSkill(s.name); skillPicker.close(); }} className="flex w-full flex-col gap-0.5 px-3 py-1.5 text-left transition-colors hover:bg-sky-500/10">
                            <span className="text-xs font-medium text-sky-400">{s.name}</span>
                            {s.description && <span className="line-clamp-2 text-[12px] leading-tight text-gray-500">{s.description}</span>}
                          </button>
                        ))}
                      </>
                    )}
                    {/* Plugin Skills */}
                    {availableSkills.some((s) => s.source === 'plugin' && !skills.includes(s.name)) && (
                      <>
                        <div className="px-3 py-1 text-[12px] font-semibold uppercase tracking-wider text-purple-500/70">{t('panel.agentConfig.skillSourcePlugin')}</div>
                        {availableSkills.filter((s) => s.source === 'plugin' && !skills.includes(s.name)).map((s) => (
                          <button key={s.name} type="button" onClick={() => { addSkill(s.name); skillPicker.close(); }} className="flex w-full flex-col gap-0.5 px-3 py-1.5 text-left transition-colors hover:bg-purple-500/10">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-medium text-purple-400">{s.name}</span>
                              {s.pluginName && <span className="text-[12px] text-gray-600">{s.pluginName}</span>}
                              {/* 고르기 전에 알리되 표시만 한다(목록에서 설치를 시작하면 놀란다). 고치는 자리는 위의 고른 칩. */}
                              <SkillStateTag skill={s} />
                            </div>
                            {s.description && <span className="line-clamp-2 text-[12px] leading-tight text-gray-500">{s.description}</span>}
                          </button>
                        ))}
                      </>
                    )}
                  </div>,
                  document.body,
                )}
              </div>
            </div>
            )}
    </>
  );
}
