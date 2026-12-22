import type { CommandId } from '@vibisual/shared';

import { bookmarkSlotName } from '../../hooks/useBookmarks.js';
import { COMMAND_CENTER_LANES } from '../CommandCenter/commandCenterModel.js';
import type { Translate } from './commandPaletteModel.js';

/** §5.4 #43 (E) — 숫자를 하나 더 고르는 명령의 두 번째 단계 한 줄. */
export interface DigitChoice {
  readonly digit: string;
  readonly name: string;
  readonly enabled: boolean;
}

function digitMeaning(id: CommandId, digit: string, t: Translate): string {
  if (id === 'bookmark.assign' || id === 'bookmark.jump') return bookmarkSlotName(digit) ?? '';
  if (id === 'board.lane') {
    const lane = COMMAND_CENTER_LANES[Number(digit) - 1];
    return lane ? t(`commandCenter.lane.${lane}`) : '';
  }
  return '';
}

export function digitChoices(id: CommandId, digits: readonly string[], t: Translate): DigitChoice[] {
  // 북마크의 `0` 은 10번 자리라 맨 뒤에 선다.
  const ordered = [...digits].sort((a, b) => (Number(a) || 10) - (Number(b) || 10));
  return ordered.map((digit) => {
    const meaning = digitMeaning(id, digit, t);
    const slot = digit === '0' ? '10' : digit;
    return { digit, name: meaning ? `${slot} · ${meaning}` : slot, enabled: id !== 'bookmark.jump' || meaning !== '' };
  });
}
