/** 세션끼리 주고받은 메시지 연결과, 같은 파일을 함께 고친 흔적. */
import type { BubbleData, HookEventPayload } from '@vibisual/shared';
import { capMapSize } from '@vibisual/shared';
import {
  SESSION_MESSAGE_LINKS_MAX,
  SESSION_MESSAGE_LINK_LIVE_MS,
  SESSION_MESSAGE_PREVIEW_MAX,
  FILE_WRITE_OVERLAP_WINDOW_MS,
  FILE_WRITE_OVERLAP_PER_FILE,
  MAX_FILE_EDIT_PATHS,
} from '@vibisual/shared';
import type { SessionMessageLink, FileWriteOverlap } from '@vibisual/shared';
import { subAgentManager } from '../subAgentManager.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type SessionMessagesHost = Pick<ProjectGraph, 'agents' | 'bumpMutationVersion'>;

export class SessionMessages {
  constructor(private readonly graph: SessionMessagesHost) {}

  /** §5.1 #3-4 (A) — 최근 세션 간 메시지(시각순, `SESSION_MESSAGE_LINKS_MAX`). 관찰이라 저장하지 않는다. */
  private sessionMessageLinks: SessionMessageLink[] = [];
  /** 마지막 스냅샷이 `live` 로 실은 링크 id — 만료 스윕이 바뀐 것만 다시 민다. */
  private sessionMessageLiveKey = '';
  private sessionMessagesMemo: { links: SessionMessageLink[]; liveKey: string; value: SessionMessageLink[] } | null = null;
  /**
   * §5.1 #3-4 (B) — 파일 키 → 최근 쓴 세션(오래된 것부터). 관찰이라 저장하지 않는다.
   * 세션 id 로 남기고 스냅샷 때 버블로 푼다 — 세션의 첫 도구 이벤트는 버블이 서기 전에 수정 이력을 지난다.
   */
  private recentFileWriters = new Map<string, Array<{ sessionId: string; at: number }>>();

  /**
   * §5.1 #3-4 (A) — 엔진 `SendMessage` 사후 훅 하나를 링크로 남긴다(보낸 사실만). `main`·하위 에이전트 id 는 한 세션 안의 일이라 남기지 않는다.
   * 받는 이는 글자가 같을 때만 버블로 잇는다 — 이름을 지어 맞추지 않는다.
   */
  recordSessionMessage(payload: HookEventPayload, agent: BubbleData, subId: string | null): void {
    if (payload.tool_name !== 'SendMessage' || payload.hook_event_name !== 'PostToolUse') return;
    const input = payload.tool_input as Record<string, unknown> | undefined;
    const to = typeof input?.['to'] === 'string' ? (input['to'] as string).trim() : '';
    if (!to) return;
    const bare = to.replace(/\s*\[[^\]]*\]\s*$/, '').trim();
    if (bare === '' || bare === 'main' || /^a[0-9a-z]+-[0-9a-z-]+$/i.test(bare)) return;
    const message = typeof input?.['message'] === 'string' ? (input['message'] as string) : '';
    const firstLine = message.split(/\r?\n/).find((l) => l.trim() !== '')?.trim() ?? '';
    const link: SessionMessageLink = {
      id: payload.tool_use_id ?? `msg-${Date.now().toString(36)}-${this.sessionMessageLinks.length}`,
      fromAgentId: agent.id,
      to,
      preview: firstLine.length > SESSION_MESSAGE_PREVIEW_MAX ? `${firstLine.slice(0, SESSION_MESSAGE_PREVIEW_MAX)}…` : firstLine,
      at: Date.now(),
    };
    if (subId) link.fromSubAgentId = subId;
    const target = this.resolveSessionMessageTarget(bare, agent.id);
    if (target) link.toAgentId = target;
    if (input?.['notify_when_idle'] === true) link.notifyWhenIdle = true;
    if (this.sessionMessageLinks.some((l) => l.id === link.id)) return;
    const next = [...this.sessionMessageLinks, link];
    this.sessionMessageLinks = next.length > SESSION_MESSAGE_LINKS_MAX ? next.slice(next.length - SESSION_MESSAGE_LINKS_MAX) : next;
  }

  /** 받는 이 이름 → 이 프로젝트의 버블 id. 표시명·세션 탭 이름·세션 id 앞자리(8자 이상)와 글자가 같을 때만. */
  private resolveSessionMessageTarget(name: string, fromAgentId: string): string | undefined {
    for (const a of this.graph.agents.values()) {
      if (a.id !== fromAgentId && a.label === name) return a.id;
    }
    const ownIds = new Set([...this.graph.agents.values()].map((a) => a.id));
    for (const sub of subAgentManager.getAllSubsFlat()) {
      if (!ownIds.has(sub.parentAgentId) || sub.parentAgentId === fromAgentId) continue;
      if (sub.label === name) return sub.parentAgentId;
      if (name.length >= 8 && typeof sub.sessionId === 'string' && sub.sessionId.startsWith(name)) return sub.parentAgentId;
    }
    return undefined;
  }

  /** 스냅샷에 싣는 메시지 — `live` 는 서버가 지금 시각으로 찍는다(클라는 시계를 보지 않는다, §3.1). */
  getSessionMessagesSnapshot(now: number = Date.now()): SessionMessageLink[] | undefined {
    if (this.sessionMessageLinks.length === 0) return undefined;
    const liveKey = this.sessionMessageLinks.filter((l) => now - l.at < SESSION_MESSAGE_LINK_LIVE_MS).map((l) => l.id).join(',');
    this.sessionMessageLiveKey = liveKey;
    const memo = this.sessionMessagesMemo;
    if (memo && memo.links === this.sessionMessageLinks && memo.liveKey === liveKey) return memo.value;
    const live = new Set(liveKey === '' ? [] : liveKey.split(','));
    const value = this.sessionMessageLinks.map((l) => (live.has(l.id) ? { ...l, live: true } : { ...l }));
    this.sessionMessagesMemo = { links: this.sessionMessageLinks, liveKey, value };
    return value;
  }

  /** 유휴 스윕이 부른다 — 선을 그리던 링크가 만료됐으면 스냅샷을 다시 짓게 하고 참을 돌려준다(새 타이머 ❌). */
  sweepSessionMessages(now: number = Date.now()): boolean {
    if (this.sessionMessageLinks.length === 0) return false;
    const liveKey = this.sessionMessageLinks.filter((l) => now - l.at < SESSION_MESSAGE_LINK_LIVE_MS).map((l) => l.id).join(',');
    if (liveKey === this.sessionMessageLiveKey) return false;
    this.graph.bumpMutationVersion();
    return true;
  }

  /** §5.1 #3-4 (B) — 그 파일을 쓴 에이전트를 남긴다. 파일당·파일 수 상한(관찰이라 저장 ❌). */
  noteFileWriter(key: string, writerSessionId: string | undefined, at: number): void {
    if (!writerSessionId) return;
    const list = this.recentFileWriters.get(key) ?? [];
    list.push({ sessionId: writerSessionId, at });
    if (list.length > FILE_WRITE_OVERLAP_PER_FILE) list.splice(0, list.length - FILE_WRITE_OVERLAP_PER_FILE);
    this.recentFileWriters.delete(key);
    this.recentFileWriters.set(key, list);
    capMapSize(this.recentFileWriters, MAX_FILE_EDIT_PATHS);
  }

  /** 가장 최근 쓰기로부터 창 안에 서로 다른 에이전트가 둘 이상이면 겹침. 시각은 쓰기끼리만 견준다(지금 시각 ❌ — 스냅샷이 같은 답을 낸다). */
  fileWriteOverlap(key: string): FileWriteOverlap | undefined {
    const list = this.recentFileWriters.get(key);
    if (!list || list.length < 2) return undefined;
    const lastAt = list[list.length - 1]!.at;
    const inWindow = list.filter((w) => lastAt - w.at <= FILE_WRITE_OVERLAP_WINDOW_MS);
    const agentIds: string[] = [];
    let firstAt: number | undefined;
    for (const w of inWindow) {
      const agentId = this.graph.agents.get(w.sessionId)?.id;
      if (!agentId) continue; // 이 그래프의 버블로 풀리지 않는 세션은 세지 않는다(지어내지 않는다).
      firstAt ??= w.at;
      if (!agentIds.includes(agentId)) agentIds.push(agentId);
    }
    if (agentIds.length < 2 || firstAt === undefined) return undefined;
    return { agentIds, firstAt, lastAt };
  }
}
