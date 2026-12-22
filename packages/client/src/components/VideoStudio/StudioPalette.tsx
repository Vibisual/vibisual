import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackdropDismiss } from '../../hooks/usePopupDismiss.js';
import { shortcutLabel } from '../../utils/platform.js';
import { PalettePanel } from '../Palette/PalettePanel.js';
import type { PaletteRowView } from '../Palette/PaletteRow.js';
import { studioCommand } from './studioCommands.js';
import { isCommandKey } from './studioCommandKeys.js';
import type { StudioCommandContext } from './studioCommandTypes.js';
import { paletteRows, rankPaletteRows, type RankedRow } from './studioPaletteModel.js';
import { StudioIcon } from './studioIcons.js';

/**
 * §5.13 (V) 37-22 — 명령 팔레트(검색 입구 — 새 손잡이가 아니다). 스튜디오 뿌리 안에 덮이는 판이라 `box-*` 등급이 닿는다.
 * 검색 칸·목록·키는 앱의 명령 찾기와 한 벌이다(`Palette/PalettePanel`, §5.4 #43 (G)) — 여기는 스튜디오의 줄만 만든다.
 */
export interface StudioPaletteProps {
  readonly context: StudioCommandContext;
  /** 이 창에서 최근 실행한 명령 id(최근 것 먼저). */
  readonly recent: readonly string[];
  /** 명령 실행(팔레트를 닫는 것은 받는 쪽 몫). 2단계면 고른 항목 id 를 `arg` 로. */
  readonly onRun: (id: string, arg?: string) => void;
  readonly onClose: () => void;
}

export function StudioPalette(p: StudioPaletteProps): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState('');
  const [step, setStep] = useState<string | null>(null);
  const hostRef = useRef<HTMLElement | null>(null);
  const backdrop = useBackdropDismiss(p.onClose);

  const tEn = useMemo(() => (typeof i18n?.getFixedT === 'function' ? i18n.getFixedT('en') : t), [i18n, t]);
  const stepCommand = step ? studioCommand(step) : undefined;
  const commands: RankedRow[] = step ? [] : rankPaletteRows(paletteRows(p.context, { t, tEn, shortcut: shortcutLabel }), query, p.recent);
  const choices = stepCommand?.choices ? stepCommand.choices(p.context, t, query) : [];
  const stepName = stepCommand ? t(typeof stepCommand.name === 'function' ? stepCommand.name(p.context) : stepCommand.name) : '';

  const headingAt = (i: number): string | null => {
    const row = commands[i] as RankedRow;
    const prev = commands[i - 1];
    if (query.trim() !== '') return null;
    if (row.recent) return i === 0 ? t('panel.videoStudio.header.recent') : null;
    return !prev || prev.recent || prev.group !== row.group ? t(`panel.videoStudio.palette.group.${row.group}`) : null;
  };
  const rows: PaletteRowView[] = step
    ? choices.map((ch) => ({
      id: ch.id, icon: null, name: ch.label, hint: ch.hint, keys: ch.combo ? shortcutLabel(ch.combo) : null, enabled: !ch.disabled,
      currentLabel: ch.active ? t('panel.videoStudio.palette.current') : undefined,
    }))
    : commands.map((row, i) => ({
      id: row.id, icon: <StudioIcon name={row.icon} className="h-4 w-4" />, name: row.name, detail: row.detail, keys: row.combo ? shortcutLabel(row.combo) : null,
      enabled: row.enabled, checkedLabel: row.checked ? t('panel.videoStudio.palette.on') : undefined, more: row.hasChoices, heading: headingAt(i),
    }));

  const runAt = (i: number): void => {
    if (step) {
      const choice = choices[i];
      if (choice && !choice.disabled) p.onRun(step, choice.id);
      return;
    }
    const row = commands[i];
    if (!row || !row.enabled) return;
    if (row.hasChoices) {
      studioCommand(row.id)?.prepare?.(p.context);
      setStep(row.id);
      setQuery('');
      return;
    }
    p.onRun(row.id);
  };

  return (
    // 닫힌 뒤에도 스튜디오 단축키가 바로 먹게 — 돌아갈 초점이 없으면 스튜디오 뿌리(이 판의 부모)로.
    <div ref={(el) => { hostRef.current = el?.parentElement ?? hostRef.current; }} {...backdrop}
      className="absolute inset-0 z-50 flex items-start justify-center bg-black/40 p-3 pt-[12vh] [--palette-accent:var(--vs-accent)] box-narrow:p-2 box-narrow:pt-2">
      <PalettePanel rows={rows} query={query} onQuery={setQuery} step={step ? stepName : null}
        onBack={() => { setStep(null); setQuery(''); }} onRun={runAt} onClose={p.onClose}
        isToggleKey={(e) => isCommandKey(e, studioCommand('palette'))} fallbackFocus={hostRef}
        texts={{
          title: t('panel.videoStudio.palette.title'),
          placeholder: t('panel.videoStudio.palette.placeholder'),
          back: t('panel.videoStudio.palette.back'),
          empty: (q) => t('panel.videoStudio.palette.empty', { query: q }),
          nothing: t('panel.videoStudio.palette.nothing'),
          footer: (keys) => t('panel.videoStudio.palette.footer', keys),
        }} />
    </div>
  );
}
