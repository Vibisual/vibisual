import { formatLocaleTime } from '../../../utils/localeTime.js';
import { LayerRoot } from '../../Layout/LayerRoot.js';
import { AutoEdgeSection } from './AutoEdgeSection.js';
import type { TFunction } from 'i18next';
import type { BackdropDismissHandlers } from '../../../hooks/usePopupDismiss.js';
import type { Dispatch, SetStateAction } from 'react';
import type { RulesHistoryEntry } from '@vibisual/shared';

interface RulesEditorProps {
  readonly showRulesEditor: boolean;
  readonly t: TFunction<"translation", undefined>;
  readonly rulesBackdrop: BackdropDismissHandlers<HTMLDivElement>;
  readonly setShowRulesEditor: Dispatch<SetStateAction<boolean>>;
  readonly rules: string;
  readonly setRules: Dispatch<SetStateAction<string>>;
  readonly setHistoryPreviewTs: Dispatch<SetStateAction<number | null>>;
  readonly agentId: string;
  readonly narrowViewport: boolean;
  readonly rulesHistoryOpen: boolean;
  readonly setRulesHistoryOpen: Dispatch<SetStateAction<boolean>>;
  readonly rulesHistory: RulesHistoryEntry[];
  readonly historyPreviewTs: number | null;
  readonly saveFailedNote: JSX.Element | null;
  readonly handleSaveRules: () => Promise<void>;
  readonly saving: boolean;
}

/** 에이전트 규칙을 크게 펼쳐 고치는 창과 지난 규칙 목록. */
export function RulesEditor({
  showRulesEditor, t, rulesBackdrop, setShowRulesEditor, rules, setRules, setHistoryPreviewTs, agentId, narrowViewport,
  rulesHistoryOpen, setRulesHistoryOpen, rulesHistory, historyPreviewTs, saveFailedNote, handleSaveRules, saving,
}: RulesEditorProps): React.JSX.Element {
  return (
    <>
      {/* Rules 편집기 오버레이 — 좌 본문 + 우 히스토리(§5.3 #28 (K)). */}
      {showRulesEditor && (
        <LayerRoot modal={{ label: t('panel.agentConfig.agentRules') }} className="fixed inset-0 z-dialog-over flex items-center justify-center bg-black/70" {...rulesBackdrop}>
          <div className="flex h-[82dvh] max-h-[92dvh] w-[960px] max-w-[94vw] flex-col rounded-lg border border-gray-700 bg-gray-900 shadow-2xl max-md:h-dvh max-md:max-h-dvh max-md:w-screen max-md:max-w-none max-md:rounded-none max-md:border-0">
            <div className="flex items-center justify-between border-b border-gray-700 px-4 py-3">
              <h3 className="text-sm font-bold text-gray-100">{t('panel.agentConfig.agentRules')}</h3>
              <button type="button" onClick={() => setShowRulesEditor(false)} aria-label={t('common.close')} className="flex h-6 w-6 items-center justify-center rounded text-gray-400 hover:bg-gray-800 hover:text-gray-200 pointer-coarse:h-10 pointer-coarse:w-10">
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              </button>
            </div>
            <div className="flex flex-1 overflow-hidden max-md:flex-col">
              {/* Left — 본문 편집 */}
              <div className="flex flex-1 flex-col overflow-hidden">
                <p className="px-4 pt-2 text-[12px] text-gray-600">{t('panel.agentConfig.rulesEditor.help', { defaultValue: 'Custom rules injected into the agent prompt on every run (Markdown)' })}</p>
                <textarea
                  aria-label={t('panel.agentConfig.agentRules')}
                  value={rules}
                  onChange={(e) => { setRules(e.target.value); setHistoryPreviewTs(null); }}
                  autoFocus
                  placeholder={t('panel.agentConfig.rulesEditor.placeholder')}
                  className="scrollbar-thin mx-4 mt-2 flex-1 resize-none rounded border border-gray-700 bg-gray-800 p-3 font-mono text-sm leading-relaxed text-gray-200 outline-none placeholder:text-gray-600 focus:border-blue-500"
                />
                <div className="mx-4 mt-2">
                  <AutoEdgeSection agentId={agentId} />
                </div>
              </div>
              {/* Right — Rules History 패널. 폰 폭에서는 옆 칸을 둘 자리가 없어 본문 **아래로** 쌓고 머리줄이
                  접기 손잡이가 된다(종전엔 통째로 숨겨, 콘티 해제 안내의 "히스토리에서 직접 복원"이 갈 곳이 없었다). */}
              <div className={`flex flex-col border-gray-700 bg-gray-950/40 ${narrowViewport ? `w-full border-t ${rulesHistoryOpen ? 'max-h-[45dvh]' : ''}` : 'w-[320px] border-l'}`}>
                {narrowViewport ? (
                  <button
                    type="button"
                    onClick={() => setRulesHistoryOpen((v) => !v)}
                    aria-expanded={rulesHistoryOpen}
                    className={`flex min-h-11 w-full shrink-0 items-center justify-between gap-2 px-3 py-2 text-left ${rulesHistoryOpen ? 'border-b border-gray-800' : ''}`}
                  >
                    <span className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wider text-gray-400">
                      <svg className={`h-3.5 w-3.5 transition-transform ${rulesHistoryOpen ? 'rotate-90' : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="m9 18 6-6-6-6" />
                      </svg>
                      {t('panel.agentConfig.rulesHistory.title', { defaultValue: 'History' })}
                    </span>
                    <span className="text-[12px] text-gray-600">{rulesHistory.length}/20</span>
                  </button>
                ) : (
                  <div className="flex items-center justify-between border-b border-gray-800 px-3 py-2">
                    <span className="text-[12px] font-semibold uppercase tracking-wider text-gray-400">
                      {t('panel.agentConfig.rulesHistory.title', { defaultValue: 'History' })}
                    </span>
                    <span className="text-[12px] text-gray-600">{rulesHistory.length}/20</span>
                  </div>
                )}
                {(!narrowViewport || rulesHistoryOpen) && (<>
                {rulesHistory.length === 0 ? (
                  <div className="flex flex-1 items-center justify-center px-4 text-center text-[12px] leading-snug text-gray-600 max-md:py-6">
                    {t('panel.agentConfig.rulesHistory.empty', { defaultValue: '히스토리 없음 — 룰을 변경하고 저장하면 직전 값이 여기에 쌓입니다.' })}
                  </div>
                ) : (
                  <ul className="scrollbar-thin flex flex-1 flex-col gap-1 overflow-y-auto px-2 py-2">
                    {[...rulesHistory].reverse().map((entry) => {
                      const isPreview = historyPreviewTs === entry.ts;
                      const labelCls =
                        entry.label === 'auto:conti-on'
                          ? 'bg-emerald-900/40 text-emerald-300 border-emerald-700/50'
                          : entry.label === 'auto:conti-off'
                            ? 'bg-amber-900/40 text-amber-300 border-amber-700/50'
                            : 'bg-gray-700/40 text-gray-300 border-gray-600/50';
                      const firstLine = entry.rules.split('\n').find((l) => l.trim()) ?? '(empty)';
                      return (
                        <li key={entry.ts}>
                          <button
                            type="button"
                            onClick={() => setHistoryPreviewTs(isPreview ? null : entry.ts)}
                            className={`flex w-full flex-col gap-1 rounded border px-2 py-1.5 text-left transition-colors ${
                              isPreview ? 'border-blue-500/60 bg-blue-900/20' : 'border-gray-700/60 bg-gray-800/40 hover:border-gray-500'
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              <span className={`rounded border px-1.5 py-0.5 font-mono text-[12px] ${labelCls}`}>{entry.label}</span>
                              <span className="ml-auto font-mono text-[12px] text-gray-500">
                                {formatLocaleTime(entry.ts, 'dateTime')}
                              </span>
                            </div>
                            <span className="truncate text-[12px] text-gray-400">{firstLine}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {historyPreviewTs !== null && (() => {
                  const entry = rulesHistory.find((e) => e.ts === historyPreviewTs);
                  if (!entry) return null;
                  return (
                    <div className="flex flex-col gap-2 border-t border-gray-800 bg-gray-900/60 p-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] font-semibold uppercase tracking-wider text-gray-500">
                          {t('panel.agentConfig.rulesHistory.preview', { defaultValue: 'Preview' })}
                        </span>
                        <button
                          type="button"
                          onClick={() => { setRules(entry.rules); setHistoryPreviewTs(null); }}
                          className="rounded border border-blue-700/60 bg-blue-900/30 px-2 py-0.5 text-[12px] font-medium text-blue-300 hover:bg-blue-900/50 pointer-coarse:min-h-8 pointer-coarse:px-3"
                          title={t('panel.agentConfig.rulesHistory.restoreTitle', { defaultValue: '텍스트영역에 로드 (저장 전까지 dirty)' })}
                        >
                          {t('panel.agentConfig.rulesHistory.restore', { defaultValue: '되돌리기' })}
                        </button>
                      </div>
                      <pre className="scrollbar-thin max-h-32 overflow-auto rounded border border-gray-700 bg-gray-950 p-2 font-mono text-[12px] leading-snug text-gray-300">
                        {entry.rules}
                      </pre>
                    </div>
                  );
                })()}
                </>)}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-700 px-4 py-3">
              {saveFailedNote}
              <button type="button" onClick={() => setShowRulesEditor(false)} className="rounded px-3 py-1.5 text-xs text-gray-400 hover:bg-gray-800 hover:text-gray-200">{t('panel.agentConfig.cancel')}</button>
              <button
                type="button"
                onClick={handleSaveRules}
                disabled={saving}
                className="rounded bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
              >{saving ? t('panel.agentConfig.saving') : t('panel.agentConfig.save')}</button>
            </div>
          </div>
        </LayerRoot>
      )}
    </>
  );
}
