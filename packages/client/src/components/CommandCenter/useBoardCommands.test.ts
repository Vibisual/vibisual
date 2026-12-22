import { describe, expect, it } from 'vitest';
import { COMMAND_CENTER_LANES } from './commandCenterModel.js';
import { laneOfDigit } from './useBoardCommands.js';

describe('지휘통제실 숫자 키', () => {
  it('1 부터 차례로 분류 하나씩 — 숫자패드도 같다', () => {
    COMMAND_CENTER_LANES.forEach((lane, i) => {
      expect(laneOfDigit(`Digit${i + 1}`)).toBe(lane);
      expect(laneOfDigit(`Numpad${i + 1}`)).toBe(lane);
    });
  });

  it('분류가 없는 숫자와 다른 키는 아무 분류도 아니다', () => {
    expect(laneOfDigit('Digit0')).toBeNull();
    expect(laneOfDigit(`Digit${COMMAND_CENTER_LANES.length + 1}`)).toBeNull();
    expect(laneOfDigit('KeyA')).toBeNull();
  });
});
