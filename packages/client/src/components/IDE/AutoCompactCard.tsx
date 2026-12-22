import { memo, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AutoCompactWindow, ClaudeAutoCompactState, SessionAutoCompact } from '@vibisual/shared';
import {
  CLI_AUTO_COMPACT_MIN_WINDOW, CLI_MODEL_AUTO_COMPACT_MIN_VERSION,
  autoCompactWindowChoices, formatAutoCompactWindow, parseAutoCompactInput,
} from '@vibisual/shared';
import { useBackdropDismiss } from '../../hooks/usePopupDismiss.js';
import { useIsNarrowViewport } from '../../hooks/useIsMobile.js';
import { LayerRoot } from '../Layout/LayerRoot.js';
import { ScrollFade } from '../ScrollFade.js';
import { placeModelSectionCard, type PopupAnchorRect } from '../Panel/modelSectionView.js';
import {
  autoCompactOverride, autoCompactWindowLabel, resolveAutoCompactNow, type AutoCompactNow,
} from './autoCompactView.js';
import {
  useClaudeAutoCompact, type AutoCompactChange, type AutoCompactSaveError, type ClaudeAutoCompactHandle,
} from './useClaudeAutoCompact.js';

const CARD_WIDTH = 340;

const HOLD_LABEL_KEYS = {
  turn: 'ide.statusBar.modelPendingTurn',
  background: 'ide.statusBar.modelPendingBackground',
} as const;

function Warning({ children }: { children: string }): React.JSX.Element {
  return (
    <p className="flex items-start gap-1.5 text-[12px] leading-relaxed text-amber-300/90">
      <svg className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 8v4" />
        <path d="M12 16h.01" />
      </svg>
      <span className="min-w-0">{children}</span>
    </p>
  );
}

function CustomWindowField({ state, disabled, onPick }: {
  state: ClaudeAutoCompactState;
  disabled: boolean;
  onPick: (window: AutoCompactWindow) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  // 정해진 단추에 없는 값이면 여기 채워 둔다 — 안 그러면 지금 무엇이 걸려 있는지 카드에 안 보인다.
  const listed = autoCompactWindowChoices(state.contextMax).includes(state.userWindow);
  const [text, setText] = useState(listed ? '' : autoCompactWindowLabel(state.userWindow, 'auto'));
  const [invalid, setInvalid] = useState(false);
  const apply = (): void => {
    const window = parseAutoCompactInput(text);
    if (window === undefined || (window !== 'auto' && window > state.contextMax)) { setInvalid(true); return; }
    onPick(window);
  };
  return (
    <div className="flex flex-col gap-1">
      <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); apply(); }}>
        <input
          type="text"
          value={text}
          onChange={(e) => { setText(e.target.value); setInvalid(false); }}
          disabled={disabled}
          aria-label={t('ide.statusBar.autoCompact.custom')}
          aria-invalid={invalid}
          placeholder={t('ide.statusBar.autoCompact.customPlaceholder', { example: state.contextMax >= 400_000 ? '350K' : '150K' })}
          className={`min-w-0 flex-1 rounded border bg-gray-950 px-2 py-1 text-[12px] text-gray-200 placeholder:text-gray-600 focus:outline-none disabled:opacity-50 pointer-coarse:min-h-8 ${
            invalid ? 'border-red-500/70' : 'border-gray-700 focus:border-blue-500'
          }`}
        />
        <button
          type="submit"
          disabled={disabled || text.trim() === ''}
          className="flex-shrink-0 rounded border border-gray-700 px-2 py-1 text-[12px] text-gray-300 transition-colors hover:bg-white/[0.04] disabled:opacity-50 pointer-coarse:min-h-8"
        >
          {t('ide.statusBar.autoCompact.customApply')}
        </button>
      </form>
      {invalid && (
        <p role="alert" className="text-[12px] text-red-400">
          {t('ide.statusBar.autoCompact.customInvalid', {
            min: formatAutoCompactWindow(CLI_AUTO_COMPACT_MIN_WINDOW), max: formatAutoCompactWindow(state.contextMax),
          })}
        </p>
      )}
    </div>
  );
}

/** §4 상태바 자동 압축 칸 (C) — Claude CLI 자신의 자동 압축 설정을 고치는 카드. 누르는 즉시 저장한다. */
export function AutoCompactCard({ handle, now, terminal, anchorRect, onClose }: {
  handle: ClaudeAutoCompactHandle;
  now: AutoCompactNow | null;
  /** 터미널에서 도는 세션인가 — 도는 CLI 를 우리가 갈아 끼울 수 없다. */
  terminal: boolean;
  anchorRect: PopupAnchorRect;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const narrow = useIsNarrowViewport();
  const backdrop = useBackdropDismiss(onClose);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<AutoCompactSaveError | null>(null);
  const { state, save } = handle;

  // 캡처 단계에서 끊는다 — 안 끊으면 뒤의 IDE 창까지 닫힌다.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const apply = async (change: AutoCompactChange): Promise<void> => {
    setSaving(true);
    setError(null);
    setError(await save(change));
    setSaving(false);
  };

  const loaded = state && state !== 'failed' ? state : null;
  const modelName = loaded?.model.replace(/^claude-/, '') ?? '';
  const windowOverride = loaded ? autoCompactOverride(loaded.windowFrom) : null;
  const enabledOverride = loaded ? autoCompactOverride(loaded.enabledFrom) : null;
  const windowLocked = saving || !loaded?.supported || !loaded.userEnabled;
  const autoLabel = t('ide.statusBar.autoCompact.auto');
  const placement = narrow ? null : placeModelSectionCard(anchorRect, { w: window.innerWidth, h: window.innerHeight }, CARD_WIDTH);

  return (
    <LayerRoot
      className={`fixed inset-0 z-dialog-over ${narrow ? 'flex items-end bg-black/60' : 'bg-black/20'}`}
      {...backdrop}
    >
      <div
        role="dialog"
        aria-label={t('ide.statusBar.autoCompact.label')}
        className={narrow
          ? 'flex max-h-[85dvh] w-screen flex-col rounded-t-lg border-t border-gray-700 bg-gray-900 shadow-2xl'
          : 'absolute flex flex-col rounded-lg border border-gray-700 bg-gray-900 shadow-2xl'}
        style={placement
          ? { left: placement.left, width: placement.width, top: placement.top, bottom: placement.bottom, maxHeight: placement.maxHeight }
          : undefined}
      >
        <div className="flex items-start justify-between gap-2 border-b border-gray-700 px-3 py-2.5">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h3 className="text-sm font-bold text-gray-100">{t('ide.statusBar.autoCompact.label')}</h3>
            {modelName && <span className="truncate text-[12px] text-gray-500">{modelName}</span>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-gray-400 hover:bg-gray-800 hover:text-gray-200 pointer-coarse:h-10 pointer-coarse:w-10"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
          </button>
        </div>

        <ScrollFade fill className="flex-1">
          <div className="flex flex-col gap-3 p-3">
            {now && (
              <p className="text-[12px] leading-relaxed text-gray-300">
                {now.enabled
                  ? t('ide.statusBar.autoCompact.now', {
                    startsAt: formatAutoCompactWindow(now.startsAt ?? now.window), window: formatAutoCompactWindow(now.window),
                  })
                  : t('ide.statusBar.autoCompact.nowOff')}
                {now.source === 'settings' && (
                  <span className="text-gray-500"> {t('ide.statusBar.autoCompact.fromSettings')}</span>
                )}
              </p>
            )}
            {!loaded && (
              <p className="text-[12px] text-gray-500">
                {t(state === 'failed' ? 'ide.statusBar.autoCompact.loadFailed' : 'ide.statusBar.autoCompact.loading')}
              </p>
            )}
            {loaded && (
              <>
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={loaded.userEnabled}
                    disabled={saving}
                    onClick={() => { void apply({ enabled: !loaded.userEnabled }); }}
                    className="flex w-full items-start gap-2.5 rounded px-1 py-1 text-left transition-colors hover:bg-gray-800/60 disabled:opacity-60"
                  >
                    <span
                      className={`mt-0.5 flex h-4 w-7 flex-shrink-0 items-center rounded-full transition-colors ${loaded.userEnabled ? 'bg-blue-600' : 'bg-gray-700'}`}
                      aria-hidden="true"
                    >
                      <span className={`h-3 w-3 rounded-full bg-white transition-transform ${loaded.userEnabled ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12px] font-medium text-gray-200">{t('ide.statusBar.autoCompact.enable')}</span>
                      <span className="mt-0.5 block text-[12px] leading-[1.45] text-gray-500">{t('ide.statusBar.autoCompact.enableHint')}</span>
                    </span>
                  </button>
                  {enabledOverride && (
                    <Warning>{t('ide.statusBar.autoCompact.overridden', { place: t(`ide.statusBar.autoCompact.place.${enabledOverride}`) })}</Warning>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-[12px] font-medium text-gray-200">{t('ide.statusBar.autoCompact.window')}</span>
                  <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={t('ide.statusBar.autoCompact.window')}>
                    {autoCompactWindowChoices(loaded.contextMax).map((choice) => (
                      <button
                        key={choice}
                        type="button"
                        role="radio"
                        aria-checked={loaded.userWindow === choice}
                        disabled={windowLocked}
                        onClick={() => { if (loaded.userWindow !== choice) void apply({ window: choice }); }}
                        className={`rounded border px-2 py-1 text-[12px] disabled:opacity-50 pointer-coarse:min-h-8 ${
                          loaded.userWindow === choice
                            ? 'border-blue-500 bg-blue-500/15 text-blue-200'
                            : 'border-gray-700 text-gray-300 hover:bg-white/[0.04]'}`}
                      >
                        {autoCompactWindowLabel(choice, autoLabel)}
                      </button>
                    ))}
                  </div>
                  <CustomWindowField
                    key={String(loaded.userWindow)}
                    state={loaded}
                    disabled={windowLocked}
                    onPick={(w) => { void apply({ window: w }); }}
                  />
                  {!loaded.supported && (
                    <Warning>
                      {t('ide.statusBar.autoCompact.unsupported', { version: loaded.cliVersion ?? '', min: CLI_MODEL_AUTO_COMPACT_MIN_VERSION })}
                    </Warning>
                  )}
                  {windowOverride && (
                    <Warning>{t('ide.statusBar.autoCompact.overridden', { place: t(`ide.statusBar.autoCompact.place.${windowOverride}`) })}</Warning>
                  )}
                  <p className="text-[12px] leading-relaxed text-gray-500">
                    {t('ide.statusBar.autoCompact.windowHint', { model: modelName })}{' '}
                    {t(terminal ? 'ide.statusBar.autoCompact.applyTerminal' : 'ide.statusBar.autoCompact.applyNextTurn')}
                  </p>
                </div>
              </>
            )}
            {error && (
              <p role="alert" className="text-[12px] leading-relaxed text-red-400">
                {t(error === 'settings-unreadable' ? 'ide.statusBar.autoCompact.errorUnreadable' : 'ide.statusBar.autoCompact.errorSave')}
              </p>
            )}
          </div>
        </ScrollFade>
      </div>
    </LayerRoot>
  );
}

/** §4 상태바 자동 압축 칸 (A) — CLI 가 실제로 쓰는 기준 창. 누르면 위 카드가 칸 위에 뜬다. */
export const AutoCompactChip = memo(function AutoCompactChip({ agentId, model, measured, terminal, refresh }: {
  agentId: string;
  model: string | undefined;
  measured: SessionAutoCompact | undefined;
  terminal: boolean;
  /** 바뀔 때마다 설정을 다시 읽는다(세션 상태). */
  refresh: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const handle = useClaudeAutoCompact({ enabled: true, agentId, model, refresh });
  const [anchor, setAnchor] = useState<PopupAnchorRect | null>(null);
  const close = useCallback(() => setAnchor(null), []);
  const now = resolveAutoCompactNow(measured, handle.state);

  const value = now ? formatAutoCompactWindow(now.window) : handle.state === null && model ? '…' : t('ide.statusBar.modelUnknown');
  const title = [
    now?.enabled === false
      ? t('ide.statusBar.autoCompact.nowOff')
      : now
        ? t('ide.statusBar.autoCompact.tip', { startsAt: formatAutoCompactWindow(now.startsAt ?? now.window) })
        : null,
    t('ide.statusBar.autoCompact.openTip'),
  ].filter((line): line is string => line !== null).join('\n');

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAnchor({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
        }}
        disabled={!model}
        aria-haspopup="dialog"
        aria-expanded={anchor !== null}
        title={title}
        className={`flex items-center gap-1 whitespace-nowrap rounded px-1 transition-colors enabled:hover:bg-white/[0.08] enabled:hover:text-gray-300 ${
          anchor ? 'bg-white/[0.08] text-gray-300' : 'text-gray-500'
        }`}
      >
        <span>{now?.enabled === false ? t('ide.statusBar.autoCompact.off') : t('ide.statusBar.autoCompact.chip', { window: value })}</span>
        {now?.next !== undefined && (
          <>
            <svg className="h-3 w-3 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12h14" />
              <path d="m12 5 7 7-7 7" />
            </svg>
            <span className="text-blue-300">{autoCompactWindowLabel(now.next, t('ide.statusBar.autoCompact.auto'))}</span>
            <span>({t(HOLD_LABEL_KEYS[now.hold ?? 'turn'])})</span>
          </>
        )}
      </button>
      {anchor && <AutoCompactCard handle={handle} now={now} terminal={terminal} anchorRect={anchor} onClose={close} />}
    </>
  );
});
