import { isEditableTarget } from '../../hooks/useCommand.js';

type CanvasKeyEvent = Pick<KeyboardEvent, 'target' | 'isComposing' | 'repeat'>;

/**
 * 캔버스의 수식 키 없는 단축키가 비켜서야 하는 자리인가(§6 단축키 표).
 * 태그 이름만 보면 서식 편집 칸(contentEditable)의 타이핑이 그대로 단축키로 샌다.
 */
export function isTypingKeyEvent(e: Pick<KeyboardEvent, 'target' | 'isComposing'>): boolean {
  if (e.isComposing) return true;
  if (isEditableTarget(e.target)) return true;
  const el = e.target as { closest?: (selector: string) => unknown } | null;
  return !!el?.closest?.('[data-capture-control="on"]'); // §5.9 제어 중 캡처 버블
}

/** 한 번 누름인가 — 누르고 있는 동안의 자동 반복은 아니다. 어떤 조합인지는 `COMMANDS` 표가 이미 맞춰 보낸다(재배정하면 수식 키가 붙을 수 있다). */
export function isSingleKeyPress(e: CanvasKeyEvent): boolean {
  return !e.repeat && !isTypingKeyEvent(e);
}
