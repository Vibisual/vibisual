/**
 * §9 (D) — 대화 기록(JSONL) 스캔의 한 벌. 메인(`sessionDiscovery`)과 워커(`transcriptWorker`)가 같은 함수를 쓴다.
 * ⚠ 두 factory 는 `toString()` 으로 워커 소스가 된다 — 본문에서 이 파일의 다른 이름이나 import 를 부르지 마라(인자로 받은 것만 쓴다).
 */
import type fsType from 'node:fs';
import type { TurnTokenUsage } from '@vibisual/shared';

export interface ChunkScanResult {
  /** 완결된 줄까지 먹인 다음 시작 오프셋. 개행이 하나도 없었으면 `start` 그대로다(아직 커밋하지 않는다). */
  nextOffset: number;
  /** 마지막 개행 뒤에 남은 미완결 꼬리. 호출자가 결과에만 반영하고 누적엔 커밋하지 않는다. */
  pendingTail: string;
}

/** 줄 소비자. `false` 를 돌려주면 거기서 읽기를 멈춘다(첫 user 메시지만 찾는 제목 스캔). */
export type LineConsumer = (line: string) => void | boolean;

export type FileLineScanner = (
  filePath: string, start: number, end: number, onLine: LineConsumer, chunkBytes?: number,
) => ChunkScanResult;

/** 누적 상태 중 줄이 바꾸는 부분(문맥 게이지). */
export interface ContextCounts {
  cumIn: number;
  cumOut: number;
  lastModel: string | null;
  lastContextUsed: number;
  /** 첫 assistant 엔트리의 문맥 크기 — 한 번 정해지면 바뀌지 않는다(append-only 라 첫 줄은 그대로다). */
  firstContextUsed: number;
}

/** JSONL 엔트리에서 모은 상세 메타(도구 호출 수, 시스템 이벤트 등). */
export interface SessionMeta {
  toolCalls: Record<string, number>;
  hookCount: number;
  attachmentCount: number;
  systemEventCount: number;
  userMessageCount: number;
  thinkingTurnCount: number;
}

export interface TokenCounts {
  turns: TurnTokenUsage[];
  meta: SessionMeta;
}

export interface TranscriptFeeders {
  createSessionMeta(): SessionMeta;
  feedContextLine(state: ContextCounts, line: string): void;
  feedTokenLine(state: TokenCounts, line: string): void;
}

/** `[start, end)` 의 **완결된 줄만** 먹이는 함수를 만든다. 빈 줄은 거른다. */
export function createFileLineScanner(fs: typeof fsType, defaultChunkBytes: number): FileLineScanner {
  return (filePath, start, end, onLine, chunkBytes = defaultChunkBytes) => {
    const total = end - start;
    if (total <= 0) return { nextOffset: start, pendingTail: '' };

    const step = chunkBytes > 0 ? chunkBytes : defaultChunkBytes;
    let fd: number | null = null;
    // 개행이 없어 아직 디코드하지 못한 바이트. 다음 청크 앞에 이어 붙인다.
    let carry: Buffer = Buffer.alloc(0);
    // 마지막으로 줄을 완결한 지점(파일 절대 오프셋 + 1). 개행을 한 번도 못 만나면 start 그대로.
    let committed = start;
    let cursor = start;

    try {
      fd = fs.openSync(filePath, 'r');
      const buf = Buffer.allocUnsafe(Math.min(step, total));

      while (cursor < end) {
        const want = Math.min(buf.length, end - cursor);
        const read = fs.readSync(fd, buf, 0, want, cursor);
        if (read <= 0) break;
        cursor += read;

        // carry + 이번 청크에서 **마지막 개행까지만** 디코드한다.
        const view = carry.length > 0 ? Buffer.concat([carry, buf.subarray(0, read)]) : buf.subarray(0, read);
        const lastNewline = view.lastIndexOf(0x0a);
        if (lastNewline < 0) {
          // 이 청크 안에 개행이 없다 — 통째로 다음으로 넘긴다(한 줄이 청크보다 긴 경우).
          carry = Buffer.from(view);
          continue;
        }

        const text = view.subarray(0, lastNewline).toString('utf8');
        let stopped = false;
        for (const line of text.split('\n')) {
          if (line === '') continue;
          if (onLine(line) === false) { stopped = true; break; }
        }
        // 남은 꼬리는 다음 청크로. `Buffer.from` 으로 복사해야 `buf` 재사용에 오염되지 않는다.
        carry = lastNewline + 1 < view.length ? Buffer.from(view.subarray(lastNewline + 1)) : Buffer.alloc(0);
        committed = cursor - carry.length;
        if (stopped) return { nextOffset: committed, pendingTail: '' };
      }

      return { nextOffset: committed, pendingTail: carry.length > 0 ? carry.toString('utf8') : '' };
    } catch {
      // 읽기 실패는 "아직 못 읽었다"로 되돌린다 — 다음 호출에서 같은 지점부터 다시 시도한다.
      return { nextOffset: committed, pendingTail: '' };
    } finally {
      if (fd !== null) {
        try { fs.closeSync(fd); } catch { /* 무시 */ }
      }
    }
  };
}

/** 줄 하나를 누적 상태에 반영하는 함수들을 만든다. `isPlaceholder` 는 shared `isPlaceholderModelId`. */
export function createTranscriptFeeders(isPlaceholder: (model: string) => boolean): TranscriptFeeders {
  const parse = (line: string): Record<string, unknown> | null => {
    try {
      const entry: unknown = JSON.parse(line);
      return typeof entry === 'object' && entry !== null ? entry as Record<string, unknown> : null;
    } catch {
      return null; // 손상 라인 skip
    }
  };
  const num = (value: unknown): number => (typeof value === 'number' ? value : 0);
  const modelOf = (value: unknown): string | undefined => (
    typeof value === 'string' && !isPlaceholder(value) ? value : undefined
  );

  /** 전 필드가 단조 누적이라 증분 스캔에 그대로 쓸 수 있다. */
  const feedSessionMeta = (meta: SessionMeta, d: Record<string, unknown>): void => {
    const type = d['type'];
    if (type === 'user') {
      meta.userMessageCount++;
    } else if (type === 'system') {
      meta.systemEventCount++;
      meta.hookCount += num(d['hookCount']);
    } else if (type === 'attachment') {
      meta.attachmentCount++;
    } else if (type === 'assistant') {
      const msg = d['message'] as Record<string, unknown> | undefined;
      const content = msg?.['content'];
      if (!Array.isArray(content)) return;
      for (const block of content as unknown[]) {
        if (typeof block !== 'object' || block === null) continue;
        const b = block as Record<string, unknown>;
        if (b['type'] === 'tool_use' && typeof b['name'] === 'string') {
          meta.toolCalls[b['name']] = (meta.toolCalls[b['name']] ?? 0) + 1;
        }
        if (b['type'] === 'thinking') meta.thinkingTurnCount++;
      }
    }
  };

  return {
    createSessionMeta: () => ({
      toolCalls: {}, hookCount: 0, attachmentCount: 0, systemEventCount: 0, userMessageCount: 0, thinkingTurnCount: 0,
    }),

    feedContextLine: (state, line) => {
      // 사용량을 실은 줄만 푼다 — 기록의 대부분은 도구 결과라, 이 한 줄이 첫 스캔 값의 대부분을 덜어 낸다.
      if (!line.includes('"usage"')) return;
      const d = parse(line);
      if (!d || d['type'] !== 'assistant') return;
      const msg = d['message'] as Record<string, unknown> | undefined;
      const usage = msg?.['usage'] as Record<string, unknown> | undefined;
      if (!msg || !usage) return;

      const context = num(usage['input_tokens']) + num(usage['cache_read_input_tokens']) + num(usage['cache_creation_input_tokens']);
      state.cumIn += context;
      state.cumOut += num(usage['output_tokens']);

      // 마지막 턴이 최종값. `<synthetic>` 합성 줄(한도·빈 턴, 토큰 0)은 모델도 문맥도 아니라 직전 값을 둔다.
      const model = modelOf(msg['model']);
      if (!model) return;
      state.lastModel = model;
      state.lastContextUsed = context;
      // §4 (CLI 사양 추종) (5) — 첫 응답이 실은 문맥이 곧 시작 문맥이다(첫 프롬프트 몫이 섞인다).
      if (state.firstContextUsed <= 0 && context > 0) state.firstContextUsed = context;
    },

    feedTokenLine: (state, line) => {
      if (!line) return;
      const d = parse(line);
      if (!d) return;
      feedSessionMeta(state.meta, d);

      if (d['type'] !== 'assistant') return;
      const msg = d['message'] as Record<string, unknown> | undefined;
      const usage = msg?.['usage'] as Record<string, unknown> | undefined;
      if (!msg || !usage) return;

      const inputTokens = num(usage['input_tokens']);
      const cacheReadTokens = num(usage['cache_read_input_tokens']);
      const cacheCreateTokens = num(usage['cache_creation_input_tokens']);
      const tools: string[] = [];
      const content = msg['content'];
      if (Array.isArray(content)) {
        for (const block of content as unknown[]) {
          if (typeof block !== 'object' || block === null) continue;
          const b = block as Record<string, unknown>;
          if (b['type'] === 'tool_use' && typeof b['name'] === 'string' && !tools.includes(b['name'])) tools.push(b['name']);
        }
      }
      state.turns.push({
        turnIndex: state.turns.length,
        timestamp: typeof d['timestamp'] === 'string' ? new Date(d['timestamp']).getTime() : Date.now(),
        inputTokens,
        outputTokens: num(usage['output_tokens']),
        cacheReadTokens,
        cacheCreateTokens,
        totalContext: inputTokens + cacheReadTokens + cacheCreateTokens,
        model: modelOf(msg['model']),
        tools,
      });
    },
  };
}
