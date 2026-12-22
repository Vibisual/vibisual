import type { AgentConfig } from '@vibisual/shared';
import { CONTI_AGENT_RULES } from '@vibisual/shared';
import { InfoTip, CustomSelect } from './agentConfigParts.js';
import type { TFunction } from 'i18next';
import type { AgentConfigComparedField } from '@vibisual/shared';
import type { Dispatch, SetStateAction } from 'react';

interface ModeSectionProps {
  readonly timeoutPolicyVisible: boolean;
  readonly t: TFunction<"translation", undefined>;
  readonly diffDot: (field: AgentConfigComparedField) => React.JSX.Element | null;
  readonly permissionTimeoutPolicy: "allow" | "deny";
  readonly setPermissionTimeoutPolicy: Dispatch<SetStateAction<"allow" | "deny">>;
  readonly isProviderAgent: boolean;
  readonly customMode: "conti" | "review" | "debug" | "none";
  readonly setRules: Dispatch<SetStateAction<string>>;
  readonly base: AgentConfig;
  readonly setCustomMode: Dispatch<SetStateAction<"conti" | "review" | "debug" | "none">>;
}

/** 답이 없을 때의 권한 처리와 커스텀 모드. */
export function ModeSection({
  timeoutPolicyVisible, t, diffDot, permissionTimeoutPolicy, setPermissionTimeoutPolicy, isProviderAgent, customMode,
  setRules, base, setCustomMode,
}: ModeSectionProps): React.JSX.Element {
  return (
    <>
            {/* §5.3 #12-1 — 팝업이 안 뜨는 모드(bypass·plan·auto·dontAsk)에선 숨긴다(shared 판정). 도구별 확인 목록이 있으면 bypass·auto 에서도 카드가 떠 다시 보인다. */}
            {timeoutPolicyVisible && (
              <div className="flex flex-col gap-1.5">
                <label className="flex items-center text-xs font-medium text-gray-400">
                  {t('panel.agentConfig.permissionTimeoutPolicy.label', { defaultValue: 'On no response (60s)' })}{diffDot('permissionTimeoutPolicy')}
                  <InfoTip text={t('panel.agentConfig.permissionTimeoutPolicy.tip', {
                    defaultValue: 'If the approval popup is not answered within 60s — Allow: auto-approve so the agent keeps working while you are away. Deny: auto-block (safe). Only applies when Permission Mode actually pops a dialog.',
                  })} />
                </label>
                <div className="relative flex h-8 overflow-hidden rounded-md border border-gray-700/80 bg-gray-900/60">
                  <span
                    aria-hidden
                    className="absolute inset-y-0.5 w-[calc(50%-2px)] rounded transition-all duration-250 ease-out"
                    style={{
                      left: permissionTimeoutPolicy === 'allow' ? 2 : 'calc(50% + 0px)',
                      background: permissionTimeoutPolicy === 'deny'
                        ? 'linear-gradient(180deg, rgba(248,113,113,0.22), rgba(248,113,113,0.06))'
                        : 'linear-gradient(180deg, rgba(16,185,129,0.22), rgba(16,185,129,0.06))',
                      boxShadow: permissionTimeoutPolicy === 'deny'
                        ? 'inset 0 0 0 1px rgba(248,113,113,0.45), 0 0 10px -2px rgba(248,113,113,0.3)'
                        : 'inset 0 0 0 1px rgba(16,185,129,0.4), 0 0 10px -2px rgba(16,185,129,0.25)',
                    }}
                  />
                  {(['allow', 'deny'] as const).map((p) => {
                    const active = permissionTimeoutPolicy === p;
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setPermissionTimeoutPolicy(p)}
                        className={`relative flex flex-1 items-center justify-center gap-1.5 rounded text-[12px] font-semibold uppercase tracking-wide transition-colors ${
                          active
                            ? (p === 'deny' ? 'text-red-300' : 'text-emerald-200')
                            : 'text-gray-500 hover:text-gray-300'
                        }`}
                      >
                        {p === 'allow' ? (
                          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        ) : (
                          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="12" cy="12" r="9" />
                            <line x1="6" y1="6" x2="18" y2="18" />
                          </svg>
                        )}
                        <span>{t(`panel.agentConfig.permissionTimeoutPolicy.${p}`, { defaultValue: p })}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* §5.3 #28 — 커스텀 모드(claude CLI 와 직교). 콘티는 클로드 세션 결과로 보드를 채워 로컬에는 안 뜬다(§5.19 (G)). */}
            {!isProviderAgent && (
            <div className="flex flex-col gap-1">
              <label className="flex items-center text-xs font-medium text-gray-400">
                {t('panel.agentConfig.customMode.label', { defaultValue: 'Custom Mode' })}{diffDot('customMode')}
                <InfoTip text={t('panel.agentConfig.customMode.tip', {
                  defaultValue: 'Vibisual 자체 모드. 콘티모드 ON 저장 시 에이전트 규칙이 콘티 전용 룰로 덮어쓰여집니다 (이전 규칙은 히스토리에 보관). 리뷰/디버그는 추후 지원.',
                })} />
              </label>
              <CustomSelect
                ariaLabel={t('panel.agentConfig.customMode.label', { defaultValue: 'Custom Mode' })}
                value={customMode}
                onChange={(v) => {
                  const next = v as 'none' | 'conti' | 'review' | 'debug';
                  // §5.3 #28 (K) — 서버 전이를 즉시 미러: conti 진입 = rules 를 `CONTI_AGENT_RULES` 로 덮기, 이탈 = 비우기(자동 복원 ❌). Save 전에 편집기에서 보인다.
                  if (next === 'conti' && customMode !== 'conti') {
                    setRules(CONTI_AGENT_RULES);
                  } else if (customMode === 'conti' && next !== 'conti') {
                    // base.customMode === 'conti' (실제 저장된 콘티 상태) 면 서버처럼 비움.
                    // 그 외 (= 이번 편집 세션에서 잠깐 켰다 끄는 경우) 는 원래 사용자 룰 복원.
                    setRules(base.customMode === 'conti' ? '' : (base.rules ?? ''));
                  }
                  setCustomMode(next);
                }}
                options={[
                  { value: 'none', description: t('panel.agentConfig.customMode.none', { defaultValue: '(none)' }) },
                  { value: 'conti', description: t('panel.agentConfig.customMode.conti', { defaultValue: '콘티모드' }) },
                  { value: 'review', description: t('panel.agentConfig.customMode.reviewDisabled', { defaultValue: '리뷰모드 (coming soon)' }), disabled: true },
                  { value: 'debug', description: t('panel.agentConfig.customMode.debugDisabled', { defaultValue: '디버그모드 (coming soon)' }), disabled: true },
                ]}
              />
              {customMode === 'conti' && base.customMode !== 'conti' && (
                <p className="flex items-start gap-1.5 text-[12px] leading-tight text-amber-400/85">
                  <svg viewBox="0 0 24 24" className="mt-0.5 h-3 w-3 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                    <line x1="12" y1="9" x2="12" y2="13" />
                    <line x1="12" y1="17" x2="12.01" y2="17" />
                  </svg>
                  <span>
                    {t('panel.agentConfig.customMode.contiOverwriteWarn', {
                      defaultValue: '저장 시 에이전트 규칙이 콘티 전용 룰로 덮어쓰여집니다 (이전 규칙은 히스토리에 보관).',
                    })}
                  </span>
                </p>
              )}
              {customMode !== 'conti' && base.customMode === 'conti' && (
                <p className="flex items-start gap-1.5 text-[12px] leading-tight text-gray-400">
                  <svg viewBox="0 0 24 24" className="mt-0.5 h-3 w-3 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9" />
                    <line x1="12" y1="8" x2="12" y2="12" />
                    <line x1="12" y1="16" x2="12.01" y2="16" />
                  </svg>
                  <span>
                    {t('panel.agentConfig.customMode.contiOffNotice', {
                      defaultValue: '저장 시 콘티 룰이 비워집니다 (콘티 데이터는 유지). 이전 룰은 히스토리에서 직접 복원.',
                    })}
                  </span>
                </p>
              )}
              {customMode === 'review' || customMode === 'debug' ? (
                <p className="text-[12px] leading-tight text-amber-400/70">
                  {t('panel.agentConfig.customMode.placeholderHint', {
                    defaultValue: '이 모드는 아직 구현되지 않았습니다 — 저장은 되지만 동작은 비활성.',
                  })}
                </p>
              ) : null}
              {customMode === 'conti' && (
                <p className="text-[12px] leading-tight text-emerald-400/80">
                  {t('panel.agentConfig.customMode.contiHint', {
                    defaultValue: '저장 시 에이전트 옆에 콘티 버블이 자동 생성됩니다 (단일 클릭=히스토리, 더블 클릭=보드).',
                  })}
                </p>
              )}
            </div>
            )}
    </>
  );
}
