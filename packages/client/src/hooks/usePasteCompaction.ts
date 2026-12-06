import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { planPasteCompaction, type PasteCompactionMarkers, type PasteCompactionPlan } from '@vibisual/shared';
import { useGraphStore } from '../stores/graphStore.js';
import { replaceFieldSelection } from './textFieldActions.js';

/** §5.5 #17 「붙여넣기 자동 압축」 (D) — 입력칸에 넣은 압축 한 건. [원본으로]가 `text` 를 찾아 `raw` 로 바꾼다. */
export interface PastedCompaction extends PasteCompactionPlan {
  raw: string;
  /** 넣은 자리 어림 — 한글 조합 중이면 나중에 들어가 어긋날 수 있어 찾을 때 힌트로만 쓴다. */
  at: number;
  /** 알림의 임자 입력칸(`agentSessionInputKey`). */
  owner: string;
}

/** 줄인 글이 지금 칸 어디에 있나 — 힌트 자리가 맞으면 거기, 아니면 처음 나오는 자리, 없으면 -1. */
export function locateCompacted(value: string, text: string, at: number): number {
  if (text.length === 0) return -1;
  if (at >= 0 && value.startsWith(text, at)) return at;
  return value.indexOf(text);
}

export interface PasteCompactionControl {
  enabled: boolean;
  setEnabled: (on: boolean) => void;
  /** 꺼져 있거나 줄일 만하지 않으면 `null` — 원문 그대로 붙인다. */
  plan: (raw: string) => PasteCompactionPlan | null;
  /** 지금 보일 알림. 줄인 글이 칸에 그대로 남아 있을 때만 있다. */
  notice: PastedCompaction | null;
  record: (plan: PasteCompactionPlan, raw: string, at: number) => void;
  dismiss: () => void;
  /** 줄인 글을 원문으로 — 편집 명령이라 Ctrl/Cmd+Z 로 다시 줄인 글이 된다. */
  restore: (el: HTMLTextAreaElement | null) => void;
}

/** @param owner 입력칸 임자(세션 초안 키) · @param value 입력칸의 지금 글 */
export function usePasteCompaction(owner: string, value: string): PasteCompactionControl {
  const { t } = useTranslation();
  const enabled = useGraphStore((s) => s.idePasteCompact);
  const setEnabled = useGraphStore((s) => s.setIdePasteCompact);
  const [last, setLast] = useState<PastedCompaction | null>(null);
  // 표지는 에이전트도 읽는 글이라 화면 언어로 — 사용자가 칸에서 보는 글과 같아야 한다.
  const markers = useMemo<PasteCompactionMarkers>(() => ({
    repeat: (lines: number, count: number): string => (lines === 1
      ? t('ide.mainArea.pasteCompact.repeatLine', { count })
      : t('ide.mainArea.pasteCompact.repeatBlock', { lines, count })),
  }), [t]);
  const plan = useCallback((raw: string): PasteCompactionPlan | null =>
    (enabled ? planPasteCompaction(raw, markers) : null), [enabled, markers]);
  const record = useCallback((next: PasteCompactionPlan, raw: string, at: number): void => {
    setLast({ ...next, raw, at, owner });
  }, [owner]);
  const dismiss = useCallback((): void => { setLast(null); }, []);
  // 세션을 옮기면 그 알림은 이 칸의 것이 아니다(되돌아와도 다시 세우지 않는다).
  useEffect(() => { setLast(null); }, [owner]);
  const notice = last !== null && last.owner === owner && locateCompacted(value, last.text, last.at) >= 0 ? last : null;
  const restore = useCallback((el: HTMLTextAreaElement | null): void => {
    setLast(null);
    if (!el || !last || last.owner !== owner) return;
    const at = locateCompacted(el.value, last.text, last.at);
    if (at < 0) return;
    replaceFieldSelection(el, { start: at, end: at + last.text.length }, last.raw);
  }, [last, owner]);
  return { enabled, setEnabled, plan, notice, record, dismiss, restore };
}
