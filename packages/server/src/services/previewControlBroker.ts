import { randomUUID } from 'node:crypto';
import {
  PREVIEW_CONTROL_PRESENCE_TTL_MS,
  PREVIEW_CONTROL_TIMEOUT_MS,
  previewTargetsForRoot,
  type PlatformName,
  type PreviewControlReply,
  type PreviewControlRequest,
  type PreviewPresenceClient,
  type PreviewPresenceEntry,
  type PreviewPresenceTarget,
  type WSMessage,
} from '@vibisual/shared';

/**
 * §5.5 #17-27 ⑮ (i) — 웹 페이지 판 조작의 중계. 판 신고(창마다 한 벌, 메모리만)로 보낼 창을 고르고,
 * 요청을 그 창에 밀어 답이나 시간 초과를 기다린다. 판은 화면에만 있으므로 서버가 직접 조작할 길은 없다.
 */
export class PreviewControlBroker {
  private readonly clients = new Map<string, PreviewPresenceClient>();
  private readonly pending = new Map<string, { resolve: (r: PreviewControlReply) => void; timer: NodeJS.Timeout }>();

  constructor(
    private readonly send: (msg: WSMessage) => void,
    private readonly now: () => number = Date.now,
    private readonly timeoutMs: number = PREVIEW_CONTROL_TIMEOUT_MS,
  ) {}

  /** 창 하나의 신고를 통째로 갈아 끼운다(빈 목록 = 그 창의 판이 다 닫혔다). */
  setPresence(clientId: string, previews: PreviewPresenceEntry[]): void {
    if (previews.length === 0) {
      this.clients.delete(clientId);
      return;
    }
    this.clients.set(clientId, { clientId, receivedAt: this.now(), previews });
    // 창 수 상한 — 수명이 지난 신고를 이 자리에서 걷는다(창을 여닫을수록 쌓이는 키를 묶는다).
    const cutoff = this.now();
    for (const [id, c] of this.clients) {
      if (cutoff - c.receivedAt > PREVIEW_CONTROL_PRESENCE_TTL_MS) this.clients.delete(id);
    }
  }

  targets(root: string, platform: PlatformName): PreviewPresenceTarget[] {
    return previewTargetsForRoot(this.clients.values(), root, platform, this.now());
  }

  request(input: Omit<PreviewControlRequest, 'requestId'>): Promise<PreviewControlReply> {
    const requestId = randomUUID();
    return new Promise<PreviewControlReply>((resolve) => {
      const timer = setTimeout(() => {
        this.settle({
          requestId,
          ok: false,
          error: 'timeout',
          text: 'The web page pane did not answer in time. It may have been closed or is still loading — try status, then snapshot.',
        });
      }, this.timeoutMs);
      this.pending.set(requestId, { resolve, timer });
      const payload: PreviewControlRequest = { ...input, requestId };
      this.send({ type: 'preview_control_request', timestamp: this.now(), payload });
    });
  }

  /** 화면의 답. 모르는 id(이미 시간 초과로 닫힌 것 포함)는 false. */
  resolve(reply: PreviewControlReply): boolean {
    return this.settle(reply);
  }

  private settle(reply: PreviewControlReply): boolean {
    const entry = this.pending.get(reply.requestId);
    if (!entry) return false;
    clearTimeout(entry.timer);
    this.pending.delete(reply.requestId);
    entry.resolve(reply);
    return true;
  }
}
