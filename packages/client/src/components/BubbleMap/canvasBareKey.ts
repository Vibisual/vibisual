import { isEditableTarget } from '../../hooks/useCommand.js';

type BareKeyEvent = Pick<KeyboardEvent, 'target' | 'isComposing' | 'repeat' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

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

/** 단독 키 한 번 누름인가 — 수식 키 조합(Ctrl+C 복사 등)과 누르고 있는 동안의 자동 반복은 아니다. */
export function isSingleBareKeyPress(e: BareKeyEvent): boolean {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
  return !isTypingKeyEvent(e);
}
