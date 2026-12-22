import { useEffect } from 'react';
import { keyTokenFromCode } from '@vibisual/shared';
import { useCommand } from '../../hooks/useCommand.js';
import { COMMAND_CENTER_LANES, type CommandCenterLane } from './commandCenterModel.js';

/** §5.12 (H) 지휘통제실 단축키 — 어떤 키인지는 `COMMANDS` 표(`board` 범위)가 정한다. 목록의 ↑↓·Enter·Esc 는 보드가 직접 받는다. */
export interface BoardCommandActions {
  readonly focusSearch: (selectAll: boolean) => void;
  readonly move: (delta: 1 | -1) => void;
  readonly focusReply: () => void;
  readonly toggleLane: (lane: CommandCenterLane | null) => void;
}

/** 누른 숫자 → 분류. `1` 이 첫 분류다. */
export function laneOfDigit(code: string): CommandCenterLane | null {
  const digit = Number(keyTokenFromCode(code) ?? Number.NaN);
  return Number.isInteger(digit) ? COMMAND_CENTER_LANES[digit - 1] ?? null : null;
}

export function useBoardCommands(actions: BoardCommandActions): void {
  // 창 전체가 판이라 초점이 없을 때(문서 몸)도 보드 범위여야 한다.
  useEffect(() => {
    document.body.dataset.shortcutScope = 'board';
    return () => { delete document.body.dataset.shortcutScope; };
  }, []);

  useCommand('board.search', () => { actions.focusSearch(true); });
  useCommand('board.searchAlt', () => { actions.focusSearch(false); });
  useCommand('board.next', () => { actions.move(1); });
  useCommand('board.prev', () => { actions.move(-1); });
  useCommand('board.reply', (e) => {
    if (e.repeat) return false;
    actions.focusReply();
    return true;
  });
  useCommand('board.lane', (e) => {
    const lane = laneOfDigit(e.code);
    if (!lane) return false;
    actions.toggleLane(lane);
    return true;
  });
  useCommand('board.allLanes', () => { actions.toggleLane(null); });
}
