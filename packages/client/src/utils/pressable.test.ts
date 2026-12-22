import { describe, expect, it, vi } from 'vitest';
import { pressable } from './pressable.js';

type KeyEvent = React.KeyboardEvent<HTMLElement>;

function press(onPress: () => void, init: Partial<KeyEvent> & { inner?: boolean; composing?: boolean }): { handled: boolean } {
  const row = {} as HTMLElement;
  let handled = false;
  const { inner = false, composing = false, ...keys } = init;
  const props = pressable(onPress);
  props.onKeyDown?.({
    ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false,
    ...keys,
    currentTarget: row,
    target: inner ? ({} as HTMLElement) : row,
    nativeEvent: { isComposing: composing, keyCode: 0, target: null },
    preventDefault: () => { handled = true; },
    stopPropagation: () => undefined,
  } as unknown as KeyEvent);
  return { handled };
}

describe('pressable', () => {
  it('누를 일이 없으면 Tab 순서에 끼지 않는다', () => {
    expect(pressable(undefined)).toEqual({});
  });

  it('누를 일이 있으면 버튼으로 읽히고 초점을 받는다', () => {
    expect(pressable(() => undefined)).toMatchObject({ role: 'button', tabIndex: 0 });
  });

  it.each(['Enter', ' '])('%j 로 누르고, 목록이 스크롤되지 않게 기본 동작을 막는다', (key) => {
    const onPress = vi.fn();
    expect(press(onPress, { key }).handled).toBe(true);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('누르고 있어도 한 번만 눌린다', () => {
    const onPress = vi.fn();
    expect(press(onPress, { key: 'Enter', repeat: true }).handled).toBe(true);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('줄 안의 버튼에서 누른 키는 그 버튼의 것이다', () => {
    const onPress = vi.fn();
    expect(press(onPress, { key: 'Enter', inner: true }).handled).toBe(false);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('조합 중이거나 다른 키와 함께 누르면 지나간다', () => {
    const onPress = vi.fn();
    expect(press(onPress, { key: 'Enter', composing: true }).handled).toBe(false);
    for (const mod of ['ctrlKey', 'metaKey', 'altKey'] as const) expect(press(onPress, { key: 'Enter', [mod]: true }).handled).toBe(false);
    expect(press(onPress, { key: 'a' }).handled).toBe(false);
    expect(onPress).not.toHaveBeenCalled();
  });
});
