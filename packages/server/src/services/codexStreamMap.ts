/**
 * §5.25 (F) — `codex exec --json` 의 JSONL 한 줄을 스트림 이벤트로 옮긴다. 여기가 유일한 해석 지점이다(화면마다 해석하면 한쪽만 고쳐진다 — §5.19 (G) 와 같은 이유).
 * 순수 함수라 `codexStreamMap.test.ts` 로 고정한다. 실측 줄 모양(2026-09-07 · codex-cli 0.152.1):
 * `thread.started`{thread_id} · `turn.started` · `item.started`/`item.completed`{item:{id,type,…}} · `error`{message} · `turn.failed`{error:{message}}
 * · `turn.completed`{usage:{input_tokens,cached_input_tokens,output_tokens,reasoning_output_tokens}}.
 * 모르는 줄은 버린다 — 새 `item.type` 은 언제든 생기고, `text` 로 흘리면 정체 모를 원문이 쏟아진다(§2.1 "넘겨짚지 않는다"와 같은 규율).
 */

import { fileUrlToPath, isCodexSessionNotice, parseCodexTransportNotice } from '@vibisual/shared';

/** 우리 `SubAgentStreamEvent.eventType` 중 이 매퍼가 낼 수 있는 것. */
export type CodexEventType = 'text' | 'thinking' | 'tool_use' | 'tool_result' | 'system' | 'error' | 'result';

export interface CodexMappedEvent {
  eventType: CodexEventType;
  content: string;
  /** 도구 카드용 — `tool_use`/`tool_result` 에만 실린다. */
  toolName?: string;
  /** 도구 카드 짝짓기 키. 코덱스 item id 를 그대로 쓴다(§5.5 #17-27 ⑪). */
  toolUseId?: string;
  /** §5.25 (O) — 이 줄이 그림 한 장이면 그 파일의 절대경로. `text` 에만 실린다. */
  imagePath?: string;
  /**
   * 이 `tool_use` 는 짝 `tool_result` 가 반드시 온다고 약속된 호출인가 — 미결 원장(`codexPendingCalls.ts`)이 시한을 거는 유일한 근거다.
   * 아무 도구에나 걸지 마라: `web_search` 는 완료 줄이 보장되지 않고(0.152.1 은 없었고 0.159.2 는 싣지만 공급자마다 확인 안 됨), `command_execution` 은 한 시간을 정상으로 돈다(`tool_timeout_sec=3600`).
   * 그래서 지금은 MCP 호출에만 선다.
   */
  awaitsResult?: true;
  /** 실행 관찰용 원문·구조화 결과. 화면의 요약 문자열로 명령이나 성공을 복원하지 않는다. */
  bashHook?: {
    phase: 'pre' | 'post';
    /** 완료 줄에 없으면 시작 줄의 같은 id 에서 호출자가 찾는다. argv 합성은 금지. */
    command?: string;
    toolResponse?: string;
    /** false 는 완료 상태와 종료 코드 0 이 함께 확인된 경우에만. */
    toolIsError?: boolean;
    exitCode?: number;
    completionStatus?: 'interrupted' | 'declined';
  };
}

export interface CodexUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  reasoningOutputTokens: number;
}

export interface CodexMapResult {
  /** 이 줄이 만든 화면 이벤트들(대개 0~1개). */
  events: CodexMappedEvent[];
  /** `thread.started` 가 준 세션 id. 우리 `SubAgent.sessionId` 에 박는다. */
  threadId?: string;
  /** `turn.completed` 의 사용량. */
  usage?: CodexUsage;
  /** 이 턴이 끝났는가(성공·실패 무관). */
  turnEnded?: boolean;
  /** 턴이 실패로 끝났으면 사유. */
  error?: string;
  /** 이 줄이 최종 답변이면 그 본문(턴 결과로 남긴다). */
  finalText?: string;
}

const EMPTY: CodexMapResult = { events: [] };

/**
 * §5.25 (O) — 그림으로 그릴 확장자. 없는 것은 글로만 남긴다.
 * `svg` 는 일부러 뺐다 — 스크립트를 품을 수 있어 우리 창에서 열 것이 아니다. 실측은 `png`·`jpg` 뿐(1,063건)이지만 흔한 래스터 형식은 미리 받는다.
 */
export const CODEX_IMAGE_EXTENSIONS: readonly string[] = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];

/** 확장자가 우리가 그릴 수 있는 그림인가. 대소문자는 접어서 본다(비교용이라 접는 것이 맞다). */
export function isCodexImageFile(pathOrUrl: string): boolean {
  const clean = pathOrUrl.split('?')[0]?.split('#')[0] ?? '';
  const dot = clean.lastIndexOf('.');
  if (dot < 0) return false;
  return CODEX_IMAGE_EXTENSIONS.includes(clean.slice(dot + 1).toLowerCase());
}

/**
 * §5.25 (O) — 코덱스가 준 `path` 를 파일 경로로 옮긴다. 플랫폼은 인자로 받는다(안에서 `process.platform` 을 읽으면 mac/linux 갈래를 시험 못 한다).
 * 값은 항상 `file:///…` URL 이다(실측 1,063건). 윈도우 `file:///C:/x` 는 본문 `/C:/x` 의 앞 슬래시를 떼야 하고, posix `file:///home/x` 는 그 슬래시가 뿌리라 떼면 안 된다.
 * 퍼센트 인코딩(`%20`)은 둘 다 푼다. URL 이 아니면 그대로 돌려준다 — 표기가 바뀌어도 조용히 빈 값이 되지 않게.
 */
export function codexImagePathFromUrl(raw: string, platform: NodeJS.Platform): string {
  // 본문 링크(`presentedFiles.ts`)와 같은 변환 한 벌.
  return fileUrlToPath(raw, platform);
}

/** 경로의 파일 이름. 그림을 못 그리는 자리에서 이 이름이 대신 말한다. */
export function codexImageBasename(p: string): string {
  const norm = p.replace(/\\/g, '/');
  const cut = norm.lastIndexOf('/');
  return cut >= 0 ? norm.slice(cut + 1) : norm;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/**
 * 명령 실행 item 을 사람이 읽는 한 줄로 접는다.
 * 도구 카드의 제목이 되므로 원문을 통째로 싣지 않는다.
 */
function commandSummary(item: Record<string, unknown>): string {
  const command = str(item['command']);
  if (command) return command;
  const argv = item['argv'];
  if (Array.isArray(argv)) return argv.map((a) => String(a)).join(' ');
  return '(command)';
}

/** A failed tool may be retried within a successful turn; preserve its result without ending the turn. */
function toolFailureSummary(item: Record<string, unknown>): string | undefined {
  const error = item['error'];
  const detail = typeof error === 'string' ? error
    : error && typeof error === 'object' && !Array.isArray(error)
      ? str((error as Record<string, unknown>)['message']) || safeJson(error) : '';
  const result = item['result'];
  const resultIsError = result !== null && typeof result === 'object' && !Array.isArray(result)
    && (result as Record<string, unknown>)['isError'] === true;
  if (item['status'] !== 'failed' && !detail && !resultIsError) return undefined;
  const output = detail || str(item['aggregated_output']) || str(item['output'])
    || (resultIsError ? safeJson(result) : '');
  return output ? `failed\n${output}` : 'failed';
}

/**
 * 웹 검색 완료 줄 → 무엇을 찾았거나 열었는지 한 줄. 동작 이름(`search`·`open_page`…)은 판마다 표기가
 * 바뀌므로 이름이 아니라 **실린 칸**(`query`·`queries`·`url`·`pattern`)으로 읽는다. 아무것도 없으면 `done`.
 */
function webSearchSummary(item: Record<string, unknown>): string {
  const actionRaw = item['action'];
  const action = actionRaw && typeof actionRaw === 'object' ? (actionRaw as Record<string, unknown>) : {};
  const queries = Array.isArray(action['queries']) ? action['queries'].map(str).filter(Boolean) : [];
  const query = str(action['query']) || queries.join(', ') || str(item['query']);
  const url = str(action['url']);
  const pattern = str(action['pattern']);
  if (pattern && url) return `find: "${pattern}" in ${url}`;
  if (url) return `open: ${url}`;
  if (query) return `search: ${query}`;
  return 'done';
}

/** 파일 변경 item 의 경로 목록. 파일·폴더 버블은 이 경로들을 먹는다(§5.25 (F)). */
export function codexFileChangePaths(item: Record<string, unknown>): string[] {
  const out: string[] = [];
  const changes = item['changes'];
  if (Array.isArray(changes)) {
    for (const c of changes) {
      if (c && typeof c === 'object') {
        const p = str((c as Record<string, unknown>)['path']);
        if (p) out.push(p);
      } else if (typeof c === 'string') {
        out.push(c);
      }
    }
  }
  // 코덱스가 단일 경로만 주는 모양도 받아 둔다.
  const single = str(item['path']);
  if (single && !out.includes(single)) out.push(single);
  return out;
}

/**
 * JSONL 한 줄 → 매핑 결과. JSON 이 아니거나 모르는 모양이면 `null`.
 * `null`(못 알아본 줄 — 로그로만 남긴다)과 이벤트 0개 결과(알아봤지만 낼 것이 없는 줄 — `turn.started` 등)는 다르다.
 */
export function mapCodexLine(line: string, platform: NodeJS.Platform = process.platform): CodexMapResult | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith('{')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const o = parsed as Record<string, unknown>;
  const type = str(o['type']);
  if (!type) return null;

  switch (type) {
    case 'thread.started': {
      const threadId = str(o['thread_id']) || str(o['threadId']);
      return threadId ? { events: [], threadId } : EMPTY;
    }

    case 'turn.started':
      return EMPTY;

    case 'turn.completed': {
      const usageRaw = o['usage'];
      const result: CodexMapResult = { events: [], turnEnded: true };
      if (usageRaw && typeof usageRaw === 'object') {
        const u = usageRaw as Record<string, unknown>;
        result.usage = {
          inputTokens: num(u['input_tokens']),
          outputTokens: num(u['output_tokens']),
          cachedInputTokens: num(u['cached_input_tokens']),
          reasoningOutputTokens: num(u['reasoning_output_tokens']),
        };
      }
      return result;
    }

    case 'turn.failed': {
      const errRaw = o['error'];
      const message =
        errRaw && typeof errRaw === 'object'
          ? str((errRaw as Record<string, unknown>)['message'])
          : str(errRaw);
      return { events: [], turnEnded: true, error: message || 'turn failed' };
    }

    case 'error': {
      // 턴을 끝내지는 않는다 — 사용량 한도처럼 곧이어 `turn.failed` 가 따라오는 경우가 있고,
      //   경고성 error(모델 메타데이터 없음 등)만 오고 턴은 계속되는 경우도 있다.
      const nestedError = o['error'];
      const errorBody = nestedError && typeof nestedError === 'object' && !Array.isArray(nestedError)
        ? nestedError as Record<string, unknown> : undefined;
      const message = str(o['message']) || str(errorBody?.['message']) || str(nestedError) || 'error';
      // Known recovery and session advisories are nonterminal notices.
      // Preserve the diagnostic without displaying a failure during a live turn.
      const eventType = parseCodexTransportNotice(message) || isCodexSessionNotice(message) ? 'system' : 'error';
      // Keep nested provider responses intact for guidance and expandable diagnostics.
      const content = !str(o['message']) && errorBody && eventType === 'error' ? trimmed : message;
      return { events: [{ eventType, content }] };
    }

    case 'item.started':
    case 'item.updated':
    case 'item.completed':
      return mapItem(type, o['item'], platform);

    default:
      return null;
  }
}

function mapItem(envelope: string, itemRaw: unknown, platform: NodeJS.Platform): CodexMapResult | null {
  if (!itemRaw || typeof itemRaw !== 'object') return null;
  const item = itemRaw as Record<string, unknown>;
  const itemType = str(item['type']);
  const id = str(item['id']) || undefined;
  const completed = envelope === 'item.completed';

  switch (itemType) {
    case 'agent_message': {
      // 최종 본문은 완료 줄에만 낸다 — started/updated 까지 흘리면 같은 말이 두 번 찍힌다.
      if (!completed) return EMPTY;
      const text = str(item['text']);
      return text ? { events: [{ eventType: 'text', content: text }], finalText: text } : EMPTY;
    }

    case 'reasoning': {
      if (!completed) return EMPTY;
      const text = str(item['text']) || str(item['summary']);
      return text ? { events: [{ eventType: 'thinking', content: text }] } : EMPTY;
    }

    case 'command_execution': {
      const summary = commandSummary(item);
      const command = typeof item['command'] === 'string' ? { command: item['command'] } : {};
      if (!completed) {
        // 시작 줄이 도구 카드를 세운다(started 만 — updated 는 같은 카드의 갱신이라 흘리지 않는다).
        if (envelope !== 'item.started') return EMPTY;
        return {
          events: [{
            eventType: 'tool_use', content: summary, toolName: 'Bash', ...(id ? { toolUseId: id } : {}),
            bashHook: { phase: 'pre', ...command },
          }],
        };
      }
      const exitCode = item['exit_code'];
      const knownExitCode = typeof exitCode === 'number' && Number.isInteger(exitCode);
      const status = item['status'];
      const completionStatus = status === 'interrupted' || status === 'cancelled' ? 'interrupted' : status === 'declined' ? 'declined' : undefined;
      const toolIsError = completionStatus || status === 'failed' || (knownExitCode && exitCode !== 0)
        ? true
        : status === 'completed' && knownExitCode && exitCode === 0 ? false : undefined;
      const output = str(item['aggregated_output']) || str(item['output']);
      const head = typeof exitCode === 'number' ? `exit ${exitCode}` : 'done';
      return {
        events: [
          {
            eventType: 'tool_result',
            content: output ? `${head}\n${output}` : head,
            toolName: 'Bash',
            ...(id ? { toolUseId: id } : {}),
            bashHook: {
              phase: 'post', ...command, toolResponse: output,
              ...(toolIsError !== undefined ? { toolIsError } : {}),
              ...(knownExitCode && toolIsError !== undefined ? { exitCode } : {}),
              ...(completionStatus ? { completionStatus } : {}),
            },
          },
        ],
      };
    }

    case 'file_change': {
      if (envelope !== 'item.started' && !completed) return EMPTY;
      const paths = codexFileChangePaths(item);
      const label = paths.length > 0 ? paths.join(', ') : '(file change)';
      if (!completed) {
        return {
          events: [{ eventType: 'tool_use', content: label, toolName: 'Write', ...(id ? { toolUseId: id } : {}) }],
        };
      }
      const failure = toolFailureSummary(item);
      return {
        events: [
          {
            eventType: 'tool_result',
            content: failure
              ? `${failure}${paths.length > 0 ? `\n${label}` : ''}`
              : paths.length > 0 ? `updated ${paths.length} file(s)\n${label}` : 'updated',
            toolName: 'Write',
            ...(id ? { toolUseId: id } : {}),
          },
        ],
      };
    }

    case 'mcp_tool_call': {
      const server = str(item['server']);
      const tool = str(item['tool']) || str(item['name']) || 'mcp';
      const toolName = server ? `${server}:${tool}` : tool;
      if (envelope === 'item.started') {
        const args = item['arguments'];
        const content = args === undefined ? toolName : safeJson(args);
        // MCP 는 자체 전송 시한이 있어 완료 줄이 **반드시** 온다 — 안 오면 서버가 죽은 것이다.
        //   그 사실을 여기 한 곳에서만 말하고, 시한 판정은 원장이 한다(이 매퍼는 순수하게 둔다).
        return { events: [{ eventType: 'tool_use', content, toolName, awaitsResult: true, ...(id ? { toolUseId: id } : {}) }] };
      }
      if (!completed) return EMPTY;
      const res = item['result'];
      return {
        events: [
          {
            eventType: 'tool_result',
            content: toolFailureSummary(item) ?? (res === undefined ? 'done' : safeJson(res)),
            toolName,
            ...(id ? { toolUseId: id } : {}),
          },
        ],
      };
    }

    case 'web_search': {
      // 시작 줄이 카드를 세우고 완료 줄이 같은 카드의 결과가 된다. 0.159.2 는 검색어·`action` 을 완료 줄에 싣는다(실제 공급자에서는 시작 줄 `query` 가 비어 있다).
      // 완료 줄이 매번 온다는 보장은 확인되지 않아 미결 원장에는 걸지 않는다(`awaitsResult` 없음 — 안 오면 카드만 남는다).
      if (envelope === 'item.started') {
        const query = str(item['query']);
        return {
          events: [
            { eventType: 'tool_use', content: query || '(web search)', toolName: 'WebSearch', ...(id ? { toolUseId: id } : {}) },
          ],
        };
      }
      if (!completed) return EMPTY;
      return {
        events: [
          { eventType: 'tool_result', content: webSearchSummary(item), toolName: 'WebSearch', ...(id ? { toolUseId: id } : {}) },
        ],
      };
    }

    case 'todo_list': {
      // 계획 갱신은 완료 줄 하나만 시스템 줄로 남긴다(매 갱신을 흘리면 스트림이 계획으로 덮인다).
      if (!completed) return EMPTY;
      const items = item['items'];
      if (!Array.isArray(items) || items.length === 0) return EMPTY;
      const lines = items
        .map((t) => {
          if (!t || typeof t !== 'object') return '';
          const rec = t as Record<string, unknown>;
          const text = str(rec['text']) || str(rec['title']);
          const done = rec['completed'] === true || str(rec['status']) === 'completed';
          return text ? `${done ? '[x]' : '[ ]'} ${text}` : '';
        })
        .filter(Boolean);
      return lines.length > 0 ? { events: [{ eventType: 'system', content: lines.join('\n') }] } : EMPTY;
    }

    /**
     * §5.25 (O) — 엔진이 대화에 그림 한 장을 내건 줄. `ImageView` 는 "만든 그림"이 아니라 "보여 주는 그림"이다.
     * 경로가 흩어져 있어(실측 1,063건: 프로젝트 877 · `~/.codex/generated_images` 81 · `skills` 11 · `visualizations` 9) 폴더로 거르지 않고 그대로 옮긴다.
     * `text` 로 낸다(새 종류를 안 만드는 이유는 `SubAgentStreamEvent.imagePath` 주석). `content` 에 파일 이름을 적어 그림을 못 그리는 자리에도 남게 한다.
     */
    case 'ImageView': {
      // 시작 줄은 오지 않는다(실측 1,063건 전부 완료 줄) — 와도 같은 그림을 두 번 걸지 않는다.
      if (!completed) return EMPTY;
      const filePath = codexImagePathFromUrl(str(item['path']), platform);
      if (!filePath) return EMPTY;
      const name = codexImageBasename(filePath);
      // 그릴 수 없는 형식이면 **그림 없이 이름만** 남긴다. 열지 못할 것을 열 수 있는 척하지 않는다.
      if (!isCodexImageFile(filePath)) {
        return { events: [{ eventType: 'text', content: name }] };
      }
      return { events: [{ eventType: 'text', content: name, imagePath: filePath }] };
    }

    case 'error': {
      const message = str(item['message']) || 'error';
      return { events: [{ eventType: 'error', content: message }] };
    }

    default:
      return null;
  }
}

function safeJson(value: unknown): string {
  try {
    const s = typeof value === 'string' ? value : JSON.stringify(value);
    return s ?? '';
  } catch {
    return String(value);
  }
}
