import { useTranslation } from 'react-i18next';

/** §4 (CMD ⑫ A·I) — 터미널 위에 서는 안내 한 장. `confirmRestart` 만 셸이 살아 있다. */
export type TerminalOverlayState =
  | { kind: 'exited'; code: number }
  | { kind: 'detached' }
  | { kind: 'confirmRestart' };

interface TerminalOverlayProps {
  state: TerminalOverlayState;
  onRestart: () => void;
  onTakeBack: () => void;
  onDismiss: () => void;
}

const PRIMARY = 'rounded bg-teal-600 px-3 py-1.5 text-[12px] font-semibold text-white transition-colors hover:bg-teal-500 pointer-coarse:py-2.5';
const SECONDARY = 'rounded border border-gray-700 px-3 py-1.5 text-[12px] text-gray-300 transition-colors hover:bg-gray-800 pointer-coarse:py-2.5';

/** 바탕은 누름을 통과시킨다 — 끝난 셸의 마지막 출력을 굴리고 복사할 수 있어야 한다. */
export function TerminalOverlay({ state, onRestart, onTakeBack, onDismiss }: TerminalOverlayProps): React.JSX.Element {
  const { t } = useTranslation();
  const message = state.kind === 'exited'
    ? t('ide.terminal.exited', { code: state.code })
    : t(state.kind === 'detached' ? 'ide.terminal.detached' : 'ide.terminal.restartConfirm');
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-vb-terminal/40 p-4">
      <div role="status" className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-2 rounded-md border border-gray-700 bg-vb-terminal-panel/95 px-3 py-2 shadow-xl">
        <span className="min-w-0 max-w-prose text-[12px] text-gray-200">{message}</span>
        {state.kind === 'detached'
          ? <button type="button" onClick={onTakeBack} className={PRIMARY}>{t('ide.terminal.takeBack')}</button>
          : <button type="button" onClick={onRestart} className={PRIMARY}>{t('ide.terminal.restart')}</button>}
        {state.kind === 'confirmRestart' && (
          <button type="button" onClick={onDismiss} className={SECONDARY}>{t('common.cancel')}</button>
        )}
      </div>
    </div>
  );
}
