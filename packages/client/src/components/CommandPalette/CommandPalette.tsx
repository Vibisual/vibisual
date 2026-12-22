import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { COMMAND_IDS, type CommandId } from '@vibisual/shared';

import { useBackdropDismiss } from '../../hooks/usePopupDismiss.js';
import { useBoxTier } from '../../hooks/useBoxTier.js';
import { isCommandRunnable, runCommand } from '../../hooks/useCommand.js';
import { useCommandPaletteStore } from '../../stores/commandPalette.js';
import { useKeymapStore } from '../../stores/keymap.js';
import { searchKey } from '../../utils/searchKey.js';
import { LayerRoot } from '../Layout/LayerRoot.js';
import { PalettePanel } from '../Palette/PalettePanel.js';
import { rankEntries } from '../Palette/paletteModel.js';
import type { PaletteRowView } from '../Palette/PaletteRow.js';
import { commandLines, headingOf, PALETTE_GROUPS, type CommandLine } from './commandPaletteModel.js';
import { placeLines, type PaletteShell, type PlaceLine } from './paletteDestinations.js';
import { digitChoices } from './paletteDigits.js';
import { PaletteIcon } from './paletteIcons.js';

const isCommandLine = (line: CommandLine | PlaceLine): line is CommandLine => 'command' in line;

/** §5.4 #43 — 명령 찾기 판. 쓸 수 있는지는 열 때 한 번 찍는다 — 열린 동안 등록이 오가도 목록이 흔들리지 않게. */
export function CommandPalette({ shell }: { shell: PaletteShell }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { origin, recent, close, noteRun, setIdleName } = useCommandPaletteStore.getState();
  const resolved = useKeymapStore((s) => s.resolved);
  const [query, setQuery] = useState('');
  const [step, setStep] = useState<CommandLine | null>(null);
  const [runnable] = useState<ReadonlySet<CommandId>>(() => new Set(COMMAND_IDS.filter((id) => isCommandRunnable(id, origin))));
  const rootRef = useRef<HTMLDivElement>(null);
  useBoxTier(rootRef);
  const backdrop = useBackdropDismiss(close);

  const lines = useMemo<Array<CommandLine | PlaceLine>>(() => {
    const tEn = typeof i18n?.getFixedT === 'function' ? i18n.getFixedT('en') : t;
    return [...commandLines({ t, tEn, runnable, resolved }), ...placeLines(shell, t, tEn)];
  }, [t, i18n, runnable, resolved, shell]);
  const ranked = useMemo(() => rankEntries(lines, query, { recent, groupOrder: PALETTE_GROUPS, enabledFirst: true }), [lines, query, recent]);
  const choices = step?.digits
    ? digitChoices(step.command, step.digits, t).filter((c) => searchKey(c.name).includes(searchKey(query)))
    : [];

  const run = (line: CommandLine | PlaceLine, digit?: string): void => {
    noteRun(line.id);
    close();
    // 판이 떨어지고 초점이 원래 자리로 돌아간 다음에 부른다 — 먼저 부르면 명령이 옮긴 초점을 판이 도로 뺏는다.
    window.setTimeout(() => {
      if (!isCommandLine(line)) { line.open(); return; }
      if (!runCommand(line.command, { origin, ...(digit !== undefined ? { digit } : {}) })) setIdleName(line.name);
    }, 0);
  };
  const runAt = (i: number): void => {
    if (step) {
      const choice = choices[i];
      if (choice?.enabled) run(step, choice.digit);
      return;
    }
    const line = ranked[i];
    if (!line?.enabled) return;
    if (isCommandLine(line) && line.digits) { setStep(line); setQuery(''); return; }
    run(line);
  };

  const searching = query.trim() !== '';
  const rows: PaletteRowView[] = step
    ? choices.map((c) => ({ id: c.digit, icon: null, name: c.name, enabled: c.enabled }))
    : ranked.map((line, i) => {
      const heading = headingOf(ranked, i, searching);
      return {
        id: line.id, icon: <PaletteIcon name={line.icon} />, name: line.name, detail: line.detail, keys: line.keys || null, enabled: line.enabled,
        currentLabel: line.current ? t('common.palette.current') : undefined, more: line.digits !== null,
        heading: heading ? t(`common.palette.group.${heading}`) : null,
      };
    });

  return (
    <LayerRoot ref={rootRef} data-shortcut-scope="dialog" {...backdrop}
      className="fixed inset-0 z-overlay flex items-start justify-center bg-black/50 p-3 pt-[12vh] [--palette-accent:#60a5fa] box-narrow:p-2 box-narrow:pt-2">
      <PalettePanel rows={rows} query={query} onQuery={setQuery} step={step?.name ?? null}
        onBack={() => { setStep(null); setQuery(''); }} onRun={runAt} onClose={close}
        texts={{
          title: t('common.palette.title'),
          placeholder: t('common.palette.placeholder'),
          back: t('common.palette.back'),
          empty: (q) => t('common.palette.empty', { query: q }),
          nothing: t('common.palette.nothing'),
          footer: (keys) => t('common.palette.footer', keys),
        }} />
    </LayerRoot>
  );
}
