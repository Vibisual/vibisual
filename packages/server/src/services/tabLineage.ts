/** 탭 하나가 이어 온 세션 id 들과 커스텀 세션 키 규약. */
import type { SubAgent } from '@vibisual/shared';
import { subAgentManager } from './subAgentManager.js';

/** §5.26 (D) — 마커 하나를 어디까지 읽었나. 판정을 30분까지 미뤄 같은 마커를 여러 스윕이 보므로, 매번 처음부터 읽으면 10초 스윕 전량 재파싱이 된다(§9). 영속 ❌. */
/** §5.26 (K) ① — 지금 세션이 아니라 지나온 계보(교대·`/clear`)에 그 UUID 를 든 탭. 닫아 둔 탭(archive)도 본다. */
/**
 * §5.26 (P) ④ — 살아 있는·닫아 둔 탭이 교대로 넘긴 옛 CLI 세션 UUID(지금 세션은 뺀다).
 * `/clear` 칸은 넣지 않는다 — 사람이 비운 대화라 종전대로 부활 후보·보존 판정을 따른다(스위치를 끈 세션이 종전과 같게).
 */
export function tabLineageSessionIds(): Set<string> {
  const out = new Set<string>();
  for (const group of [subAgentManager.getSnapshot(), subAgentManager.getArchiveSnapshot()]) {
    for (const list of Object.values(group)) {
      for (const s of list) {
        for (const h of s.sessionLineage ?? []) if (h.reason === 'rollover' && h.sessionId) out.add(h.sessionId);
      }
    }
  }
  return out;
}

export function findSubInLineage(sessionId: string): SubAgent | undefined {
  if (!sessionId) return undefined;
  for (const group of [subAgentManager.getSnapshot(), subAgentManager.getArchiveSnapshot()]) {
    for (const list of Object.values(group)) {
      for (const s of list) {
        if (s.sessionId === sessionId || s.sessionLineage?.some((h) => h.sessionId === sessionId)) return s;
      }
    }
  }
  return undefined;
}

/**
 * 커스텀 버블의 세션 키 머리말(`createCustomAgent` 가 짓는다). CLI 세션 id(UUID)와 겹치지 않는다.
 * 이 키는 **합성**이라 디스크에 세션 파일이 없고, 버블을 만든 인스턴스 하나에만 산다.
 */
export const CUSTOM_SESSION_KEY_PREFIX = 'custom-';

/** 커스텀 버블의 합성 세션 키인가 — 훅 버블로 찍거나 생존 판정에 넣으면 안 되는 키다(§3.5). */
export function isCustomSessionKey(sessionId: string): boolean {
  return sessionId.startsWith(CUSTOM_SESSION_KEY_PREFIX);
}
