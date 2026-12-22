import { useEffect, useRef, useState, type ComponentType } from 'react';
import { releasesPageUrl } from '@vibisual/shared';
import { useTranslation } from 'react-i18next';
import { useBackdropDismiss } from '../../hooks/usePopupDismiss.js';
import { ScrollFade } from '../ScrollFade.js';
import { LayerRoot } from './LayerRoot.js';

type NotesRenderer = ComponentType<{ text: string }>;

/** 글을 그리는 부품은 열 때만 받는다. 못 받으면 원문 글자를 그대로 보인다 — 단추를 눌렀는데 빈 창이 뜨지 않게. */
function PlainNotes({ text }: { text: string }): React.JSX.Element {
  return <p className="whitespace-pre-wrap text-sm leading-relaxed text-gray-200">{text}</p>;
}

/** §4 — 업데이트의 [바뀐 점] 창. 밖에서 온 글이라 메모 앱 렌더러로만 그린다(HTML 은 글자 그대로, 그림은 부르지 않고, 링크는 눌리지 않는다). */
export function ReleaseNotesDialog({ version, text, onClose }: {
  version: string;
  text: string;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const backdrop = useBackdropDismiss(onClose);
  const panelRef = useRef<HTMLDivElement>(null);
  const [Notes, setNotes] = useState<NotesRenderer | null>(null);

  useEffect(() => {
    let alive = true;
    void import('../../apps/MemoMarkdown.js').then(
      (m) => { if (alive) setNotes(() => m.MemoMarkdown); },
      () => { if (alive) setNotes(() => PlainNotes); },
    );
    return () => { alive = false; };
  }, []);

  // 캡처 단계에서 끊는다 — 안 끊으면 뒤의 IDE 창까지 닫힌다.
  useEffect(() => {
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <LayerRoot className="fixed inset-0 z-dialog flex items-center justify-center bg-black/60 p-4" {...backdrop}>
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="release-notes-title"
        className="flex max-h-[min(40rem,calc(100dvh-6rem))] w-full max-w-2xl flex-col rounded-lg border border-gray-700 bg-gray-900 shadow-2xl outline-none"
      >
        <h2 id="release-notes-title" className="shrink-0 truncate border-b border-gray-800 px-4 py-3 text-sm font-semibold text-gray-100">
          {t('header.update.whatsNewTitle', { version })}
        </h2>
        <ScrollFade fill className="relative flex-1">
          <div className="min-h-24 select-text break-words px-4 py-3">{Notes ? <Notes text={text} /> : null}</div>
        </ScrollFade>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-gray-800 px-4 py-3">
          <button
            type="button"
            onClick={() => window.open(releasesPageUrl(version), '_blank', 'noopener,noreferrer')}
            className="rounded border border-gray-700 px-4 py-1.5 text-xs font-semibold text-gray-300 transition-colors hover:bg-gray-800"
          >
            {t('header.update.viewOnGitHub')}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-500"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </LayerRoot>
  );
}
