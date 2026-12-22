import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { useCommand } from '../../hooks/useCommand.js';
import { useCommandPaletteStore } from '../../stores/commandPalette.js';
import { CommandPalette } from './CommandPalette.js';
import { paletteShellOf } from './paletteDestinations.js';

/** 할 일이 없던 명령의 안내가 사라지기까지(ms) — 캔버스 토스트와 같다. */
const IDLE_NOTICE_MS = 2_200;

/** §5.4 #43 — 창마다 하나. 여는 키를 듣고 판을 그린다(`ShortcutsHost` 가 싣는다). */
export function CommandPaletteHost(): React.JSX.Element | null {
  const { t } = useTranslation();
  const open = useCommandPaletteStore((s) => s.open);
  const idleName = useCommandPaletteStore((s) => s.idleName);
  const [shell] = useState(() => paletteShellOf(typeof window === 'undefined' ? '' : window.location.hash));

  useCommand('global.commandPalette', () => {
    const { open: isOpen, close, openPalette } = useCommandPaletteStore.getState();
    if (isOpen) { close(); return; }
    openPalette(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  }, { enabled: shell !== 'none' });
  // 같은 층의 단축키 판과 겹쳐 서지 않게 먼저 비켜서고, 키는 그 판에 넘긴다.
  useCommand('global.shortcutOverlay', () => { useCommandPaletteStore.getState().close(); return false; }, { enabled: open });

  useEffect(() => {
    if (idleName === null) return undefined;
    const timer = window.setTimeout(() => useCommandPaletteStore.getState().setIdleName(null), IDLE_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [idleName]);

  return (
    <>
      {open ? <CommandPalette shell={shell} /> : null}
      {idleName !== null ? createPortal(
        <div role="status" className="pointer-events-none fixed bottom-6 left-1/2 z-toast max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-md border border-gray-700 bg-gray-900/95 px-3 py-2 text-[13px] text-gray-200 shadow-2xl">
          {t('common.palette.nothingToDo', { name: idleName })}
        </div>,
        document.body,
      ) : null}
    </>
  );
}
