import type { SessionMemoLinkTarget } from '@vibisual/shared';
import { streamLinkTarget } from './memoLinks.js';

/**
 * §5.5 #17-36 ⑫ ⓘ — 대화에서 마지막으로 복사한 글의 출처 한 건. 메모에 붙여넣은 글이 이것과 같으면 그 자리로 링크를 건다.
 * 화면 메모리뿐이다(저장 ❌) — 클립보드가 밖에서 바뀌면 글이 달라 저절로 안 맞는다.
 */
export interface StreamCopyOrigin {
  agentId: string;
  /** 복사한 화면의 세션 — null 이면 메인 탭. */
  sessionId: string | null;
  anchorId?: string;
  /** 화면에서 고른 글(이동할 때 찾는 글). */
  text: string;
  /** 클립보드에 실린 글(표는 마크다운으로 바뀌어 실린다) — 붙여넣은 글과 견주는 쪽. */
  clipboardText: string;
}

let lastOrigin: (StreamCopyOrigin & { folded: string }) | null = null;

/** 줄바꿈 종류(`\r\n`)·들여쓰기 차이로 어긋나지 않게 공백을 접어 견준다. */
function fold(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function rememberStreamCopy(origin: StreamCopyOrigin): void {
  const folded = fold(origin.clipboardText);
  lastOrigin = folded && fold(origin.text) ? { ...origin, folded } : null;
}

export function forgetStreamCopy(): void {
  lastOrigin = null;
}

/** 붙여넣은 글이 이 에이전트의 대화에서 복사한 그 글이면 링크 대상, 아니면 null. */
export function streamCopyLinkTarget(agentId: string, pasted: string): SessionMemoLinkTarget | null {
  const origin = lastOrigin;
  if (!origin || origin.agentId !== agentId || fold(pasted) !== origin.folded) return null;
  return streamLinkTarget(origin.sessionId, origin.anchorId, origin.text);
}
