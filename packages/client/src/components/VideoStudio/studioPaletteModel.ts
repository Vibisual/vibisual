import { STUDIO_COMMANDS, commandCombo } from './studioCommands.js';
import { searchKey } from '../../utils/searchKey.js';
import { rankEntries, type PaletteEntry, type Ranked } from '../Palette/paletteModel.js';
import type { StudioCommand, StudioCommandContext, StudioCommandGroup, Translate } from './studioCommandTypes.js';
import type { StudioIconName } from './studioIcons.js';

/**
 * §5.13 (V) 37-22 — 스튜디오 팔레트의 줄 만들기와 묶음 순서. 검색·순서·키 판단은 앱의 명령 찾기와 한 벌이다(`Palette/paletteModel.ts`).
 */

/** 빈 검색일 때 묶음이 서는 순서(키 판정 순서인 표 순서와 다르다). */
export const PALETTE_GROUP_ORDER: readonly StudioCommandGroup[] = ['playback', 'edit', 'mode', 'view', 'panel', 'doc', 'export'];

export interface PaletteRow extends PaletteEntry {
  readonly group: StudioCommandGroup;
  readonly icon: StudioIconName;
  readonly name: string;
  readonly detail: string;
  /** `shortcutLabel()` 에 넘길 표기. */
  readonly combo: string | null;
  readonly checked: boolean;
  readonly hasChoices: boolean;
}

export interface PaletteLabels {
  readonly t: Translate;
  /** 영문 고정 번역(한글 화면에서 영문 낱말로도 찾게). */
  readonly tEn: Translate;
  /** 단축키 표시(`shortcutLabel`). */
  readonly shortcut: (combo: string) => string;
}

const groupKey = (group: StudioCommandGroup): string => `panel.videoStudio.palette.group.${group}`;

function nameKeyOf(command: StudioCommand, c: StudioCommandContext): string {
  return typeof command.name === 'function' ? command.name(c) : command.name;
}

/** 지금 세울 명령들 → 줄. `shown` 이 거짓인 명령은 빠지고, `enabled` 가 거짓이면 흐린 줄이 된다. */
export function paletteRows(c: StudioCommandContext, labels: PaletteLabels, table: readonly StudioCommand[] = STUDIO_COMMANDS): PaletteRow[] {
  const rows: PaletteRow[] = [];
  table.forEach((command, order) => {
    if (command.shown && !command.shown(c)) return;
    const key = nameKeyOf(command, c);
    const combo = commandCombo(command);
    const name = labels.t(key);
    const detail = labels.t(command.detail);
    const words = [name, detail, labels.t(groupKey(command.group)), labels.tEn(key), labels.tEn(command.detail), labels.tEn(groupKey(command.group))];
    if (combo) words.push(combo, labels.shortcut(combo));
    rows.push({
      id: command.id, group: command.group, icon: command.icon, name, detail, combo,
      enabled: command.enabled?.(c) ?? true, checked: command.checked?.(c) ?? false, hasChoices: command.choices !== undefined,
      order, haystack: searchKey(words.join(' ')), nameKey: searchKey(`${name} ${labels.tEn(key)}`),
    });
  });
  return rows;
}

export type RankedRow = Ranked<PaletteRow>;

/** 흐린 줄도 제 자리에 선다 — 스튜디오는 손잡이가 화면에 있어 순서가 곧 위치 기억이다. */
export function rankPaletteRows(rows: readonly PaletteRow[], query: string, recent: readonly string[]): RankedRow[] {
  return rankEntries(rows, query, { recent, groupOrder: PALETTE_GROUP_ORDER });
}
