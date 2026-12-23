import { memo, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentAutoCompact, SessionAutoCompact } from '@vibisual/shared';
import { formatAutoCompactWindow } from '@vibisual/shared';
import { useBackdropDismiss } from '../../hooks/usePopupDismiss.js';
import { useIsNarrowViewport } from '../../hooks/useIsMobile.js';
import { LayerRoot } from '../Layout/LayerRoot.js';
import { ScrollFade } from '../ScrollFade.js';
import { placeModelSectionCard, type PopupAnchorRect } from '../Panel/modelSectionView.js';
import { AutoCompactCommonFields, AutoCompactOwnFields, AutoCompactSaveFailure } from './AutoCompactFields.js';
import { resolveAutoCompactNow, type AutoCompactNow } from './autoCompactView.js';
import {
  useClaudeAutoCompact, type AutoCompactChange, type AutoCompactSaveError, type ClaudeAutoCompactHandle,
} from './useClaudeAutoCompact.js';

const CARD_WIDTH = 340;

const HOLD_LABEL_KEYS = {
  turn: 'ide.statusBar.modelPendingTurn',
  background: 'ide.statusBar.modelPendingBackground',
} as const;

type Scope = 'common' | 'own';
const SCOPES: readonly Scope[] = ['common', 'own'];

/** §4 상태바 자동 압축 칸 (E) — 공통 설정과 이 에이전트만의 값을 고치는 카드. 누르는 즉시 저장한다. */
export function AutoCompactCard({ handle, now, canOwn, terminal, anchorRect, onClose }: {
  handle: ClaudeAutoCompactHandle;
  now: AutoCompactNow | null;
  /** 이 에이전트만의 값을 실을 수 있는가 — 훅으로 잡은 세션은 우리가 띄우지 않아 공통뿐이다. */
  canOwn: boolean;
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
  const [picked, setPicked] = useState<Scope | null>(null);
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
  // 따로 정한 에이전트는 그 갈피부터 보인다 — 공통이 열려 있으면 바꿔도 안 바뀌는 것처럼 보인다.
  const scope: Scope = !canOwn ? 'common' : picked ?? (loaded?.own !== undefined ? 'own' : 'common');
  const pickOwn = (own: AgentAutoCompact | undefined): void => { setPicked('own'); void apply({ own: own ?? null }); };
  const placement = narrow ? null : placeModelSectionCard(anchorRect, { w: window.innerWidth, h: window.innerHeight }, CARD_WIDTH);

  return (
    <LayerRoot
      modal={{ label: t('ide.statusBar.autoCompact.label') }}
      className={`fixed inset-0 z-dialog-over ${narrow ? 'flex items-end bg-black/60' : 'bg-black/20'}`}
      {...backdrop}
    >
      <div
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
                {now.startsAt !== null
                  ? t('ide.statusBar.autoCompact.now', {
                    startsAt: formatAutoCompactWindow(now.startsAt), window: formatAutoCompactWindow(now.window),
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
                {canOwn && (
                  <div className="flex gap-1 rounded bg-gray-950 p-0.5" role="group" aria-label={t('ide.statusBar.autoCompact.scope.label')}>
                    {SCOPES.map((s) => (
                      <button
                        key={s}
                        type="button"
                        aria-pressed={scope === s}
                        onClick={() => setPicked(s)}
                        className={`min-w-0 flex-1 rounded px-2 py-1 text-[12px] pointer-coarse:min-h-8 ${
                          scope === s ? 'bg-gray-700 text-gray-100' : 'text-gray-400 hover:text-gray-200'}`}
                      >
                        {t(`ide.statusBar.autoCompact.scope.${s}`)}
                      </button>
                    ))}
                  </div>
                )}
                {scope === 'own'
                  ? <AutoCompactOwnFields state={loaded} value={loaded.own} saving={saving} onPick={pickOwn} />
                  : <AutoCompactCommonFields state={loaded} saving={saving} onSave={(change) => { void apply(change); }} />}
                <p className="text-[12px] leading-relaxed text-gray-500">
                  {t(terminal ? 'ide.statusBar.autoCompact.applyTerminal' : 'ide.statusBar.autoCompact.applyNextTurn')}
                </p>
              </>
            )}
            {error && <AutoCompactSaveFailure error={error} />}
          </div>
        </ScrollFade>
      </div>
    </LayerRoot>
  );
}

/** §4 상태바 자동 압축 칸 (A) — CLI 가 실제로 접기 시작하는 문맥 크기. 누르면 위 카드가 칸 위에 뜬다. */
export const AutoCompactChip = memo(function AutoCompactChip({ agentId, model, measured, canOwn, terminal, refresh }: {
  agentId: string;
  model: string | undefined;
  measured: SessionAutoCompact | undefined;
  canOwn: boolean;
  terminal: boolean;
  /** 바뀔 때마다 설정을 다시 읽는다(세션 상태). */
  refresh: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const handle = useClaudeAutoCompact({ enabled: true, agentId, model, refresh });
  const [anchor, setAnchor] = useState<PopupAnchorRect | null>(null);
  const close = useCallback(() => setAnchor(null), []);
  const now = resolveAutoCompactNow(measured, handle.state);

  const off = now !== null && now.startsAt === null;
  const startsAt = now?.startsAt != null
    ? formatAutoCompactWindow(now.startsAt)
    : handle.state === null && model ? '…' : t('ide.statusBar.modelUnknown');
  const title = [
    off
      ? t('ide.statusBar.autoCompact.nowOff')
      : now
        ? t('ide.statusBar.autoCompact.tip', { startsAt, window: formatAutoCompactWindow(now.window) })
        : null,
    handle.state && handle.state !== 'failed' && handle.state.own !== undefined ? t('ide.statusBar.autoCompact.ownTip') : null,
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
        <span>{off ? t('ide.statusBar.autoCompact.off') : t('ide.statusBar.autoCompact.chip', { startsAt })}</span>
        {now?.next !== undefined && (
          <>
            <svg className="h-3 w-3 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12h14" />
              <path d="m12 5 7 7-7 7" />
            </svg>
            <span className="text-blue-300">{now.next === 'off' ? t('ide.statusBar.autoCompact.offShort') : formatAutoCompactWindow(now.next)}</span>
            <span>({t(HOLD_LABEL_KEYS[now.hold ?? 'turn'])})</span>
          </>
        )}
      </button>
      {anchor && <AutoCompactCard handle={handle} now={now} canOwn={canOwn} terminal={terminal} anchorRect={anchor} onClose={close} />}
    </>
  );
});
