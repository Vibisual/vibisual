import { requestNotify } from '../../../utils/apiRequest.js';
import { OPENING } from '../../../utils/appNotices.js';
import { HoverTip, InfoTip, API_BASE } from './agentConfigParts.js';
import type { Dispatch, SetStateAction } from 'react';
import type { TFunction } from 'i18next';

interface ProjectContextSectionProps {
  readonly setContextOpen: Dispatch<SetStateAction<boolean>>;
  readonly contextOpen: boolean;
  readonly t: TFunction<"translation", undefined>;
  readonly contextItems: { name: string; type: string; summary?: string; lines?: number; path?: string; }[];
}

/** 이 프로젝트가 에이전트에게 읽히는 파일 목록(읽기 전용). */
export function ProjectContextSection({ setContextOpen, contextOpen, t, contextItems }: ProjectContextSectionProps): React.JSX.Element {
  return (
    <>
            {/* Project Context (read-only) */}
            <div className="flex flex-col gap-1">
              <button
                type="button"
                onClick={() => setContextOpen((p) => !p)}
                className="flex items-center gap-1.5 text-xs font-medium text-gray-400 hover:text-gray-300"
              >
                <svg className={`h-3 w-3 transition-transform ${contextOpen ? 'rotate-90' : ''}`} viewBox="0 0 12 12" fill="currentColor">
                  <path d="M4 2l5 4-5 4V2z" />
                </svg>
                {t('panel.agentConfig.projectContext')}
                <InfoTip text={t('panel.agentConfig.fieldTips.projectContext')} />
                <span className="ml-auto text-[12px] text-gray-600">{t('panel.agentConfig.contextItems', { count: contextItems.length })}</span>
              </button>
              {contextOpen && (
                <div className="mt-1 flex flex-col gap-0.5 rounded border border-gray-700/50 bg-gray-800/50 p-2">
                  {contextItems.filter((i) => i.type === 'readable').map((item) => (
                    <div key={item.name} className="group/ctx flex flex-col gap-0.5 rounded px-2 py-1 hover:bg-gray-700/30">
                      <div className="flex items-center gap-1.5">
                        <svg className="h-3 w-3 flex-shrink-0 text-emerald-500" viewBox="0 0 16 16" fill="currentColor"><path d="M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1Zm3.3 5.7-4 4a.75.75 0 0 1-1.06 0l-2-2a.75.75 0 1 1 1.06-1.06L6.75 9.1l3.47-3.47a.75.75 0 1 1 1.06 1.06Z" /></svg>
                        <span className="text-[12px] font-medium text-gray-300">{item.name}</span>
                        {/* File open + Folder open buttons */}
                        {item.path && (
                          <span className="ml-auto flex items-center gap-1 opacity-0 transition-opacity group-hover/ctx:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
                            {item.lines != null && <span className="mr-1 text-[12px] text-gray-600">{item.lines}L</span>}
                            <HoverTip text={t('panel.fileEdit.openInEditor')} className="inline-flex">
                              <button type="button" aria-label={t('panel.fileEdit.openInEditor')} onClick={() => { void requestNotify(`${API_BASE}/api/open-context-path`, 'POST', { filePath: item.path, mode: 'file' }, OPENING); }} className="rounded p-0.5 text-gray-500 hover:bg-gray-700 hover:text-gray-300 pointer-coarse:p-2">
                                <svg className="h-3 w-3" viewBox="0 0 16 16" fill="currentColor"><path d="M2 1.75C2 .784 2.784 0 3.75 0h6.586c.464 0 .909.184 1.237.513l2.914 2.914c.329.328.513.773.513 1.237v9.586A1.75 1.75 0 0 1 13.25 16h-9.5A1.75 1.75 0 0 1 2 14.25Zm1.75-.25a.25.25 0 0 0-.25.25v12.5c0 .138.112.25.25.25h9.5a.25.25 0 0 0 .25-.25V6h-2.75A1.75 1.75 0 0 1 9 4.25V1.5Zm6.75.062V4.25c0 .138.112.25.25.25h2.688l-.011-.013-2.914-2.914-.013-.011Z" /></svg>
                              </button>
                            </HoverTip>
                            <HoverTip text={t('ide.streamRenderer.pathLink.menu.revealFile')} className="inline-flex">
                              <button type="button" aria-label={t('ide.streamRenderer.pathLink.menu.revealFile')} onClick={() => { void requestNotify(`${API_BASE}/api/open-context-path`, 'POST', { filePath: item.path, mode: 'folder' }, OPENING); }} className="rounded p-0.5 text-gray-500 hover:bg-gray-700 hover:text-gray-300 pointer-coarse:p-2">
                                <svg className="h-3 w-3" viewBox="0 0 16 16" fill="currentColor"><path d="M.513 1.513A1.75 1.75 0 0 1 1.75 1h3.5c.464 0 .909.184 1.237.513l1.414 1.414a.25.25 0 0 0 .177.073h5.672c.966 0 1.75.784 1.75 1.75v8.5A1.75 1.75 0 0 1 13.75 15H1.75A1.75 1.75 0 0 1 0 13.25V2.75c0-.464.184-.909.513-1.237Z" /></svg>
                              </button>
                            </HoverTip>
                          </span>
                        )}
                        {!item.path && item.lines != null && <span className="ml-auto text-[12px] text-gray-600">{item.lines}L</span>}
                      </div>
                      {item.summary && <span className="pl-[18px] text-[12px] leading-tight text-gray-500">{item.summary}</span>}
                    </div>
                  ))}
                  {contextItems.some((i) => i.type === 'not_accessible') && (
                    <div className="mt-1 border-t border-gray-700/30 pt-1">
                      <span className="px-2 text-[12px] font-medium text-gray-600">{t('panel.agentConfig.contextNotAccessible')}</span>
                      {contextItems.filter((i) => i.type === 'not_accessible').map((item) => (
                        <div key={item.name} className="flex flex-col gap-0.5 rounded px-2 py-1">
                          <div className="flex items-center gap-1.5">
                            <svg className="h-3 w-3 flex-shrink-0 text-gray-600" viewBox="0 0 16 16" fill="currentColor"><path d="M4 4a4 4 0 0 1 8 0v2h.25A1.75 1.75 0 0 1 14 7.75v5.5A1.75 1.75 0 0 1 12.25 15h-8.5A1.75 1.75 0 0 1 2 13.25v-5.5A1.75 1.75 0 0 1 3.75 6H4V4Zm6 0v2H6V4a2 2 0 1 1 4 0ZM8 10a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z" /></svg>
                            <span className="text-[12px] text-gray-500">{item.name}</span>
                          </div>
                          {item.summary && <span className="pl-[18px] text-[12px] leading-tight text-gray-600">{item.summary}</span>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
    </>
  );
}
