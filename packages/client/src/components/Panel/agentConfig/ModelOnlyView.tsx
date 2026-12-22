import { ScrollFade } from '../../ScrollFade.js';
import { HoverTip } from './agentConfigParts.js';
import type { TFunction } from 'i18next';
import type { Dispatch, SetStateAction } from 'react';

interface ModelOnlyViewProps {
  readonly t: TFunction<"translation", undefined>;
  readonly isLocal: boolean;
  readonly sourcesTip: string;
  readonly modelListChecking: boolean;
  readonly checkedAgo: string | null;
  readonly sourceLabels: string[];
  readonly recheckModelList: (force?: boolean) => Promise<void>;
  readonly onClose: () => void;
  readonly localModelBlock: JSX.Element | null;
  readonly codexModelBlock: JSX.Element | null;
  readonly claudeModelBlock: JSX.Element | null;
  readonly isProviderAgent: boolean;
  readonly effortField: JSX.Element;
  readonly thinkingToggle: JSX.Element;
  readonly applyNote: string | null;
  readonly setView: Dispatch<SetStateAction<"model" | "full">>;
  readonly saveFailedNote: JSX.Element | null;
  readonly handleSave: () => Promise<void>;
  readonly saving: boolean;
}

/** 상태바에서 연 작은 창 — 모델과 강도만 고른다. */
export function ModelOnlyView({
  t, isLocal, sourcesTip, modelListChecking, checkedAgo, sourceLabels, recheckModelList, onClose, localModelBlock,
  codexModelBlock, claudeModelBlock, isProviderAgent, effortField, thinkingToggle, applyNote, setView, saveFailedNote,
  handleSave, saving,
}: ModelOnlyViewProps): React.JSX.Element {
  return (
    <>
          {/* Header — 이름 한 줄 + 목록을 언제 어디서 확인했는가 */}
          <div className="flex items-start justify-between gap-2 border-b border-gray-700 px-3 py-2.5">
            <div className="flex min-w-0 flex-col gap-0.5">
              <h3 className="text-sm font-bold text-gray-100">{t('panel.agentConfig.model.label')}</h3>
              {/* 로컬은 목록이 디스크에 있다 — 확인 줄 대신 모델 칸의 [바꾸기]가 설치 창으로 보낸다. */}
              {!isLocal && (
                <div className="flex min-w-0 items-center gap-1 text-[12px] text-gray-500">
                  <HoverTip text={sourcesTip} className="flex min-w-0 cursor-help items-center gap-1">
                    <span className="truncate">
                      {modelListChecking
                        ? t('panel.agentConfig.modelSection.listChecking')
                        : checkedAgo
                          ? t('panel.agentConfig.modelSection.listChecked', { ago: checkedAgo })
                          : t('panel.agentConfig.modelSection.listNotChecked')}
                    </span>
                    {sourceLabels.length > 0 && (
                      <span className="truncate text-gray-600">· {sourceLabels.join(' · ')}</span>
                    )}
                  </HoverTip>
                  <button
                    type="button"
                    onClick={() => { void recheckModelList(); }}
                    disabled={modelListChecking}
                    title={t('panel.agentConfig.modelSection.recheckTip')}
                    aria-label={t('panel.agentConfig.modelSection.recheckTip')}
                    className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-gray-500 transition-colors hover:bg-gray-800 hover:text-gray-300 disabled:cursor-default disabled:opacity-60 pointer-coarse:h-8 pointer-coarse:w-8"
                  >
                    <svg
                      className={`h-3.5 w-3.5 ${modelListChecking ? 'animate-spin' : ''}`}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                      <path d="M21 3v5h-5" />
                    </svg>
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-gray-400 hover:bg-gray-800 hover:text-gray-200 pointer-coarse:h-10 pointer-coarse:w-10"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
            </button>
          </div>

          {/* Body — 전체 보기와 **같은 조각**. 순서도 전체 보기와 같다(모델 → 강도 → 확장 사고). */}
          <ScrollFade fill className="flex-1">
            <div className="flex flex-col gap-3 p-3">
              {localModelBlock}
              {codexModelBlock}
              {claudeModelBlock}
              {!isProviderAgent && effortField}
              {!isProviderAgent && thinkingToggle}
              {applyNote && <p className="text-[12px] leading-relaxed text-gray-500">{applyNote}</p>}
            </div>
          </ScrollFade>

          {/* Footer — [전체 설정]은 닫지 않고 넓힌다(고치던 값이 그대로 남는다). 저장은 전체 보기와 같은 창구다. */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-700 px-3 py-2.5">
            <HoverTip
              text={t('panel.agentConfig.modelSection.fullSettingsTip', { agentSettings: t('panel.agentConfig.title') })}
              className="inline-flex"
            >
              <button
                type="button"
                onClick={() => setView('full')}
                className="flex items-center gap-1.5 rounded px-2 py-1.5 text-xs text-gray-400 transition-colors hover:bg-gray-800 hover:text-gray-200"
              >
                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 7h-9" />
                  <path d="M14 17H5" />
                  <circle cx="17" cy="17" r="3" />
                  <circle cx="7" cy="7" r="3" />
                </svg>
                {t('panel.agentConfig.modelSection.fullSettings')}
              </button>
            </HoverTip>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {saveFailedNote}
              <button type="button" onClick={onClose} className="rounded px-3 py-1.5 text-xs text-gray-400 hover:bg-gray-800 hover:text-gray-200">{t('panel.agentConfig.cancel')}</button>
              <button type="button" onClick={handleSave} disabled={saving} className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50">{saving ? t('panel.agentConfig.saving') : t('panel.agentConfig.save')}</button>
            </div>
          </div>
    </>
  );
}
