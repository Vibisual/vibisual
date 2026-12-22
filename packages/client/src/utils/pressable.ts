import { isComposingKeyEvent } from './inputComposition.js';

/** 누를 수 있는 줄에 얹는 속성 한 벌. 초점 테두리는 `PRESS_RING` 으로 그린다. */
export interface PressableProps {
  readonly role: 'button';
  readonly tabIndex: 0;
  readonly onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void;
}

/** 누를 곳 자신에게 초점이 섰을 때의 테두리 — 안쪽으로 그려 자리를 차지하지 않고 스크롤 칸에 잘리지도 않는다. */
export const PRESS_RING = 'outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-blue-400/80';

/**
 * `<button>` 으로 못 바꾸는 줄을 키보드로 누르게 한다 — 버튼 안의 글자는 끌어 고를 수 없고, 버튼 안에 버튼을 둘 수도 없다.
 * 누를 일이 없으면(`undefined`) 아무것도 얹지 않아 빈 줄이 Tab 순서에 끼지 않는다. 마우스 클릭은 부르는 쪽의 `onClick` 그대로다.
 */
export function pressable(onPress: (() => void) | undefined): PressableProps | Record<string, never> {
  if (!onPress) return {};
  return {
    role: 'button',
    tabIndex: 0,
    onKeyDown: (e) => {
      // 줄 안의 버튼·입력 칸에서 올라온 키는 그 위젯의 것이다.
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
      if (e.ctrlKey || e.metaKey || e.altKey || isComposingKeyEvent(e.nativeEvent)) return;
      // Space 는 놔두면 목록을 한 화면 내리고, Enter 는 바깥의 단축키까지 올라가 한 번 더 일한다.
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) onPress();
    },
  };
}
