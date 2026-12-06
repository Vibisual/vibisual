import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { MemoEditorSession } from './editorSession.js';
import type { RichField } from './MemoRichBlock.js';
import { diffRange, tintSelection, toggleLinePrefix, wrapSelection, type TextEdit } from './textEditing.js';
import { rememberTint } from './tintMemory.js';
import type { TintPaint } from '../tints.js';

/** 본문 칸: 원문 입력 칸이거나, 서식 그대로 고치는 칸의 창구(M13 (H)). 값과 선택은 둘 다 Markdown 원문 기준이다. */
export type BodyField = HTMLTextAreaElement | RichField;
export type BodyChange = (value: string, start: number, end: number) => TextEdit | null;
export interface BodyEdit {
  apply: (edit: TextEdit) => void; wrap: (marker: string) => void; prefix: (prefix: string) => void; run: (make: BodyChange) => void;
  tint: (paint: TintPaint) => void;
}
/**
 * 본문 변환을 execCommand 로 적용해 브라우저 실행취소 기록을 남기고, 안 되면 초안 값을 직접 바꾼다.
 * commit 은 입력 칸 값을 본문에 끼우는 길(M13 에서는 칸이 본문의 한 블록이다), idle 은 열린 칸이 없을 때 도구 줄이 쓰는 길이다.
 */
export function useBodyEdit(editor: MemoEditorSession, ref: RefObject<BodyField>, session: number,
  commit: (value: string) => void = value => editor.edit({ body: value }), idle?: (make: BodyChange) => void,
  tintIdle?: (paint: TintPaint) => void): BodyEdit {
  const caret = useRef<{ start: number; end: number } | null>(null);
  useEffect(() => { ref.current?.focus(); }, [session, ref]);
  useLayoutEffect(() => {
    const target = caret.current; caret.current = null;
    if (target) ref.current?.setSelectionRange(target.start, target.end);
  });
  const apply = (edit: TextEdit): void => {
    const el = ref.current;
    // 서식 칸은 DOM 을 원문에서 다시 그리므로 브라우저 편집 명령 대신 그 칸이 직접 받는다.
    if (el && 'rich' in el) { el.apply(edit); return; }
    if (el) {
      // 값이 그대로면 접힌 선택에 'delete' 가 실행돼 글자 하나가 지워진다.
      if (el.value === edit.value) { el.setSelectionRange(edit.start, edit.end); return; }
      const { from, to, insert } = diffRange(el.value, edit.value);
      el.focus();
      let done = false;
      // 포커스를 못 받으면(열린 대화상자 뒤) execCommand 가 다른 입력 칸에 글자를 넣는다.
      if (document.activeElement === el) {
        el.setSelectionRange(from, to);
        try { done = document.execCommand(insert ? 'insertText' : 'delete', false, insert) && el.value === edit.value; } catch { done = false; }
      }
      if (done) { el.setSelectionRange(edit.start, edit.end); return; }
    }
    caret.current = { start: edit.start, end: edit.end };
    commit(edit.value);
  };
  const run = (make: BodyChange): void => {
    const el = ref.current;
    if (!el && idle) { idle(make); return; }
    const edit = el ? make(el.value, el.selectionStart, el.selectionEnd) : null;
    if (edit) apply(edit);
  };
  const wrap = (marker: string): void => {
    const el = ref.current;
    if (el && 'rich' in el && el.format(marker)) return;
    run((v, s, e) => wrapSelection(v, s, e, marker));
  };
  // M12 (F) — 열린 서식 칸은 그 칸이, 열린 칸이 없으면 서식 화면의 선택(tintIdle)이, 원문 칸은 원문 범위가 칠한다.
  const tint = (paint: TintPaint): void => {
    rememberTint(paint);
    const el = ref.current;
    if (el && 'rich' in el) { el.tint(paint); return; }
    if (!el && tintIdle) { tintIdle(paint); return; }
    run((v, s, e) => tintSelection(v, s, e, paint));
  };
  return { apply, run, wrap, tint, prefix: p => run((v, s, e) => toggleLinePrefix(v, s, e, p)) };
}
