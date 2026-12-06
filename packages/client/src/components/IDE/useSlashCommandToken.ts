import { useCallback, useEffect, useMemo, useState } from 'react';

interface SlashCommandToken {
  start: number;
  end: number;
  filter: string;
}

const COMMAND_PREFIX = /^[ \t]*\/\S*/;

function slashCommandAt(text: string, caret: number): SlashCommandToken | null {
  const match = COMMAND_PREFIX.exec(text);
  if (!match) return null;
  const start = match[0].indexOf('/');
  const end = match[0].length;
  if (caret <= start || caret > end) return null;
  return { start, end, filter: text.slice(start + 1, caret).toLowerCase() };
}

interface InputPosition {
  owner: string;
  value: string;
  caret: number;
}

export function useSlashCommandToken(owner: string, text: string): {
  token: SlashCommandToken | null;
  trackCaret: (field: HTMLTextAreaElement) => void;
  resetCaret: () => void;
} {
  const [position, setPosition] = useState<InputPosition | null>(null);
  // 세션 전환·초안 복원으로 값이 바뀌면 이전 입력칸의 선택 위치를 쓰지 않는다.
  const caret = position?.owner === owner && position.value === text ? position.caret : text.length;
  const token = useMemo(() => slashCommandAt(text, caret), [text, caret]);
  const resetCaret = useCallback(() => setPosition(null), []);
  useEffect(resetCaret, [owner, resetCaret]);
  const trackCaret = useCallback((field: HTMLTextAreaElement): void => {
    const { value, selectionStart, selectionEnd } = field;
    const at = selectionStart === selectionEnd ? selectionStart : -1;
    if (at === value.length || !COMMAND_PREFIX.test(value)) {
      setPosition(null);
      return;
    }
    setPosition((prev) => prev?.owner === owner && prev.value === value && prev.caret === at
      ? prev : { owner, value, caret: at });
  }, [owner]);
  return { token, trackCaret, resetCaret };
}
