/**
 * localRunner.ts — §5.19 (D)(F) All Model 로컬 턴 러너.
 * **턴 루프는 우리가 돈다** — 외부 CLI 없이 설치된 `llama-server` 를 띄워 말을 건다. 화면·세션·중지·카드는 기존 IDE 것을 그대로 쓴다.
 * **엔진은 자식 프로세스로 격리한다** — 메인 프로세스가 서버 코어라 모델 로드 실패·메모리 부족이 앱을 끌어내리면 안 된다.
 * **자원은 한 벌뿐** — 동시 로드 상한을 두고, 넘으면 거절 대신 앞의 모델을 내린다. 유휴 모델은 스스로 내려가고 같은 모델을 문 버블들은 한 인스턴스를 공유한다.
 * **대화 이력은 우리가 든다**(`messages[]`) — CLI 의 `--resume` 이 없으므로 세션 단위 파일로 남겨 앱을 껐다 켜도 이어진다.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import {
  LOCAL_CHARS_PER_TOKEN,
  LOCAL_DEFAULT_CONTEXT_SIZE,
  LOCAL_CONTEXT_MIN,
  LOCAL_FIT_RETRY_MARGINS_MIB,
  LOCAL_CONTEXT_MAX,
  localAnswerBudget,
  localHistoryBudget,
  localThinkingBudget,
  localToolResultBudget,
  LOCAL_TOOL_DEFS,
  LOCAL_TOOL_MAX_ROUNDS,
  LOCAL_TOOL_NAMES,
  LOCAL_HOST_TOOLS,
  LOCAL_TOOL_REPEAT_LIMIT,
  LOCAL_COMPACT_MAX_TOKENS,
  LOCAL_ENGINE_CACHE_REUSE,
  LOCAL_ENGINE_BOOT_TIMEOUT_MS,
  LOCAL_ENGINE_PORT_BASE,
  LOCAL_MODEL_IDLE_UNLOAD_MS,
  LOCAL_MODEL_MAX_LOADED,
  LOCAL_PREFILL_NOTICE_TOKENS,
  LOCAL_TIDY_KEEP_RECENT_GROUPS,
  LOCAL_TIDY_MASK_MIN_CHARS,
  LOCAL_TOOL_OUTPUT_CAP_RATIO,
  calibrateCharsPerToken,
  localAssistEngineArgs,
  localAssistEngineProfile,
  localAssistIdleMs,
  maskOldToolResults,
  savedOutputPointer,
  shouldTidyContext,
  type LocalAssistOptions,
  type LocalPlanState,
  type StreamEventType,
} from '@vibisual/shared';
import { logger } from '../logger.js';
import { getEngineState, getEngineCandidates, truncatedImages } from './localEngineService.js';
import { processGroupSpawnOptions, terminateChildTree } from './processTree.js';
import { readLocalArchitecture, readLocalGgufMeta, recordArchVerdict } from './localArchService.js';
import { findModel, recordOutputCheck } from './localModelService.js';
import { clipHeadTail, clipToolResult, runLocalTool, summarizeToolInput } from './localTools.js';
import { atomicWriteFileSync } from './statePersistence.js';
import {
  clearFullToolOutputs, clearKvFiles, kvFileName, localHostFacts, localKvDir, planGateRefusal,
  restoreKvSlot, saveFullToolOutput, saveKvSlot,
} from './localAssistRuntime.js';

/** 스트림 조각을 이만큼 모으면 내보낸다 — 빠르게 뽑는 모델에서 이벤트 폭주를 막는다. */
const STREAM_FLUSH_CHARS = 240;
/** 이만큼 지났으면 짧아도 내보낸다 — 느린 모델에서 화면이 멈춘 것처럼 보이지 않게. */
const STREAM_FLUSH_MS = 120;

/**
 * §5.19 (D) — 문맥 초과로 이력을 잘라 내고 되던지는 횟수의 상한.
 * 끝을 안 두면 더 줄지 않는 이력 앞에서 같은 요청을 무한히 맴돈다.
 */
const CONTEXT_TRIM_MAX_RETRIES = 4;

/**
 * §5.19 (H) — 스트림으로 오는 도구 호출 조각. 이름과 인자는 **여러 줄에 걸쳐** 나뉘어 오고,
 * 어느 호출의 조각인지는 `index` 가 말해 준다(id 는 첫 조각에만 실린다).
 */
export interface ToolCallDelta {
  index: number;
  id?: string;
  name?: string;
  /** 인자 JSON 의 **조각**. 이어 붙여야 온전한 JSON 이 된다. */
  argumentsFragment?: string;
}

/** SSE 한 줄에서 우리가 쓰는 것만 뽑아낸 결과. */
export interface ChatDelta {
  /** 최종 답으로 쌓일 본문. */
  text: string;
  /** 추론 모델이 따로 보내는 생각. */
  thinking: string;
  finishReason: string | null;
  /** 이 줄에 실려 온 도구 호출 조각들(없으면 빈 배열). */
  toolCalls: ToolCallDelta[];
  /**
   * 이 요청의 프롬프트가 **실제로** 몇 토큰이었나(엔진이 마지막 줄에 싣는다).
   * `timings.prompt_n` 을 쓰면 안 된다 — 캐시가 맞으면 새로 평가한 양만 말한다(2026-08-21 실측: 같은 11토큰이 캐시 적중 시 `prompt_n=4` / `prompt_tokens=11`).
   */
  promptTokens: number | null;
  /** 같은 자리에서 오는 **뱉은 토큰** 수(답 + 생각). 사용량 누적이 이 값을 먹는다. */
  completionTokens: number | null;
  /** §5.19 (J) ①3 — `return_progress` 를 실은 요청의 프롬프트 처리 진행(엔진이 줄 때만). */
  promptProgress: { total: number; cache: number; processed: number } | null;
}

/**
 * `data:` 한 줄을 읽는다. 조각난 줄이면 `null`(다음 청크에서 이어진다).
 * **`content` 만 읽으면 안 된다** — 추론 모델은 생각을 `reasoning_content` 로 따로 보내, 생각만 하다 끝난 턴이 빈 말풍선 + "완료"가 된다
 * (2026-08-20 실측: content 0자 / reasoning_content 4,096자). **`tool_calls` 도 같은 자리에 온다**(§5.19 (H)) — 놓치면 모델이 고치겠다 해도 아무 일도 안 일어난다.
 */
export function parseChatDelta(payload: string): ChatDelta | null {
  try {
    const j = JSON.parse(payload) as {
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      prompt_progress?: { total?: number; cache?: number; processed?: number };
      choices?: Array<{
        delta?: {
          content?: string;
          reasoning_content?: string;
          tool_calls?: Array<{
            index?: number;
            id?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
        finish_reason?: string | null;
      }>;
    };
    const choice = j.choices?.[0];
    const rawCalls = choice?.delta?.tool_calls ?? [];
    const toolCalls: ToolCallDelta[] = rawCalls.map((c, i) => {
      const out: ToolCallDelta = { index: typeof c.index === 'number' ? c.index : i };
      if (c.id) out.id = c.id;
      if (c.function?.name) out.name = c.function.name;
      if (typeof c.function?.arguments === 'string') out.argumentsFragment = c.function.arguments;
      return out;
    });
    return {
      text: choice?.delta?.content ?? '',
      thinking: choice?.delta?.reasoning_content ?? '',
      finishReason: choice?.finish_reason ?? null,
      toolCalls,
      promptTokens: typeof j.usage?.prompt_tokens === 'number' ? j.usage.prompt_tokens : null,
      completionTokens: typeof j.usage?.completion_tokens === 'number' ? j.usage.completion_tokens : null,
      promptProgress: typeof j.prompt_progress?.total === 'number'
        ? {
          total: j.prompt_progress.total,
          cache: typeof j.prompt_progress.cache === 'number' ? j.prompt_progress.cache : 0,
          processed: typeof j.prompt_progress.processed === 'number' ? j.prompt_progress.processed : 0,
        }
        : null,
    };
  } catch {
    return null;
  }
}

/**
 * §5.19 (H) — 흩어져 오는 도구 호출 조각을 온전한 호출로 모은다. 인자 JSON 이 여러 줄로 쪼개져 오므로 끝까지 모아 한 번만 읽는다.
 * 끝내 못 읽어도 버리지 않고 **빈 인자로** 넘긴다 — 도구가 "무엇이 없다"고 말해야 모델이 고쳐 쓴다(조용히 삼키면 영영 모른다).
 */
export function createToolCallAccumulator(): {
  push(deltas: readonly ToolCallDelta[]): void;
  collect(): ChatToolCall[];
} {
  const byIndex = new Map<number, { id: string; name: string; args: string }>();
  return {
    push(deltas) {
      for (const d of deltas) {
        const cur = byIndex.get(d.index) ?? { id: '', name: '', args: '' };
        if (d.id) cur.id = d.id;
        if (d.name) cur.name = d.name;
        if (d.argumentsFragment) cur.args += d.argumentsFragment;
        byIndex.set(d.index, cur);
      }
    },
    collect() {
      return [...byIndex.entries()]
        .sort((a, b) => a[0] - b[0])
        .filter(([, c]) => c.name.length > 0)
        .map(([index, c]) => ({
          // id 를 안 주는 엔진도 있다 — 짝을 지을 키가 없으면 우리가 만든다.
          id: c.id || `call_${String(index)}_${Date.now().toString(36)}`,
          type: 'function' as const,
          function: { name: c.name, arguments: c.args },
        }));
    },
  };
}

/** 모아 둔 인자 JSON 을 읽은 결과. */
export interface ToolArguments {
  args: Record<string, unknown>;
  /** 끝내 못 읽었을 때 **모델에게 돌려줄** 한 줄. 없으면 온전히 읽은 것이다. */
  error?: string;
}

/**
 * 깨진 JSON 을 고쳐 볼 후보들. 앞에서부터 시도해 처음 읽히는 것이 답이다.
 * 흔한 흠(코드펜스·앞뒤 설명·마지막 쉼표·창이 끝나 중간에서 잘림)은 기계적으로 고칠 수 있다 — 그냥 버리면 왕복 한 번(로컬에선 수십 초)을 태운다.
 */
export function repairJsonCandidates(raw: string): string[] {
  const out: string[] = [];
  const push = (s: string): void => {
    const t = s.trim();
    if (t && !out.includes(t)) out.push(t);
  };
  push(raw);

  // ① 코드펜스로 감싸 보내는 모델이 있다.
  push(raw.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, ''));

  // ② 앞뒤에 말을 붙이는 모델이 있다 — 바깥 중괄호만 남긴다.
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first >= 0 && last > first) push(raw.slice(first, last + 1));

  // ③ 마지막 쉼표.
  const base = first >= 0 ? raw.slice(first) : raw;
  push(base.replace(/,\s*([}\]])/g, '$1'));

  // ④ 중간에서 잘린 것 — 열린 것을 닫아 준다. 끝이 값 없는 키나 쉼표면 그 마지막 조각을
  //    버리고 닫는다(반쪽 값을 지어내지 않는다).
  const closed = closeTruncated(base);
  if (closed) push(closed);
  const trimmedTail = base.replace(/[,:]\s*$/, '').replace(/,\s*"[^"]*"\s*:?\s*$/, '');
  const closedTail = closeTruncated(trimmedTail);
  if (closedTail) push(closedTail);

  return out;
}

/** 열린 문자열·괄호를 닫아 온전한 JSON 모양으로 만든다. 닫을 것이 없으면 `null`. */
function closeTruncated(src: string): string | null {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (const ch of src) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inString) {
      if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') stack.push(ch === '{' ? '}' : ']');
    else if (ch === '}' || ch === ']') stack.pop();
  }
  if (!inString && stack.length === 0) return null;
  let out = src;
  if (escaped) out = out.slice(0, -1); // 백슬래시로 끝났다 — 그 반쪽은 버린다
  if (inString) out += '"';
  return out + stack.reverse().join('');
}

/**
 * 모아 둔 인자 JSON 을 읽는다. 안 되면 흔한 흠부터 고쳐 보고 다시 읽는다.
 * 끝내 못 읽으면 빈 인자에 **사유를 함께** 준다 — `{}` 만 주면 도구는 "path 가 없다"고만 하고, 모델은 JSON 이 깨진 줄 모른 채 같은 모양으로 다시 보낸다.
 */
export function parseToolArguments(raw: string): ToolArguments {
  if (!raw.trim()) return { args: {} };
  for (const candidate of repairJsonCandidates(raw)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      continue;
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { args: parsed as Record<string, unknown> };
    }
    // 객체가 아닌 온전한 JSON(배열·숫자)은 인자로 쓸 수 없다 — 그 사실을 말해 준다.
    return {
      args: {},
      error: `tool arguments must be a JSON object, got ${Array.isArray(parsed) ? 'an array' : typeof parsed}`,
    };
  }
  return {
    args: {},
    error: `could not parse the tool arguments as JSON (even after repair): ${raw.slice(0, 200)}`,
  };
}

/**
 * §5.19 (H) — **같은 도구를 같은 인자로** 되풀이하는가. 실행 **전에** 부르고, 문자열이 오면 실행하지 말고 그것을 결과로 준다.
 * "고치고 다시 돌려 보는" 정당한 재실행이 있으니 몇 번은 그대로 실행하고 그 뒤로는 사실을 알린다 — 상한이 없으면 왕복 상한을 헛돌린다.
 */
export function repeatedCallNotice(
  seen: Map<string, number>,
  toolName: string,
  rawArgs: string,
  limit: number = LOCAL_TOOL_REPEAT_LIMIT,
): string | null {
  const key = `${toolName} ${rawArgs.trim()}`;
  const n = (seen.get(key) ?? 0) + 1;
  seen.set(key, n);
  if (n <= limit) return null;
  return `repeated call: you already ran ${toolName} with these exact arguments ${String(limit)} times in this turn, so it was not run again. Use the earlier result, change the arguments, or try a different tool.`;
}

export interface StreamCoalescer {
  push(type: 'text' | 'thinking', piece: string): void;
  /** 붙잡아 둔 조각을 마저 내보낸다. 끝맺기 전에 **반드시** 한 번 부른다. */
  flush(): void;
}

/**
 * 엔진은 토큰마다 SSE 한 줄을 보낸다 — 그대로 옮기면 한 턴이 수천 건이 되어, 복원 예산(마지막 N 이벤트)을 잔조각이 먹고 본문이 화면에서 사라진다.
 * 그래서 **빠를 때는 모으고 느릴 때는 바로 내보낸다**(초당 몇 토큰짜리 로컬 모델은 사실상 조각마다 흐른다). `now` 는 시험에서 시간을 쥐려고 받는다.
 */
export function createStreamCoalescer(
  emit: (type: 'text' | 'thinking', content: string) => void,
  now: () => number = Date.now,
): StreamCoalescer {
  let pendingType: 'text' | 'thinking' | null = null;
  let pending = '';
  let pendingAt = 0;
  const flush = (): void => {
    if (pendingType && pending) emit(pendingType, pending);
    pendingType = null;
    pending = '';
  };
  return {
    flush,
    push(type, piece) {
      if (!piece) return;
      // 종류가 바뀌면 섞이지 않게 먼저 흘려보낸다(생각과 본문은 다른 자리에 그려진다).
      if (pendingType && pendingType !== type) flush();
      if (!pending) pendingAt = now();
      pendingType = type;
      pending += piece;
      if (pending.length >= STREAM_FLUSH_CHARS || now() - pendingAt >= STREAM_FLUSH_MS) flush();
    },
  };
}

/** 한 세션의 대화 한 줄. OpenAI 호환 스키마 그대로 — 엔진에 그대로 실어 보낸다. */
/**
 * §5.19 (H) — 도구 왕복은 `assistant`(부르겠다) → `tool`(결과) 짝으로 남고 다음 턴이 그대로 다시 싣는다.
 * 짝을 깨서 하나만 실으면 엔진이 "결과 없는 호출"이라며 요청을 통째로 거절한다.
 */
interface ChatToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** assistant 가 이 턴에 부른 도구들(있을 때만). */
  tool_calls?: ChatToolCall[];
  /** `role: 'tool'` 이 어느 호출의 결과인지. */
  tool_call_id?: string;
}

// ─── 대화 이력 (세션 단위 파일) ───

function historyDir(): string {
  return path.join(os.homedir(), '.vibisual', 'local-sessions');
}

function historyPath(subAgentId: string): string {
  const safe = subAgentId.replace(/[^\w.-]/g, '_');
  return path.join(historyDir(), `${safe}.json`);
}

/** §5.19 (J) — 세션 이력 파일 한 벌. 옛 판은 메시지 배열 그대로라 둘 다 읽는다. */
interface LocalSessionFile {
  messages: ChatMessage[];
  /** §5.19 (J) ①2 — 이 대화에서 엔진이 센 값으로 잰 글자/토큰 비. */
  charsPerToken?: number;
  /** §5.19 (J) ④ — 계획 상태(항목은 계획 파일이 든다). `/clear` 에도 남는다 — 릴레이가 회차마다 비운다. */
  plan?: { state: LocalPlanState; updatedAt: number };
}

const PLAN_STATES: readonly LocalPlanState[] = ['proposed', 'approved', 'running', 'done'];

function loadSessionFile(subAgentId: string): LocalSessionFile {
  try {
    const j = JSON.parse(fs.readFileSync(historyPath(subAgentId), 'utf8')) as unknown;
    if (Array.isArray(j)) return { messages: j as ChatMessage[] };
    const o = j as Partial<LocalSessionFile> | null;
    if (!o || !Array.isArray(o.messages)) return { messages: [] };
    const out: LocalSessionFile = { messages: o.messages };
    if (typeof o.charsPerToken === 'number' && o.charsPerToken > 0) out.charsPerToken = o.charsPerToken;
    if (o.plan && PLAN_STATES.includes(o.plan.state)) out.plan = { state: o.plan.state, updatedAt: Number(o.plan.updatedAt) || 0 };
    return out;
  } catch {
    return { messages: [] };
  }
}

function saveSessionFile(subAgentId: string, file: LocalSessionFile): void {
  try {
    // 덧붙일 것이 없으면 옛 모양(배열) 그대로 — 옛 판으로 되돌아가도 이력이 읽힌다.
    const plain = file.charsPerToken === undefined && !file.plan;
    atomicWriteFileSync(historyPath(subAgentId), JSON.stringify(plain ? file.messages : file));
  } catch (err) {
    logger.warn(`[localRunner] history save failed for ${subAgentId}`, err);
  }
}

function loadHistory(subAgentId: string): ChatMessage[] {
  return loadSessionFile(subAgentId).messages;
}

/** 메시지를 갈아 끼운다 — 잰 비·계획 상태는 그대로 둔다(`charsPerToken` 을 주면 그 값으로). */
function saveHistory(subAgentId: string, messages: ChatMessage[], charsPerToken?: number): void {
  const cur = loadSessionFile(subAgentId);
  const next: LocalSessionFile = { ...cur, messages };
  if (charsPerToken !== undefined) next.charsPerToken = charsPerToken;
  saveSessionFile(subAgentId, next);
}

/** §5.19 (J) ④ — 계획 상태 읽기/쓰기(계획 서비스가 부른다). `undefined` 를 쓰면 걷는다. */
export function readLocalPlanState(subAgentId: string): LocalPlanState | undefined {
  return loadSessionFile(subAgentId).plan?.state;
}

export function writeLocalPlanState(subAgentId: string, state: LocalPlanState | undefined): void {
  const cur = loadSessionFile(subAgentId);
  const next: LocalSessionFile = { ...cur };
  if (state) next.plan = { state, updatedAt: Date.now() };
  else delete next.plan;
  saveSessionFile(subAgentId, next);
}

/** 세션을 지울 때 함께 지운다(버블이 사라졌는데 이력만 남을 이유가 없다). */
export function clearLocalHistory(subAgentId: string): void {
  try {
    fs.rmSync(historyPath(subAgentId), { force: true });
  } catch {
    /* 없으면 그만 */
  }
}

// ─── 엔진이 거절했을 때 (§5.19 (D) "컨텍스트를 넘기면 잘라 주는 일도 우리 몫이다") ───

/** 엔진이 요청을 거절한 이유 — **이 값만이** 폴백·재시도의 근거다. */
export interface EngineErrorInfo {
  /**
   * `no-tools` = 이 모델의 채팅 서식이 도구를 모른다(§5.19 (H) 의 강등 조건).
   * `context-overflow` = 보낸 프롬프트가 문맥 창보다 크다.
   * `other` = 그 밖 — 지어내지 말고 엔진이 한 말을 그대로 옮긴다.
   */
  kind: 'no-tools' | 'context-overflow' | 'other';
  /** 사용자에게 보일 한 줄. 엔진 원문을 살린다. */
  message: string;
  /** 문맥 초과일 때 엔진이 알려 준 수치(없을 수도 있다). */
  promptTokens?: number;
  contextTokens?: number;
}

/**
 * 엔진의 오류 응답을 읽어 **무엇이 잘못됐는지** 가른다. 도구를 실은 요청의 거절을 전부 "도구 미지원"으로 읽으면 안 된다 — 2026-08-21 실측으로 온 것은
 * 문맥 초과였다(`"request (17300 tokens) exceeds the available context size (16384 tokens)…","type":"exceed_context_size_error"`).
 * 오독하면 멀쩡한 모델에 `toolSupport='none'` 이 설정에 남고, 도구만 뺀 같은 요청도 같은 이유로 `engine responded 400` 으로 죽는다.
 */
export function classifyEngineError(status: number, rawBody: string): EngineErrorInfo {
  let message = rawBody.trim().slice(0, 400);
  let type = '';
  let promptTokens: number | undefined;
  let contextTokens: number | undefined;
  try {
    const j = JSON.parse(rawBody) as {
      error?: { message?: string; type?: string; n_prompt_tokens?: number; n_ctx?: number };
      message?: string;
    };
    const e = j.error;
    if (typeof e?.message === 'string') message = e.message;
    else if (typeof j.message === 'string') message = j.message;
    if (typeof e?.type === 'string') type = e.type;
    if (typeof e?.n_prompt_tokens === 'number') promptTokens = e.n_prompt_tokens;
    if (typeof e?.n_ctx === 'number') contextTokens = e.n_ctx;
  } catch {
    /* JSON 이 아니면 본문 그대로 쓴다 */
  }

  // 수치를 따로 안 주는 빌드도 있으므로 문장에서도 한 번 건져 본다.
  if (promptTokens === undefined || contextTokens === undefined) {
    const m = /request \((\d+) tokens\) exceeds the available context size \((\d+) tokens\)/i.exec(message);
    if (m) {
      promptTokens ??= Number(m[1]);
      contextTokens ??= Number(m[2]);
    }
  }

  const isOverflow =
    type === 'exceed_context_size_error' || /exceeds the available context size|context size has been exceeded/i.test(message);
  // 좁게 잡는다 — 여기 걸리는 것만이 "도구를 못 쓰는 모델"이다. 넓히면 다른 사고가 전부
  //   도구 미지원으로 둔갑해 멀쩡한 모델의 파일 접근을 영영 끊는다.
  const isNoTools = /tools param|tool_choice param|requires --jinja|does not support tool|tools are not supported/i.test(message);

  const kind: EngineErrorInfo['kind'] = isOverflow ? 'context-overflow' : isNoTools ? 'no-tools' : 'other';
  const info: EngineErrorInfo = {
    kind,
    message: message || `engine responded ${String(status)}`,
  };
  if (promptTokens !== undefined) info.promptTokens = promptTokens;
  if (contextTokens !== undefined) info.contextTokens = contextTokens;
  return info;
}

/** 이 메시지들이 프롬프트에서 차지하는 글자 수(도구 호출 인자까지 센다). */
export function estimateMessageChars(messages: readonly ChatMessage[]): number {
  let n = 0;
  for (const m of messages) {
    n += m.content.length;
    if (m.tool_calls) n += JSON.stringify(m.tool_calls).length;
  }
  return n;
}

/**
 * `from` 에서 시작하는 **한 덩이**의 끝(배타적 인덱스). 덩이 = 도구를 부른 `assistant` + 뒤따르는 `tool` 결과들, 또는 낱개 메시지.
 * 자를 때는 **반드시 덩이 단위** — 짝을 반쪽만 남기면 엔진이 "결과 없는 호출"이라며 다음 요청을 통째로 거절한다.
 */
function groupEnd(messages: readonly ChatMessage[], from: number, limit: number): number {
  let i = from + 1;
  if (messages[from]?.role === 'assistant' && (messages[from]?.tool_calls?.length ?? 0) > 0) {
    while (i < limit && messages[i]?.role === 'tool') i += 1;
  }
  // 앞 덩이가 사라져 홀로 남은 `tool` 이 머리에 오면 서식이 깨진다 — 함께 데려간다.
  while (i < limit && messages[i]?.role === 'tool') i += 1;
  return i;
}

/**
 * §5.19 (D) — 문맥을 넘겼을 때 **오래된 쪽부터 덩이째** 덜어 낸 사본. 덜 것이 없으면 `null`(이번 턴 하나가 이미 창보다 크다 — 사람에게 말한다).
 * - `system` 은 건드리지 않는다(규칙을 잃으면 다른 사람이 답하는 것과 같다).
 * - `keepFrom` 부터는 이번 턴 — 방금 친 질문과 그 도구 왕복을 자르면 무엇에 답하는지 잃으므로 손대지 않는다.
 */
export function trimHistoryForRetry(
  messages: readonly ChatMessage[],
  keepFrom: number,
  dropChars: number,
): ChatMessage[] | null {
  const head = messages[0]?.role === 'system' ? 1 : 0;
  const limit = Math.max(head, Math.min(keepFrom, messages.length));
  if (head >= limit) return null; // 덜어 낼 지난 이력이 없다

  let cut = head;
  let dropped = 0;
  while (cut < limit && dropped < Math.max(1, dropChars)) {
    const end = groupEnd(messages, cut, limit);
    dropped += estimateMessageChars(messages.slice(cut, end));
    cut = end;
  }
  if (cut <= head) return null;
  return [...messages.slice(0, head), ...messages.slice(cut)];
}

/**
 * §5.19 (D) — **저장할 때** 이력을 예산 안으로 접는다. `trimHistoryForRetry` 는 400 을 한 번 맞은 뒤의 수습이라 수십 초의 재평가가 든다 —
 * 예산을 넘긴 채 디스크에 앉으면 다음 턴이 첫 요청부터 넘긴 상태로 출발한다.
 */
export function capHistoryForContext(messages: readonly ChatMessage[], budgetChars: number): ChatMessage[] {
  let out = [...messages];
  while (out.length > 1 && estimateMessageChars(out) > budgetChars) {
    const end = groupEnd(out, 0, out.length);
    if (end >= out.length) break; // 마지막 한 덩이는 남긴다
    out = out.slice(end);
  }
  return out;
}

/**
 * 문맥 초과 한 번에 **몇 글자를 덜어 낼 것인가.** 한 덩이씩 깎으며 되던지지 않는다 — 로컬은 되던짐 한 번이 프롬프트 전체 재평가(수십 초)다.
 * 엔진이 준 수치(넘긴 토큰 / 창 크기)가 있으면 **한 번에** 넘긴 만큼, 없으면 지난 이력의 4분의 1을 덜어 낸다.
 * 창의 9할까지만 채운다 — 딱 맞게 자르면 다음 왕복의 도구 결과 한 줄에 또 넘친다.
 */
export function overflowDropChars(
  info: Pick<EngineErrorInfo, 'promptTokens' | 'contextTokens'>,
  historyChars: number,
  contextSize: number,
  charsPerToken: number = LOCAL_CHARS_PER_TOKEN,
): number {
  const ctx = info.contextTokens ?? (contextSize > 0 ? contextSize : LOCAL_DEFAULT_CONTEXT_SIZE);
  const prompt = info.promptTokens;
  if (prompt !== undefined && prompt > 0 && ctx > 0) {
    const over = prompt - Math.floor(ctx * 0.9);
    if (over > 0) return Math.ceil(over * charsPerToken);
  }
  return Math.max(1, Math.floor(historyChars / 4));
}

/**
 * §5.19 (H) — **이 앱을 켠 동안** 도구 판정을 이미 물어본 모델들.
 * 판정은 설정에 남는데 틀렸을 때 되돌릴 손잡이가 화면에 없다(문맥 초과를 미지원으로 오독하면 멀쩡한 버블이 파일을 못 본다) — 그래서 **`none` 은 켠 동안만 믿고** 다시 켜면 한 번 더 묻는다.
 * 진짜 못 쓰는 모델은 생성 없이 즉시 거절돼 값이 거의 들지 않고, 잘못 찍힌 모델은 스스로 회복한다.
 */
const toolsProbedThisRun = new Set<string>();

/**
 * 이 턴에 도구를 실을 것인가 — **판정은 여기 한 곳에서만.**
 * 루트를 알아야 하고, 사람에게 물을 창구(권한 브로커)가 있어야 하며, `none` 판정은 **이번 실행에서 확인한 것일 때만** 막는다.
 */
export function shouldOfferTools(opts: {
  hasRoot: boolean;
  hasBroker: boolean;
  verdict?: 'unknown' | 'ok' | 'none';
  probedThisRun: boolean;
}): boolean {
  if (!opts.hasRoot || !opts.hasBroker) return false;
  if (opts.verdict === 'none' && opts.probedThisRun) return false;
  return true;
}

// ─── §5.19 (D) 로컬 세션의 시스템 프롬프트 · 슬래시 명령 ───

/**
 * §5.19 (D) — 이 턴의 시스템 프롬프트. **순서가 중요하다** — 엔진은 앞부분이 같으면 지난 계산을 이어 쓴다(`--cache-reuse`).
 * 안 변하는 것(프로젝트 안내·규칙·카드 지시문·기억 브리핑)을 앞에, 턴마다 바뀌는 live preamble(엣지·목표·의도 선언)을 뒤에 둔다 — 뒤집으면 매 턴 전체 재계산(로컬에선 수십 초).
 * `rules` 는 보통 `contextSummary` 안에 있다(§5.5 주입원 `agentRules`). 주입선이 없는 경로(시험·옛 호출)에서만 따로 붙여 규칙이 통째로 빠지지 않게 한다.
 */
export function buildLocalSystemPrompt(
  contextSummary?: string,
  livePreamble?: string,
  rules?: string,
): string {
  const stable = contextSummary?.trim() ?? '';
  const volatile = livePreamble?.trim() ?? '';
  const fallbackRules = stable ? '' : (rules?.trim() ?? '');
  return [stable, fallbackRules, volatile].filter((s) => s.length > 0).join('\n\n');
}

/** §5.19 (D) — 로컬 세션이 **자기가 처리하는** 슬래시 명령. */
export interface LocalSlashCommand {
  kind: 'clear' | 'compact' | 'context' | 'unsupported';
  /** `/compact 결정만 남겨라` 처럼 뒤에 붙은 말. 없으면 빈 문자열. */
  arg: string;
  /** 원문 — `unsupported` 를 사람에게 말해 줄 때 쓴다. */
  name: string;
}

/**
 * 우리가 처리할 슬래시인가. 슬래시가 아니면 `null`(그대로 모델에게 간다).
 * 로컬 갈림은 슬래시를 가로채는 `composeTurnPrompt` 앞에서 빠지므로, 여기서 받지 않으면 `/clear` 조차 사용자 말로 모델에게 간다.
 * 모르는 슬래시는 모델에게 넘기지 않고 **모른다고 말한다** — 넘기면 모델이 지시문으로 읽고 엉뚱한 일을 한다.
 */
export function parseLocalSlash(text: string): LocalSlashCommand | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('/')) return null;
  const m = /^\/([a-zA-Z][\w-]*)\s*([\s\S]*)$/.exec(trimmed);
  if (!m) return null;
  const name = (m[1] ?? '').toLowerCase();
  const arg = (m[2] ?? '').trim();
  if (name === 'clear' || name === 'reset') return { kind: 'clear', arg, name };
  if (name === 'compact') return { kind: 'compact', arg, name };
  if (name === 'context') return { kind: 'context', arg, name };
  return { kind: 'unsupported', arg, name };
}

/** 모르는 슬래시에 대한 답 — 되는 것을 함께 말해 준다(막다른 답을 주지 않는다). */
export function unsupportedSlashMessage(name: string): string {
  return `[local] /${name} is a Claude CLI command and does not exist for local models. Available here: /clear (start over), /compact (fold the conversation into a summary), /context (what is loaded right now).`;
}

// ─── §5.19 (D) 접기 — 버리기 전에 요약한다 ───

/**
 * 요약을 시킬 때 쓰는 말. **무엇을 남겨야 하는지**를 못 박는다 — 그냥 "요약해"라고 하면
 * 작은 모델은 줄거리만 쓰고 결정·파일 경로·미해결 과제를 버린다. 그건 접은 게 아니라 잃은 것이다.
 */
const COMPACT_PROMPT = [
  'Summarize the conversation below so that another assistant can continue the work without reading it.',
  'Keep, in this order: (1) what the user asked for and any constraints they set,',
  '(2) decisions already made, (3) files and paths that were read or changed,',
  '(4) what is still unfinished or was about to happen next.',
  'Drop pleasantries and tool output that no longer matters. Write plain prose, no headings, under 400 words.',
  '',
  '--- conversation ---',
].join('\n');

/** 접은 결과가 이력에 앉을 때의 모양. 사람이 봐도 "여기부터는 요약"임이 보여야 한다. */
function foldedMessage(summary: string, foldedCount: number): ChatMessage {
  return {
    role: 'user',
    content: `[summary of the earlier ${String(foldedCount)} messages in this conversation]\n${summary.trim()}`,
  };
}

/**
 * 엔진에게 대화를 한 문단으로 접게 시킨다. 못 접으면 `null`(부르는 쪽이 버린다).
 * 스트림을 쓰지 않는다 — 사람에게 보일 말이 아니라 이력에 앉힐 값이다.
 */
async function summarizeMessages(
  port: number,
  messages: readonly ChatMessage[],
  contextSize: number,
  signal?: AbortSignal,
  charsPerToken: number = LOCAL_CHARS_PER_TOKEN,
  instruction: string = COMPACT_PROMPT,
): Promise<string | null> {
  if (messages.length === 0) return null;
  // 접을 대상 자체가 창보다 크면 접기도 못 한다 — 뒤쪽(최근)을 남기고 잘라서 넣는다.
  const room = Math.floor(Math.floor(contextSize * 0.5) * charsPerToken);
  const kept = capHistoryForContext(messages, room);
  const transcript = kept
    .map((m) => {
      const calls = m.tool_calls?.length ? ` [called ${m.tool_calls.map((c) => c.function.name).join(', ')}]` : '';
      return `${m.role}:${calls} ${m.content}`.trim();
    })
    .join('\n');
  try {
    const res = await fetch(`http://127.0.0.1:${String(port)}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: `${instruction}\n${transcript}` }],
        stream: false,
        max_tokens: LOCAL_COMPACT_MAX_TOKENS,
      }),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = body.choices?.[0]?.message?.content?.trim() ?? '';
    return text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

/**
 * §5.19 (D) — 문맥이 넘쳤을 때 **지난 이력을 한 문단으로 접은** 사본. 못 접으면 `null`(부르는 쪽이 덜어 내기로 간다 — 접기는 유일한 길이 아니다).
 * 덜면 그 대화는 없던 일이 되고, 접으면 줄어든 채 남는다 — "아까 말한 그거"에 답할 수 있느냐가 갈린다.
 */
export async function compactMessagesForRetry(
  port: number,
  messages: readonly ChatMessage[],
  keepFrom: number,
  contextSize: number,
  signal?: AbortSignal,
  charsPerToken: number = LOCAL_CHARS_PER_TOKEN,
): Promise<ChatMessage[] | null> {
  const head = messages[0]?.role === 'system' ? 1 : 0;
  const limit = Math.max(head, Math.min(keepFrom, messages.length));
  if (limit - head < 2) return null; // 접을 만한 지난 이력이 없다
  const summary = await summarizeMessages(port, messages.slice(head, limit), contextSize, signal, charsPerToken);
  if (!summary) return null;
  return [...messages.slice(0, head), foldedMessage(summary, limit - head), ...messages.slice(limit)];
}

/** §5.19 (J) ② 인계 — 새 창에 넘길 메모를 쓰게 할 때의 말. 요약과 달리 "다음에 무엇을 하나"가 주인이다. */
const HANDOFF_PROMPT = [
  'Write a handoff note so that a fresh assistant with an empty context can finish the work below.',
  'Use these headings: Goal (the user request, verbatim if short), Done so far, Files touched (paths),',
  'Next steps (numbered, smallest first), Open questions. Keep paths and names exact. Under 350 words.',
  '',
  '--- conversation ---',
].join('\n');

/**
 * §5.19 (J) ② `handoff` — 지난 이력과 이번 턴을 인계 메모 한 장으로 바꾼 새 대화. 못 쓰면 `null`(부르는 쪽이 가리기로 버틴다).
 * 요약 위에 요약을 쌓지 않는다 — 새 대화는 메모 + 원래 요청 하나로 시작한다.
 */
export async function handoffMessages(
  port: number,
  messages: readonly ChatMessage[],
  prompt: string,
  contextSize: number,
  signal?: AbortSignal,
  charsPerToken: number = LOCAL_CHARS_PER_TOKEN,
): Promise<ChatMessage[] | null> {
  const head = messages[0]?.role === 'system' ? 1 : 0;
  if (messages.length - head < 3) return null;
  const note = await summarizeMessages(port, messages.slice(head), contextSize, signal, charsPerToken, HANDOFF_PROMPT);
  if (!note) return null;
  return [
    ...messages.slice(0, head),
    { role: 'user', content: `[handoff note — the earlier context was replaced by this note]\n${note.trim()}\n\n[the request to continue]\n${prompt}` },
  ];
}

/**
 * §5.19 (D) — `/compact`. 사용자가 직접 접으라고 했을 때. 결과는 **사람에게 보일 한 줄**이다.
 * 접을 것이 없거나 모델이 못 접으면 그 사실을 그대로 말한다(조용히 아무 일도 안 하지 않는다).
 */
export async function compactLocalSession(
  subAgentId: string,
  modelId: string,
  contextSize: number,
  instructions?: string,
): Promise<string> {
  const session = loadSessionFile(subAgentId);
  const history = session.messages;
  if (history.length < 2) return '[local] nothing to compact yet — this conversation is still short';
  const ac = new AbortController();
  running.set(subAgentId, ac);
  let inst: LoadedModel | null = null;
  try {
    inst = await ensureLoaded(modelId, contextSize, ac.signal);
    ac.signal.throwIfAborted();
    const want = instructions?.trim();
    // 사용자가 "무엇을 남겨라"를 덧붙이면 그 말이 기본 지침보다 뒤에 와서 마지막 말이 된다.
    const source: ChatMessage[] = want
      ? [...history, { role: 'user', content: `When summarizing, pay special attention to: ${want}` }]
      : history;
    const summary = await summarizeMessages(inst.port, source, inst.contextSize, ac.signal, session.charsPerToken);
    ac.signal.throwIfAborted();
    if (!summary) return '[local] could not compact — the model did not produce a summary. Nothing was lost.';
    saveHistory(subAgentId, [foldedMessage(summary, history.length)]);
    return `[local] compacted ${String(history.length)} messages into one summary (${String(summary.length)} chars). The conversation continues from here.`;
  } catch (err) {
    if (ac.signal.aborted) return '[local] compaction cancelled. Nothing was lost.';
    return `[local] could not compact — ${err instanceof Error ? err.message : String(err)}. Nothing was lost.`;
  } finally {
    if (running.get(subAgentId) === ac) running.delete(subAgentId);
    if (inst) releaseModel(inst);
  }
}

/**
 * §5.19 (D) — `/context`. **지금 이 대화에 무엇이 실려 있는가.** 클로드 경로의 같은 이름 명령이
 * 하는 일을 로컬에서도 한다 — 다만 세는 것은 우리가 실제로 보내는 것들이다.
 */
export function describeLocalContext(subAgentId: string, systemPrompt: string, contextSize: number): string {
  const ctx = contextSize > 0 ? contextSize : LOCAL_DEFAULT_CONTEXT_SIZE;
  const session = loadSessionFile(subAgentId);
  const history = session.messages;
  const sysChars = systemPrompt.length;
  const histChars = estimateMessageChars(history);
  const toolChars = JSON.stringify(LOCAL_TOOL_DEFS).length;
  const total = sysChars + histChars + toolChars;
  const approxTokens = Math.round(total / (session.charsPerToken ?? LOCAL_CHARS_PER_TOKEN));
  const pct = Math.round((approxTokens / ctx) * 100);
  return [
    `[local] context window ${String(ctx)} tokens · roughly ${String(approxTokens)} in use (~${String(pct)}%)`,
    `  instructions (rules, cards, goal, memory): ${String(sysChars)} chars`,
    `  conversation so far (${String(history.length)} messages): ${String(histChars)} chars`,
    `  tool definitions: ${String(toolChars)} chars`,
    '  (characters are exact; token counts are an estimate — the gauge in the status bar uses the engine\'s own number)',
  ].join('\n');
}

/**
 * `/clear`. 이력을 지운다 — 지운 양을 말해 주지 않으면 사용자는 먹었는지 모른다.
 * 잰 비·계획 상태는 남긴다(§5.19 (J) — 릴레이가 회차마다 이 명령을 쏜다). 원문 보관·KV 파일은 함께 지운다.
 */
export function clearLocalSession(subAgentId: string, projectRoot?: string): string {
  const session = loadSessionFile(subAgentId);
  const had = session.messages.length;
  if (session.plan || session.charsPerToken !== undefined) saveSessionFile(subAgentId, { ...session, messages: [] });
  else clearLocalHistory(subAgentId);
  if (projectRoot) void clearFullToolOutputs(projectRoot, subAgentId);
  void clearKvFiles(subAgentId);
  return had > 0
    ? `[local] cleared ${String(had)} messages. This conversation starts fresh from the next prompt.`
    : '[local] this conversation was already empty';
}

// ─── 모델 인스턴스 풀 ───

interface LoadedModel {
  modelId: string;
  modelPath: string;
  port: number;
  /**
   * 이 인스턴스가 **실제로** 뜬 문맥 크기. 요청값과 다를 수 있다 — 모델의 학습 문맥보다 크게
   * 잡으면 엔진이 조용히 깎기 때문에(`exceeds the training context of the model - capping`),
   * 우리가 먼저 깎아 두고 그 값을 예산·게이지의 진실로 쓴다.
   */
  contextSize: number;
  requestedContext: number;
  child: ChildProcess | null;
  preparing: boolean;
  abort: AbortController;
  lastUsedAt: number;
  /** 준비될 때까지 기다릴 약속. 여러 버블이 동시에 물어도 한 번만 띄운다. */
  ready: Promise<void>;
  /** 지금 이 인스턴스를 쓰고 있는 턴 수 — 0 이 아니면 내리지 않는다. */
  busy: number;
  /** §5.19 (J) — 뜰 때 실린 엔진 프로필(`localAssistEngineProfile`). 다른 프로필을 원하면 다시 띄운다. */
  profile: string;
  /** 유휴 해제까지(ms) — 이 인스턴스를 쓴 버블 중 가장 긴 값. */
  idleMs: number;
  /** `--slot-save-path` 로 떴는가(이어하기). */
  slotSave: boolean;
  /** 마지막으로 이 엔진에서 턴을 돈 세션 — 유휴 저장이 그 세션의 KV 를 남긴다. */
  lastSubId?: string;
  /** 뜬 뒤 아직 턴을 안 돌았다 — 이때만 KV 를 복원한다(돌고 난 뒤의 캐시가 더 새것이다). */
  fresh: boolean;
  /** KV 저장 중 — 같은 인스턴스를 두 번 내리지 않는다. */
  saving?: boolean;
}

/** 이 엔진에 실린 마지막 세션의 KV 를 남긴다(이어하기). 실패는 조용히 넘긴다 — 다음 턴이 처음부터 읽으면 된다. */
async function saveSlotBeforeUnload(m: LoadedModel): Promise<void> {
  if (!m.slotSave || !m.lastSubId || !m.child || m.child.exitCode !== null) return;
  const ok = await saveKvSlot(m.port, kvFileName(m.modelPath, m.contextSize, m.profile, m.lastSubId));
  logger.info(`[localRunner] kv save for ${m.lastSubId} on ${m.modelId}: ${ok ? 'ok' : 'skipped'}`);
}

const loaded = new Map<string, LoadedModel>();
let loadLock: Promise<void> = Promise.resolve();
let poolLifetime = new AbortController();
const available = new Set<() => void>();

function notifyAvailable(): void {
  for (const wake of available) wake();
  available.clear();
}

function releaseModel(inst: LoadedModel): void {
  inst.busy = Math.max(0, inst.busy - 1);
  inst.lastUsedAt = Date.now();
  notifyAvailable();
}

function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(new Error('local model preparation canceled'));
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

function waitAvailable(signal?: AbortSignal): Promise<void> {
  let wake: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => { wake = resolve; available.add(wake); });
  return abortable(promise, signal).finally(() => available.delete(wake));
}

/** 지금 메모리에 올라가 있는 모델 id 들(§5.19 (F) 표시용). */
export function listLoadedModels(): string[] {
  return [...loaded.keys()];
}

/**
 * §5.25 (G-2) — 이 모델을 올려 둔 엔진의 포트. 안 올라가 있으면 `null`.
 * 준비 중일 수도 있다 — 부르는 쪽은 응답이 없으면 다음 근거로 넘어간다.
 */
export function loadedModelPort(modelId: string): number | null {
  return loaded.get(modelId)?.port ?? null;
}

/** §5.25 (G-2) — 이 모델을 올려 둔 엔진이 실제로 뜬 문맥 크기. 안 올라가 있으면 `null`. */
export function loadedModelContext(modelId: string): number | null {
  return loaded.get(modelId)?.contextSize ?? null;
}

async function freePort(from: number): Promise<number> {
  for (let p = from; p < from + 200; p += 1) {
    const ok = await new Promise<boolean>((resolve) => {
      const srv = net.createServer();
      srv.once('error', () => resolve(false));
      srv.once('listening', () => srv.close(() => resolve(true)));
      srv.listen(p, '127.0.0.1');
    });
    if (ok) return p;
  }
  throw new Error('no free port for local engine');
}

/**
 * 뜨자마자 죽었을 때 16진수 대신 **사람이 읽을 원인과 할 일**을 붙인다. Windows 는 이미지를 못 매핑하면 종료 코드로 NTSTATUS 를 준다.
 * `0xC000007B`(`code=3221225595`)는 사실상 설치가 반쯤 풀렸다는 뜻이라 "엔진 다시 설치"까지 문장에 넣는다
 * (2026-08-20 실측: `llama-server-impl.dll` 이 9,982,976B 중 6,361,270B 만 남아 있었다).
 */
function describeExit(code: number | null): string {
  if (code === null) return 'engine exited before ready';
  const status = code >>> 0; // NTSTATUS 는 부호 없는 32비트로 읽어야 뜻이 보인다
  const hex = `0x${status.toString(16).toUpperCase().padStart(8, '0')}`;
  if (status === 0xc000007b) {
    return `engine executable is damaged (${hex}) — the engine install is incomplete, remove and reinstall the engine`;
  }
  if (status === 0xc0000135 || status === 0xc0000139) {
    return `engine is missing a required library (${hex}) — remove and reinstall the engine`;
  }
  return `engine exited before ready (code=${String(code)} ${hex})`;
}

async function waitHealthy(port: number, child: ChildProcess, deadline: number, stderrTail: () => string, signal: AbortSignal): Promise<void> {
  for (;;) {
    signal.throwIfAborted();
    if (child.exitCode !== null || child.signalCode !== null) {
      // 엔진이 남긴 마지막 말을 함께 싣는다 — 지금까지 이건 debug 로그로만 흘러
      //   사용자에게는 닿지 않았다(모델 로드 실패 사유가 대부분 여기 적힌다).
      const tail = stderrTail();
      throw new Error(`${describeExit(child.exitCode)}${tail ? ` — ${tail}` : ''}`);
    }
    if (Date.now() > deadline) throw new Error('engine boot timeout');
    // 준비 판정은 한 엔드포인트에 걸지 않는다 — `/health` 는 `--help` 에 문서화돼 있지 않아
    //   빌드에 따라 사라질 수 있고(실측 b10502 의 --help 에 없다), 모델 로딩 중에는 503 을 준다.
    //   우리가 실제로 쓸 OpenAI 호환 표면(`/v1/models`)이 200 이면 그때가 진짜 준비된 때다.
    for (const probe of ['/health', '/v1/models']) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}${probe}`, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.min(2000, deadline - Date.now())))]),
        });
        await res.body?.cancel();
        if (res.ok && child.exitCode === null && child.signalCode === null) return;
      } catch {
        /* 아직 안 떴다 */
      }
    }
    await abortable(new Promise<void>((r) => setTimeout(r, 400)), signal);
  }
}

function unload(modelId: string): void {
  const m = loaded.get(modelId);
  if (!m) return;
  loaded.delete(modelId);
  m.abort.abort();
  try {
    if (m.child) terminateChildTree(m.child);
  } catch {
    /* 이미 죽었으면 그만 */
  }
  logger.info(`[localRunner] unloaded ${modelId}`);
  notifyAvailable();
}

/** 전부 내린다(앱 종료 시). */
export function unloadAllLocalModels(): void {
  poolLifetime.abort();
  poolLifetime = new AbortController();
  for (const id of [...loaded.keys()]) unload(id);
}

// 유휴 언로드 — 30초마다 훑어 오래 안 쓴 인스턴스를 내린다. 이어하기가 켜진 엔진은 내리기 전에 KV 를 남긴다.
const idleTimer = setInterval(() => {
  const now = Date.now();
  for (const [id, m] of loaded) {
    if (m.preparing || m.saving || m.busy > 0 || now - m.lastUsedAt <= m.idleMs) continue;
    if (!m.slotSave) { unload(id); continue; }
    m.saving = true;
    void saveSlotBeforeUnload(m).finally(() => {
      // 저장하는 사이에 누가 다시 물었으면 내리지 않는다.
      if (loaded.get(id) === m && m.busy === 0) unload(id);
      m.saving = false;
    });
  }
}, 30_000);
if (typeof idleTimer.unref === 'function') idleTimer.unref();

/** 엔진이 그 인자를 **몰라서** 죽었나. 모르는 CLI 플래그는 무시가 아니라 즉시 종료다 — 옛 빌드가 `--reasoning-budget` 를 모르면 모델이 통째로 안 뜬다. */
function isUnknownArgError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /invalid argument|unknown argument|unrecognized|error while handling argument/i.test(msg);
}

/**
 * §5.19 (D) — 엔진에 **얹기만 하는** 선택 플래그(없어도 돌고, 있으면 낫다). **순서가 곧 버리는 순서**다(앞이 먼저 버려진다).
 * 옛 빌드는 모르는 플래그에서 즉시 종료하므로 가치 낮은 것부터 빼며 다시 띄운다 — 캐시 재사용은 빠르기 문제지만 사고 상한은 빈 답이냐의 문제라 마지막까지 붙든다.
 */
export interface EngineExtraFlag {
  id: string;
  flag: string;
  value?: (contextSize: number) => string;
  /** 인자 여러 개짜리 묶음(있으면 `flag`/`value` 대신 이것을 싣는다). */
  args?: (contextSize: number) => string[];
  /** §5.19 (J) 끝까지 돕기가 얹은 묶음 — 그 조합으로 못 뜨면 이것들만 빼고 다시 띄운다. */
  assist?: true;
}

/** §5.19 (J) ② — 끝까지 돕기 엔진 묶음을 사다리 맨 앞에 올린다(가치가 가장 선택적이라 먼저 버려진다). */
export function assistEngineExtras(assist: LocalAssistOptions | undefined): EngineExtraFlag[] {
  return localAssistEngineArgs(assist, localHostFacts()).map((g) => ({
    id: g.id,
    flag: g.args[0] ?? g.id,
    args: () => g.args,
    assist: true as const,
  }));
}

export const ENGINE_EXTRA_FLAGS: readonly EngineExtraFlag[] = [
  { id: 'cache-reuse', flag: '--cache-reuse', value: () => String(LOCAL_ENGINE_CACHE_REUSE) },
  { id: 'thinking-cap', flag: '--reasoning-budget', value: (ctx) => String(localThinkingBudget(ctx)) },
];

/** §5.19 (D) — 자동 배치가 남길 VRAM 여유를 `step` 단계만큼 넓힌다(0 = 엔진 기본). 맨 앞에 붙여 모르는 판이면 가장 먼저 빠지게 한다. */
function withFitMargin(extras: readonly EngineExtraFlag[], step: number): readonly EngineExtraFlag[] {
  const mib = step > 0 ? LOCAL_FIT_RETRY_MARGINS_MIB[step - 1] : undefined;
  return mib === undefined ? extras : [{ id: 'fit-target', flag: '--fit-target', value: () => String(mib) }, ...extras];
}

/** 이 조합으로 엔진을 띄울 때의 인자. **인자를 만드는 곳은 여기 한 곳뿐이다.** */
export function buildEngineArgs(
  modelPath: string,
  port: number,
  contextSize: number,
  gpuLayers: number | 'auto',
  extras: readonly EngineExtraFlag[],
): string[] {
  const args = [
    '-m', modelPath,
    '--host', '127.0.0.1',
    '--port', String(port),
    '--parallel', '1',
    '-c', String(contextSize),
    '-ngl', String(gpuLayers),
  ];
  for (const e of extras) {
    if (e.args) args.push(...e.args(contextSize));
    else args.push(e.flag, e.value?.(contextSize) ?? '');
  }
  return args;
}

/**
 * 선택 플래그를 전부 얹어 띄우고, 모르는 플래그를 만나면 앞에서부터 하나씩 빼며 다시 띄운다. 끝까지 안 되면 플래그 문제가 아니므로 그대로 올린다.
 * 새 플래그가 옛 설치를 죽이지 않게 한다(§4 CLI 플래그 소실과 같은 계열).
 */
async function bootWithFlagFallback(
  boot: (gpuLayers: number | 'auto', extras: readonly EngineExtraFlag[]) => Promise<ChildProcess>,
  gpuLayers: number | 'auto',
  modelName: string,
  initialExtras: readonly EngineExtraFlag[] = ENGINE_EXTRA_FLAGS,
  onAssistDropped?: () => void,
): Promise<ChildProcess> {
  let extras: readonly EngineExtraFlag[] = initialExtras;
  for (;;) {
    try {
      return await boot(gpuLayers, extras);
    } catch (err) {
      // Older builds accept numeric -ngl only. Keep optional flags for that retry.
      if (gpuLayers === 'auto' && /invalid|stoi|stoul|integer|number/i.test(String(err))) {
        gpuLayers = 999;
        continue;
      }
      // §5.19 (J) — 끝까지 돕기 조합(예: 이 장치에서 안 되는 KV 양자화)으로 못 떴으면 그 묶음만 빼고 다시.
      //   메모리 부족은 아래 사다리(창 줄이기)의 몫이라 여기서 삼키지 않는다.
      if (!isUnknownArgError(err) && !isLocalMemoryError(err) && extras.some((e) => e.assist)) {
        extras = extras.filter((e) => !e.assist);
        logger.warn(`[localRunner] ${modelName} did not start with the assist engine options — retrying without them`, err);
        onAssistDropped?.();
        continue;
      }
      if (!isUnknownArgError(err) || extras.length === 0) throw err;
      const dropped = extras[0];
      extras = extras.slice(1);
      logger.warn(
        `[localRunner] engine does not know ${dropped?.flag ?? '?'} — rebooting ${modelName} without it`,
      );
    }
  }
}

/**
 * 모델을 올려 둔 인스턴스를 얻는다. 이미 있으면 쓰고, 상한을 넘으면 가장 오래 안 쓴 것을 내린다.
 * 엔진 자동 GPU 배치부터 CPU 실행본까지 차례로 시도한다. 준비 중이거나 사용 중인 모델은 빼앗지 않고 반납을 기다린다.
 */
/** §5.19 (J) — 엔진을 띄울 때의 조건. 비우면(접기·출력 점검) 이미 뜬 것을 프로필과 무관하게 쓴다. */
interface LoadOptions {
  profile?: string;
  extras?: readonly EngineExtraFlag[];
  idleMs?: number;
  slotSave?: boolean;
  /** 다른 버블이 쓰는 엔진이 비기를 기다리게 됐을 때 한 번. */
  onWait?: (holderModelId: string) => void;
  /** 끝까지 돕기 묶음을 빼고서야 떴을 때 한 번. */
  onAssistDropped?: () => void;
  /** `--cpu-moe` 로는 메모리가 모자라 자동 배치로 돌렸을 때 한 번. */
  onMoeDropped?: () => void;
}

/** 쓰는 중인 엔진을 내려야 해서 기다려야 한다 — 준비 잠금을 쥔 채 기다리지 않으려고 던진다(§5.19 (J) ①7). */
class WaitForModel extends Error {
  constructor(readonly holder: string) {
    super(`waiting for ${holder}`);
  }
}

function matchesRequest(m: LoadedModel, requestedContext: number, profile: string | undefined): boolean {
  return m.requestedContext === requestedContext && (profile === undefined || m.profile === profile);
}

function adoptLoadOptions(m: LoadedModel, opts: LoadOptions): void {
  if (opts.idleMs !== undefined) m.idleMs = Math.max(m.idleMs, opts.idleMs);
}

async function ensureLoaded(
  modelId: string,
  context: number,
  signal?: AbortSignal,
  opts: LoadOptions = {},
): Promise<LoadedModel> {
  const live = signal ? AbortSignal.any([signal, poolLifetime.signal]) : poolLifetime.signal;
  const requested = normalizeLocalContext(context);
  let told = false;
  for (;;) {
    live.throwIfAborted();
    // 이미 뜬 같은 엔진은 잠금 없이 쓴다 — 다른 모델의 준비를 기다리는 줄 뒤에 세우지 않는다.
    const cur = loaded.get(modelId);
    if (cur && matchesRequest(cur, requested, opts.profile)) {
      if (cur.preparing) { await abortable(cur.ready, live); continue; }
      cur.busy += 1;
      cur.lastUsedAt = Date.now();
      adoptLoadOptions(cur, opts);
      return cur;
    }
    // Hold the lock through preparation and reserve busy before releasing it. Otherwise a
    // second request can evict the just-loaded model before its first caller starts using it.
    const before = loadLock;
    let unlock: () => void = () => undefined;
    loadLock = new Promise<void>((resolve) => { unlock = resolve; });
    let waiter: Promise<void> | null = null;
    let holder = '';
    try {
      await abortable(before, live);
      live.throwIfAborted();
      try {
        const inst = await loadModel(modelId, requested, live, opts);
        inst.busy += 1;
        adoptLoadOptions(inst, opts);
        return inst;
      } catch (err) {
        if (!(err instanceof WaitForModel)) throw err;
        holder = err.holder;
        // 깨우는 신호를 놓치지 않게 잠금을 놓기 **전에** 줄을 선다.
        waiter = waitAvailable(live);
      }
    } finally {
      // A canceled waiter must not release the next waiter ahead of the current owner.
      void before.then(unlock);
    }
    if (!told) {
      told = true;
      opts.onWait?.(holder);
    }
    await waiter;
  }
}

export function normalizeLocalContext(context: number): number {
  return Number.isFinite(context) && context > 0
    ? Math.min(LOCAL_CONTEXT_MAX, Math.max(LOCAL_CONTEXT_MIN, Math.floor(context)))
    : LOCAL_DEFAULT_CONTEXT_SIZE;
}

export function isLocalMemoryError(error: unknown): boolean {
  return /out of (?:device |host |gpu |system )?memory|insufficient memory|not enough memory|failed to allocate|cannot allocate|allocation failed|bad_alloc|VK_ERROR_OUT_OF_DEVICE_MEMORY|cudaMalloc/i.test(String(error));
}

async function loadModel(
  modelId: string,
  requestedContext: number,
  signal?: AbortSignal,
  opts: LoadOptions = {},
): Promise<LoadedModel> {
  for (;;) {
    signal?.throwIfAborted();
    const cur = loaded.get(modelId);
    if (cur && matchesRequest(cur, requestedContext, opts.profile)) {
      await cur.ready;
      cur.lastUsedAt = Date.now();
      return cur;
    }
    // 쓰는 중인 엔진을 내려야 한다 — 여기서 기다리지 않고 부른 쪽이 잠금을 놓고 기다린다.
    if (cur && cur.busy > 0) throw new WaitForModel(modelId);
    if (cur) unload(cur.modelId);
    if (loaded.size < LOCAL_MODEL_MAX_LOADED) break;
    const victim = [...loaded.values()].filter((m) => m.busy === 0).sort((a, b) => a.lastUsedAt - b.lastUsedAt)[0];
    if (victim) {
      // 이어하기가 켜진 엔진은 비켜 주기 전에 KV 를 남긴다 — 그 버블이 돌아오면 처음부터 읽지 않는다.
      await saveSlotBeforeUnload(victim);
      if (victim.busy === 0) unload(victim.modelId);
      continue;
    }
    throw new WaitForModel([...loaded.keys()][0] ?? modelId);
  }
  const candidates = getEngineCandidates();
  if (candidates.length === 0) throw new Error('local engine is not installed');
  const model = findModel(modelId);
  if (!model) throw new Error(`model not found: ${modelId}`);
  // 쪼개진 모델은 조각이 다 있어야 열린다 — 여기서 막지 않으면 엔진이 `code=1` 로 죽을 뿐 무엇이 없는지 알 길이 없다.
  // 부속 파일(mmproj·MTP 헤드)은 혼자 열면 엔진이 뻗는다(2026-08-20 실측: 텐서 18개 MTP 헤드 → `0xC0000005`).
  if (model.companion === true) {
    throw new Error(
      `"${model.name}" is a companion file (projector / draft head), not a standalone model — pick a full model instead`,
    );
  }
  if (model.missingParts && model.missingParts.length > 0) {
    throw new Error(
      `model is incomplete — missing ${String(model.missingParts.length)} of ${String(model.partCount ?? 0)} parts (${model.missingParts.slice(0, 3).join(', ')}). Download the model again so every part is fetched.`,
    );
  }

  // 학습 문맥보다 크게 잡아 봐야 엔진이 깎는다 — 우리가 먼저 깎아 두면 화면 숫자가 사실이 된다.
  const meta = readLocalGgufMeta(model.path);
  const trained = meta.contextLength;
  let contextSize = trained && trained > 0 ? Math.min(requestedContext, trained) : requestedContext;
  if (contextSize !== requestedContext) {
    logger.info(`[localRunner] ${model.name} trained context is ${String(trained ?? 0)} — using it instead of ${String(requestedContext)}`);
  }

  const lifetime = new AbortController();
  signal = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
  const port = await freePort(LOCAL_ENGINE_PORT_BASE);
  let serverBin = candidates[0]!.serverBin;

  const boot = async (gpuLayers: number | 'auto', extras: readonly EngineExtraFlag[]): Promise<ChildProcess> => {
    signal?.throwIfAborted();
    const damaged = truncatedImages(path.dirname(serverBin));
    if (damaged.length > 0) throw new Error(`engine install is incomplete: ${damaged.slice(0, 5).join(', ')} — reinstall the engine`);
    // 생각 상한(빈 답 방지)·캐시 재사용(앞을 자른 뒤 재평가 방지)은 **얹기만 하는** 것이라
    //   모르는 빌드에서는 위 사다리가 하나씩 빼 준다.
    const args = buildEngineArgs(model.path, port, contextSize, gpuLayers, extras);
    logger.info(
      `[localRunner] booting ${model.name} port=${port} ngl=${gpuLayers} extras=${extras.map((e) => e.id).join(',') || 'none'}`,
    );
    const child = spawn(serverBin, args, {
      cwd: path.dirname(serverBin),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      ...processGroupSpawnOptions(),
    });
    placeholder.child = child;
    const failed = new AbortController();
    // ENOENT / EACCES emit error without a useful exitCode. Always attach a listener.
    child.on('error', (error) => failed.abort(error));
    child.stdout?.resume();
    let tail = '';
    child.stderr?.on('data', (d: Buffer) => {
      const s = d.toString();
      if (s.trim()) logger.debug(`[llama-server] ${s.trim().slice(0, 400)}`);
      tail = (tail + s).slice(-4000);
    });
    try {
      const bootSignal = signal ? AbortSignal.any([signal, failed.signal]) : failed.signal;
      await waitHealthy(port, child, Date.now() + LOCAL_ENGINE_BOOT_TIMEOUT_MS, () => tail.trim(), bootSignal);
      return child;
    } catch (err) {
      const stopped = new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null || !child.pid) { resolve(); return; }
        child.once('exit', () => resolve());
      });
      terminateChildTree(child);
      // Do not start a fallback while the failed instance still owns its GPU memory/port.
      await Promise.race([stopped, new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 2000);
        timer.unref();
      })]);
      throw err;
    }
  };

  let resolveReady: () => void = () => undefined;
  let rejectReady: (e: Error) => void = () => undefined;
  const ready = new Promise<void>((res, rej) => {
    resolveReady = res;
    rejectReady = rej;
  });
  // 아무도 이 약속을 기다리지 않을 수 있다 — 처음 부른 쪽이 예외로 빠지면 거절이 `unhandledRejection` 으로 튀어 메인 프로세스(서버 코어)를 흔든다(크래시 로그에 실제로 남았다).
  // 빈 catch 로 막는다. 진짜 실패는 아래에서 그대로 throw 된다.
  ready.catch(() => undefined);

  const placeholder: LoadedModel = {
    modelId,
    modelPath: model.path,
    port,
    contextSize,
    requestedContext,
    child: null,
    preparing: true,
    abort: lifetime,
    lastUsedAt: Date.now(),
    ready,
    busy: 0,
    profile: opts.profile ?? localAssistEngineProfile(undefined, false),
    idleMs: opts.idleMs ?? LOCAL_MODEL_IDLE_UNLOAD_MS,
    slotSave: opts.slotSave === true,
    fresh: true,
  };
  loaded.set(modelId, placeholder);
  // §5.19 (J) — 끝까지 돕기 묶음은 사다리 맨 앞(가장 먼저 버려진다). 이어하기는 KV 를 둘 폴더가 있어야 뜬다.
  const slotExtras: EngineExtraFlag[] = [];
  if (placeholder.slotSave) {
    fs.mkdirSync(localKvDir(), { recursive: true });
    slotExtras.push({ id: 'slot-save', flag: '--slot-save-path', value: () => localKvDir(), assist: true });
  }
  // `--cpu-moe` 는 엔진 자동 배치를 끈다(`tensor_buft_overrides already set by user`) — 전문가 가중치가 없는 모델은 층 분할만 잃는다.
  const requestedExtras = (opts.extras ?? []).filter((e) => e.id !== 'cpu-moe' || (meta.expertCount ?? 0) > 0);
  let bootExtras: EngineExtraFlag[] = [...requestedExtras, ...slotExtras, ...ENGINE_EXTRA_FLAGS];
  const assistDropped = (): void => {
    // 프로필은 요청값 그대로 둔다 — 바꾸면 다음 턴마다 "다르다"며 다시 띄우는 고리가 된다.
    // 다음 백엔드 시도도 같은 묶음으로 다시 실패하지 않게 사다리에서 함께 뺀다.
    bootExtras = bootExtras.filter((e) => !e.assist);
    placeholder.slotSave = false;
    opts.onAssistDropped?.();
  };

  try {
    let child: ChildProcess | undefined;
    let lastError: unknown;
    // Modern llama.cpp adjusts GPU offload to the device. Older builds fall back to
    // numeric -ngl in bootWithFlagFallback; CPU uses its own installed executable.
    const initialContext = contextSize;
    for (const candidate of candidates) {
      serverBin = candidate.serverBin;
      const attempts: Array<number | 'auto'> = candidate.backend === 'cpu' ? [0] : ['auto', 0];
      for (const layers of attempts) {
        // 앞 단계가 깎은 문맥을 물려받지 않는다 — 층이 달라지면 메모리 사정이 다르다.
        contextSize = initialContext;
        let marginStep = 0;
        for (;;) {
          try {
            child = await bootWithFlagFallback(boot, layers, model.name, withFitMargin(bootExtras, marginStep), assistDropped);
            break;
          } catch (err) {
            signal?.throwIfAborted();
            lastError = err;
            if (isLocalMemoryError(err)) {
              if (layers === 'auto' && bootExtras.some((e) => e.id === 'cpu-moe')) {
                // 자동 배치를 꺼 둔 탓일 수 있다 — 엔진은 VRAM 이 모자라면 전문가 가중치를 메모리로 먼저 내린다.
                bootExtras = bootExtras.filter((e) => e.id !== 'cpu-moe');
                logger.warn(`[localRunner] ${model.name} did not fit with --cpu-moe — retrying with automatic placement`);
                opts.onMoeDropped?.();
                continue;
              }
              // 문맥은 사용자가 고른 값이고 층은 엔진이 다시 나눌 수 있다 — 층부터 줄인다.
              if (layers === 'auto' && marginStep < LOCAL_FIT_RETRY_MARGINS_MIB.length) {
                marginStep += 1;
                logger.warn(`[localRunner] memory pressure — retrying ${model.name} with a larger GPU margin (step ${String(marginStep)})`);
                continue;
              }
              if (contextSize > LOCAL_CONTEXT_MIN) {
                contextSize = Math.max(LOCAL_CONTEXT_MIN, Math.floor(contextSize / 2));
                logger.warn(`[localRunner] memory pressure — retrying ${model.name} with context ${String(contextSize)}`);
                continue;
              }
            }
            logger.warn(`[localRunner] ${candidate.backend} ngl=${String(layers)} failed for ${model.name}`, err);
            break;
          }
        }
        if (child) break;
      }
      if (child) break;
    }
    if (!child) throw lastError ?? new Error('local engine could not load the model');
    placeholder.child = child;
    placeholder.contextSize = contextSize;
    child.on('close', () => {
      if (loaded.get(modelId) === placeholder) loaded.delete(modelId);
      notifyAvailable();
    });
    // The engine may cap the per-slot context further. Use what it actually loaded.
    try {
      const props = await fetch(`http://127.0.0.1:${port}/props`, { signal: AbortSignal.timeout(2000) });
      if (props.ok) {
        const data = await props.json() as { default_generation_settings?: { n_ctx?: number } };
        const actual = data.default_generation_settings?.n_ctx;
        if (typeof actual === 'number' && Number.isFinite(actual) && actual > 0) {
          placeholder.contextSize = Math.min(contextSize, Math.floor(actual));
        }
      } else await props.body?.cancel();
    } catch { /* Older builds need not expose /props. */ }
    signal?.throwIfAborted();
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(describeExit(child.exitCode));
    placeholder.preparing = false;
    resolveReady();
    return placeholder;
  } catch (err) {
    if (placeholder.child) terminateChildTree(placeholder.child);
    if (loaded.get(modelId) === placeholder) loaded.delete(modelId);
    notifyAvailable();
    const e = err instanceof Error ? err : new Error(String(err));
    rejectReady(e);
    throw e;
  }
}

// ─── 턴 실행 ───

/** §5.19 (H) — 도구 한 건을 실행해도 되는지 물었을 때의 답. */
export interface LocalToolVerdict {
  allowed: boolean;
  /** 거절 사유 — 모델에게 그대로 돌려줘 다음 수를 고르게 한다. */
  reason?: string;
}

export interface LocalTurnArgs {
  subAgentId: string;
  /** 사용자가 이번 턴에 친 말. */
  prompt: string;
  modelId: string;
  /** 에이전트 규칙 등 — 대화 맨 앞의 system 한 줄. */
  systemPrompt?: string;
  contextSize?: number;
  temperature?: number;
  /**
   * §5.19 (H) — 도구가 일할 **프로젝트 루트**. 없으면 도구를 아예 싣지 않는다
   * (어디를 고칠지 모르는 채로 파일 도구를 주는 것이 가장 위험하다).
   */
  projectRoot?: string;
  /**
   * §5.19 (H) — 이 모델이 도구를 쓰는지에 대한 **지금까지의 판정**. `'none'` 이면 이번 턴은
   * 도구 없이 간다(못 쓰는 모델에 매 턴 도구를 실어 보내 매번 거절당하지 않게).
   */
  toolSupport?: 'unknown' | 'ok' | 'none';
  /** 판정이 바뀌었을 때 한 번 — 호출자가 `AgentConfig.provider` 에 남긴다. */
  onToolSupport?: (support: 'ok' | 'none') => void;
  /**
   * §5.19 (H) — 도구 실행 **직전**에 부른다. 여기서 기존 권한 브로커가 팝업을 띄운다.
   * 없으면 도구를 싣지 않는다 — 아무도 안 묻는 채로 파일을 고치게 두지 않는다.
   */
  onToolRequest?: (toolName: string, toolInput: Record<string, unknown>) => Promise<LocalToolVerdict>;
  /** 스트림 한 조각이 나올 때마다. 화면은 이 이벤트만 보고 그린다. */
  onEvent: (eventType: StreamEventType, content: string) => void;
  /**
   * §5.19 (H) — 도구 카드용. `tool_use`/`tool_result` 는 `toolUseId` 로 짝지어야 화면이
   * 호출과 결과를 맞춰 그린다(§5.5 #17-27 ⑪ — 짝이 없으면 FIFO 로 밀린다).
   */
  onToolEvent?: (
    eventType: 'tool_use' | 'tool_result',
    content: string,
    toolName: string,
    toolUseId: string,
  ) => void;
  /**
   * §5.19 (D) — 이 왕복의 프롬프트가 몇 토큰이었나. 창이 얼마나 찼는지를 **넘치기 전에**
   * 보여 주기 위한 자리다(엔진이 공짜로 알려 주는 값이라 따로 세지 않는다).
   */
  onUsage?: (promptTokens: number, completionTokens: number, contextSize: number) => void;
  /**
   * §5.19 (H) — **서버가 대신 처리하는** 도구(`LOCAL_HOST_TOOLS`). 파일이 아니라 화면·설정을 움직이므로 밖으로 넘긴다 —
   * 러너는 엔진과 파일만 안다(목표창·질문 카드·권한 모드를 알면 러너가 서버 전체를 문다). 돌려주는 문자열이 그대로 도구 결과가 된다.
   */
  onHostTool?: (toolName: string, input: Record<string, unknown>) => Promise<string>;
  /**
   * §5.19 (H) — 이 도구 호출을 **훅 이벤트로도** 흘린다 — 클로드 세션처럼 그래프에 닿아 파일 노드·감사 원장·Bash 이력·서버 포트 감지가 생기게.
   * 도구 이벤트만 보낸다 — 생명주기(활성·종료)는 로컬 턴이 이미 관리하므로 또 보내면 주인이 둘이 되어 상태가 서로를 덮어쓴다.
   */
  onHookEvent?: (event: LocalHookToolEvent) => void;
  /** 턴이 끝나면 한 번. `error` 가 있으면 실패. `done` 은 성공으로 끝난 턴에만 싣는다. */
  onDone: (error?: string, done?: LocalTurnDoneInfo) => void;
  /** §5.19 (J) — 끝까지 돕기 옵션(엔진 묶음·정리·출력 상한·이어하기). 없으면 종전 동작. */
  assist?: LocalAssistOptions;
  /** §5.19 (J) 계획 먼저 — 승인 전 턴이면 그 계획 파일(프로젝트 상대). 그 파일 밖의 쓰기·셸을 막는다. */
  planGate?: { fileRel: string };
}

/**
 * §5.5 #17-12 ③-6 — 로컬 턴이 **왜** 끝났는지의 날것. 호출자가 `TurnStopReason` 으로 접는다.
 * 엔진의 낱말은 OpenAI 호환(`stop`·`length`·`content_filter`)이라 여기서 옮기지 않는다.
 */
export interface LocalTurnDoneInfo {
  /** 마지막 왕복의 `finish_reason`. */
  finishReason?: string;
  /** 도구 왕복 상한(`LOCAL_TOOL_MAX_ROUNDS`)에 닿아 멈췄다. */
  maxRounds?: boolean;
}

/**
 * §5.19 (D) — 이 이벤트를 화면 스트림에 실을 것인가.
 * `result` 는 이미 `text` 델타로 말풍선에 쌓인 본문이라, 또 흘리면 `ResultBlock` 이 같은 답을 두 번 그린다 — 클로드 경로(`parseStreamLine`)도 같은 이유로 버린다.
 * 본문은 사라지지 않는다 — 호출자가 `cmd.result`·`sub.lastResult` 에 남겨 스트림 없는 화면(명령 말풍선 인라인 결과)이 쓴다.
 */
export function isRenderableLocalEvent(eventType: StreamEventType): boolean {
  return eventType !== 'result';
}

/**
 * §5.19 (H) — 훅으로 흘릴 도구 이벤트 한 건. 훅 페이로드로 옮기기 쉬운 모양 그대로 둔다
 * (여기서 페이로드를 짓지 않는다 — 그러면 러너가 그래프 스키마를 알게 된다).
 */
export interface LocalHookToolEvent {
  phase: 'pre' | 'post';
  toolName: string;
  toolInput: Record<string, unknown>;
  /** 사후에만. 실행 결과 본문(거절 사유도 결과다). */
  toolResponse?: string;
  /** 실제 실행기의 구조화 결과. 미확인은 생략하며, 본문으로 성공을 추측하지 않는다. */
  toolIsError?: boolean;
  exitCode?: number;
  completionStatus?: 'interrupted' | 'declined';
  /** 호출과 결과를 짝짓는 키. 화면의 도구 카드가 쓰는 것과 같은 값. */
  toolUseId: string;
  cwd: string;
  /** 사후에만. 이 도구가 걸린 시간(ms). */
  durationMs?: number;
  /**
   * 사후에만, 있을 때만. 이 쓰기의 수정 이력 한 줄 — §5.25 (F) 코덱스 `apply_patch` 의 바뀐 덩어리.
   * 훅 페이로드에는 싣지 않는다(그래프가 아는 도구 입력 모양이 아니다) — 방출기가 노드를 세운 뒤 따로 붙인다.
   */
  fileEdit?: { id: string; oldString: string; newString: string };
}

/** 진행 중인 턴 — [중지]가 자식 kill 이 아니라 생성 중단이라 여기서 붙잡는다. */
const running = new Map<string, AbortController>();

/** §5.19 (D) — [중지]. 자식을 죽이지 않는다(모델은 다음 턴에 다시 쓴다). */
export function stopLocalTurn(subAgentId: string): boolean {
  const ac = running.get(subAgentId);
  if (!ac) return false;
  ac.abort();
  return true;
}

export function isLocalTurnRunning(subAgentId: string): boolean {
  return running.has(subAgentId);
}

/**
 * 한 턴을 돈다 — 이력을 싣고, 조각마다 `onEvent`, 끝에 이력을 저장한다. 던지지 않는다(호출자는 `onDone(error)` 만 본다).
 * §5.19 (H) **한 턴 = 여러 왕복** — 도구를 부르면 실행해 결과를 주고 다시 묻는다. 왕복은 `LOCAL_TOOL_MAX_ROUNDS` 에서 끊는다(끝이 없으면 사람이 못 끊는다).
 */
export function runLocalTurn(args: LocalTurnArgs): void {
  const { subAgentId, prompt, modelId, onEvent, onDone } = args;
  // 요청값. 실제 창은 모델의 학습 문맥에 눌릴 수 있어, 인스턴스가 뜨면 **그 값으로 갈아탄다**.
  let contextSize = args.contextSize && args.contextSize > 0 ? args.contextSize : LOCAL_DEFAULT_CONTEXT_SIZE;

  const ac = new AbortController();
  running.set(subAgentId, ac);

  void (async (): Promise<void> => {
    let assistant = '';
    let inst: LoadedModel | null = null;

    // 중지 경로에서도 붙잡힌 조각을 흘려보내야 하므로 try 바깥에 둔다.
    const stream = createStreamCoalescer((type, content) => onEvent(type, content));

    // 이 턴에서 새로 쌓인 이력(도구 왕복 포함). 끝에 통째로 이어 붙인다.
    const turnMessages: ChatMessage[] = [{ role: 'user', content: prompt }];
    const assist = args.assist;
    // §5.19 (J) ①2 — 이 대화의 글자/토큰 비. 왕복마다 엔진이 센 값으로 다시 잰다(모르면 종전 3).
    const storedRatio = loadSessionFile(subAgentId).charsPerToken;
    let charsPerToken = storedRatio ?? LOCAL_CHARS_PER_TOKEN;
    // 잰 적이 있을 때만 남긴다 — 짐작값(3)을 잰 값처럼 저장하면 다음 턴이 그것을 사실로 믿는다.
    let ratioMeasured = storedRatio !== undefined;
    // §5.19 (J) ② — 정리를 켠 세션은 **보낸 그대로** 남긴다(다음 턴의 앞부분이 이번 턴과 같아야 엔진 캐시가 산다).
    const persistSent = (assist?.tidyAt ?? 0) > 0;
    // 문맥을 넘기면 **잘라 낸 사본으로 갈아탄다**(§5.19 (D)) — 그래서 const 가 아니다.
    let messages: ChatMessage[] = [];
    const persist = (): void => {
      // §5.19 (D) — 이력은 스스로 줄지 않는다. 예산 안으로 접어 두지 않으면 **다음 턴이 첫
      //   요청부터** 문맥을 넘긴 채로 출발한다(그 순간 그 버블은 무엇을 쳐도 400 이 된다).
      const merged = persistSent && messages.length > 0
        ? messages.filter((m) => m.role !== 'system')
        : [...loadHistory(subAgentId), ...turnMessages];
      saveHistory(
        subAgentId,
        capHistoryForContext(merged, localHistoryBudget(contextSize, charsPerToken)),
        ratioMeasured ? charsPerToken : undefined,
      );
    };
    /** 이번 턴에 쌓인 한 줄 — 보낼 대화와 남길 이력 양쪽에(한쪽에만 남으면 짝 없는 도구 호출이 저장된다). */
    const record = (m: ChatMessage): void => {
      messages.push(m);
      turnMessages.push(m);
    };

    try {
      const slotSave = assist?.resume === true;
      inst = await ensureLoaded(modelId, contextSize, ac.signal, {
        profile: localAssistEngineProfile(assist, slotSave),
        extras: assistEngineExtras(assist),
        idleMs: localAssistIdleMs(assist),
        slotSave,
        onWait: (holder) => onEvent('system', `[local] waiting for the engine — ${holder} is still busy with another conversation. This turn starts as soon as it is free.`),
        onAssistDropped: () => onEvent('system', '[local] the engine could not start with the assist engine options on this PC — running without them this time'),
        onMoeDropped: () => onEvent('system', '[local] the model did not fit with MoE experts kept on the CPU — letting the engine place it automatically this time'),
      });
      ac.signal.throwIfAborted();
      // 예산·게이지·절단이 전부 이 값을 먹는다 — 요청값이 아니라 **실제로 뜬 창**이 진실이다.
      contextSize = inst.contextSize;
      inst.lastUsedAt = Date.now();
      // §5.19 (J) 이어하기 — 막 뜬 엔진에만 이 세션의 KV 를 되살린다(돌고 난 엔진의 캐시가 더 새것이다).
      if (inst.fresh && inst.slotSave) {
        const restored = await restoreKvSlot(inst.port, kvFileName(inst.modelPath, inst.contextSize, inst.profile, subAgentId));
        if (restored) onEvent('system', '[local] restored this conversation from the saved cache — it does not have to be read again from the start');
      }
      inst.fresh = false;
      inst.lastSubId = subAgentId;

      const history = loadHistory(subAgentId);
      const sys = args.systemPrompt?.trim();
      if (sys) messages.push({ role: 'system', content: sys });
      messages.push(...history, turnMessages[0]!);

      // 직전 왕복의 프롬프트 토큰 수. 답 예산과 문맥 게이지가 이 값을 쓴다(모르면 undefined).
      let lastPromptTokens: number | null = null;
      // 옛 엔진은 `stream_options` 를 모를 수 있다 — 그때만 한 번 빼고 다시 던진다.
      let askUsage = true;
      // 빈 답 안내가 "얼마를 다 썼는지"를 말하려면 마지막으로 실제 요청한 값이 루프 밖에도 있어야 한다.
      let lastAnswerBudget = localAnswerBudget(contextSize);

      // §5.19 (H) — 도구를 실을 조건: 루트를 알고, 물어볼 곳이 있고, 못 쓴다고 판정되지 않았을 것.
      const root = args.projectRoot?.trim() ?? '';
      const probedThisRun = toolsProbedThisRun.has(modelId);
      let useTools = shouldOfferTools({
        hasRoot: root.length > 0,
        hasBroker: !!args.onToolRequest,
        ...(args.toolSupport ? { verdict: args.toolSupport } : {}),
        probedThisRun,
      });
      // 판정 통지는 **턴에 한 번** — 왕복마다 부르면 같은 값이 여러 번 방송된다(도구 왕복 세 번이면 세 번, 실측).
      // 이번 실행에서 아직 안 물었으면 결과를 꼭 알린다 — 설정에 남은 지난 판정이 틀렸을 수 있고, 이것이 바로잡는 유일한 통지다.
      let supportReported = (args.toolSupport === 'ok' || args.toolSupport === 'none') && probedThisRun;
      // **이 모델에서 도구가 실제로 통한 적이 있는가.** 통한 뒤에 온 오류는 "도구를 못 쓴다"의
      //   근거가 될 수 없다 — 그때 강등하면 멀쩡한 모델의 파일 접근을 영영 끊는다.
      let toolsProven = args.toolSupport === 'ok';
      // 이 턴에서 **같은 도구를 같은 인자로** 몇 번 돌렸나. 왕복을 넘어 살아야 하므로 루프 밖이다.
      const repeatSeen = new Map<string, number>();
      // 문맥 초과로 되돌아가 자른 횟수. 끝을 안 두면 못 줄이는 이력 앞에서 무한히 맴돈다.
      let trims = 0;
      // §5.19 (D) ⑥ — 이 턴에 **이미 접었는가.** 접기는 왕복 한 번을 더 쓰므로 한 턴에 한 번만
      //   시도하고, 그래도 넘치면 그때부터는 덜어 낸다.
      let compacted = false;
      let finishReason: string | null = null;
      let hitMaxRounds = false;
      // §5.19 (J) ② 정리 — 인계·요약은 턴에 한 번, 가리기 알림도 턴에 한 번(같은 줄이 화면을 채우지 않게).
      let handedOff = false;
      let summarizedForTidy = false;
      let maskNoticed = false;
      let stoppedToAsk = false;
      const toolDefsChars = JSON.stringify(LOCAL_TOOL_DEFS).length;
      const promptCharsNow = (): number => estimateMessageChars(messages) + (useTools ? toolDefsChars : 0);

      for (let round = 0; round < LOCAL_TOOL_MAX_ROUNDS; round += 1) {
        ac.signal.throwIfAborted();
        // §5.19 (J) ② — 넘친 뒤(400)가 아니라 넘치기 **전에** 정리한다. 로컬은 거절 한 번이 프롬프트 전체 재계산이다.
        if (assist?.tidyAt) {
          const estimate = Math.ceil(promptCharsNow() / charsPerToken);
          if (shouldTidyContext(estimate, contextSize, assist.tidyAt)) {
            const pct = Math.round((estimate / contextSize) * 100);
            const method = assist.tidyMethod ?? 'mask';
            if (method === 'ask') {
              onEvent('system', `[local] the context is about ${String(pct)}% full (${String(estimate)} of ${String(contextSize)} tokens). Nothing was lost — to keep going, send /compact to fold it, /clear to start fresh, or raise this bubble's context size.`);
              stoppedToAsk = true;
              break;
            }
            let tidied = false;
            if (method === 'handoff' && !handedOff) {
              handedOff = true;
              const fresh = await handoffMessages(inst.port, messages, prompt, contextSize, ac.signal, charsPerToken);
              ac.signal.throwIfAborted();
              if (fresh) {
                messages = fresh;
                turnMessages.length = 0;
                turnMessages.push(...fresh.filter((m) => m.role !== 'system'));
                tidied = true;
                onEvent('system', `[local] the context reached about ${String(pct)}% — handed the work off to a fresh context with a summary note`);
              }
            }
            if (!tidied) {
              const masked = maskOldToolResults(messages, LOCAL_TIDY_KEEP_RECENT_GROUPS, LOCAL_TIDY_MASK_MIN_CHARS);
              if (masked.masked > 0) {
                const swap = new Map<ChatMessage, ChatMessage>(messages.map((m, i) => [m, masked.messages[i] ?? m]));
                messages = masked.messages;
                const remapped = turnMessages.map((m) => swap.get(m) ?? m);
                turnMessages.length = 0;
                turnMessages.push(...remapped);
                if (!maskNoticed) {
                  maskNoticed = true;
                  onEvent('system', `[local] the context reached about ${String(pct)}% — replaced ${String(masked.masked)} older tool outputs with short placeholders to keep going`);
                }
              }
              if (method === 'summarize' && !summarizedForTidy
                && shouldTidyContext(Math.ceil(promptCharsNow() / charsPerToken), contextSize, assist.tidyAt)) {
                summarizedForTidy = true;
                const folded = await compactMessagesForRetry(
                  inst.port, messages, messages.length - turnMessages.length, contextSize, ac.signal, charsPerToken,
                );
                ac.signal.throwIfAborted();
                if (folded && estimateMessageChars(folded) < estimateMessageChars(messages)) {
                  const before = messages.length;
                  messages = folded;
                  onEvent('system', `[local] the context is still near its limit — folded the earlier ${String(before - folded.length + 1)} messages into a summary`);
                }
              }
            }
          }
        }
        // 답 예산은 **왕복마다 다시 잡는다** — 도구 결과가 쌓여 프롬프트가 커진 만큼 답의 몫이
        //   줄어야 창 끝에 닿아 답이 잘리지 않는다(§5.19 (D) `localAnswerBudget`).
        const answerBudget = localAnswerBudget(contextSize, lastPromptTokens ?? undefined);
        lastAnswerBudget = answerBudget;
        const body: Record<string, unknown> = {
          messages,
          stream: true,
          max_tokens: answerBudget,
          // §5.19 (J) ①3 — 프롬프트를 읽는 동안 진행을 받는다(모르는 엔진은 이 칸을 무시한다).
          return_progress: true,
        };
        // 이번 요청이 실은 글자 수 — 엔진이 센 토큰 수와 견줘 이 대화의 비를 잰다.
        const sentChars = promptCharsNow();
        // 이 요청의 프롬프트가 몇 토큰이었는지 받아 온다 — 문맥 게이지와 답 예산이 이걸 먹는다.
        if (askUsage) body['stream_options'] = { include_usage: true };
        if (typeof args.temperature === 'number') body['temperature'] = args.temperature;
        if (useTools) body['tools'] = LOCAL_TOOL_DEFS;

        const res = await fetch(`http://127.0.0.1:${inst.port}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: ac.signal,
        });
        if (!res.ok || !res.body) {
          const raw = await res.text().catch(() => '');
          const info = classifyEngineError(res.status, raw);
          logger.info(
            `[localRunner] ${modelId} engine ${String(res.status)} (${info.kind}): ${info.message.slice(0, 200)}`,
          );

          // ① 문맥 초과 — §5.19 (D) "컨텍스트를 넘기면 잘라 주는 일도 우리 몫이다."
          //   모델의 흠도 도구의 흠도 아니다. 오래된 이력을 덩이째 덜고 같은 요청을 다시 던진다.
          if (info.kind === 'context-overflow') {
            const keepFrom = messages.length - turnMessages.length;

            // ⑥ **버리기 전에 접는다.** 덜어 내면 그 대화는 없던 일이 되지만, 접으면 줄어든 채로
            //   남아 "아까 말한 그거"에 답할 수 있다. 접기가 안 되면 아래 덜어 내기로 내려간다.
            if (!compacted) {
              const folded = await compactMessagesForRetry(inst.port, messages, keepFrom, contextSize, ac.signal, charsPerToken);
              compacted = true;
              if (folded && estimateMessageChars(folded) < estimateMessageChars(messages)) {
                const before = messages.length;
                messages = folded;
                onEvent(
                  'system',
                  `[local] the conversation outgrew the ${String(info.contextTokens ?? contextSize)}-token context — folded the earlier ${String(before - folded.length + 1)} messages into a summary to keep going`,
                );
                logger.info(`[localRunner] ${modelId} folded ${String(before - folded.length + 1)} messages into a summary`);
                continue;
              }
            }
            const trimmed =
              trims < CONTEXT_TRIM_MAX_RETRIES
                ? trimHistoryForRetry(messages, keepFrom, overflowDropChars(info, estimateMessageChars(messages), contextSize, charsPerToken))
                : null;
            if (trimmed) {
              const freed = estimateMessageChars(messages) - estimateMessageChars(trimmed);
              trims += 1;
              messages = trimmed;
              // 말은 **한 번만** 한다 — 되던질 때마다 같은 줄을 흘리면 화면이 그것으로 찬다.
              if (trims === 1) {
                onEvent(
                  'system',
                  `[local] the conversation still does not fit the ${String(info.contextTokens ?? contextSize)}-token context — dropping the oldest turns to continue`,
                );
              }
              logger.info(`[localRunner] ${modelId} trimmed ${String(freed)} chars of history (trim ${String(trims)})`);
              continue;
            }
            // 더 덜 것이 없다 = 이번 턴 하나가 이미 창보다 크다. 사람이 할 수 있는 일을 말해 준다.
            throw new Error(
              `${info.message} — this single turn already fills the context window; raise this bubble's context size or ask for less at once`,
            );
          }

          // ② 도구를 모르는 모델 — §5.19 (H) 의 강등. **엔진이 그렇게 말했을 때만** 내린다.
          //   도구가 한 번이라도 통한 뒤에 온 오류는 도구 탓이 아니므로 낙인을 찍지 않는다.
          if (useTools && (info.kind === 'no-tools' || (!toolsProven && info.kind === 'other'))) {
            toolsProbedThisRun.add(modelId);
            useTools = false;
            args.onToolSupport?.('none');
            supportReported = true;
            onEvent('system', '[local] this model does not support tools — continuing without file access');
            continue;
          }

          // ③ `stream_options` 를 모르는 옛 엔진일 수 있다 — 얹기만 하는 것이라 빼고 다시 던진다
          //   (CLI 플래그 사다리와 같은 규율: 새로 더한 것이 옛 설치를 죽이면 안 된다).
          if (askUsage) {
            askUsage = false;
            logger.warn(`[localRunner] ${modelId} rejected stream_options — retrying without usage reporting`);
            continue;
          }

          // ④ 그 밖 — 지어내지 않고 엔진이 한 말을 그대로 올린다. `engine responded 400` 한 줄로는
          //   사용자도 우리도 무엇이 잘못됐는지 알 길이 없었다.
          throw new Error(`engine responded ${String(res.status)} — ${info.message}`);
        }
        if (useTools && !supportReported) {
          args.onToolSupport?.('ok');
          supportReported = true;
        }
        // 여기까지 왔다 = 도구를 실은 요청을 엔진이 받아 줬다. 다음 오류는 도구 탓이 아니다.
        if (useTools) {
          toolsProven = true;
          toolsProbedThisRun.add(modelId);
        }

        // SSE — `data: {...}` 줄 단위. `[DONE]` 이 끝 신호다.
        const calls = createToolCallAccumulator();
        let roundText = '';
        finishReason = null;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        // §5.19 (J) ①3 — "읽는 중" 은 왕복마다 한 번만(진행 줄이 여러 번 와도 화면엔 한 줄).
        let progressShown = false;
        for (;;) {
          const { done, value } = await reader.read();
          // Abort can race with an already buffered chunk (including the final one).
          // Do not publish old output after the user has stopped this turn.
          ac.signal.throwIfAborted();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let nl = buf.indexOf('\n');
          while (nl >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            nl = buf.indexOf('\n');
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (payload === '[DONE]') continue;
            const delta = parseChatDelta(payload);
            if (!delta) continue; // 조각난 줄은 다음 청크에서 이어진다
            if (delta.promptProgress && !progressShown) {
              progressShown = true;
              const fresh = delta.promptProgress.total - delta.promptProgress.cache;
              // 짧은 것은 말하지 않는다 — 금방 끝나는 읽기까지 알리면 화면이 그 줄로 찬다.
              if (fresh >= LOCAL_PREFILL_NOTICE_TOKENS) {
                onEvent('system', `[local] reading the prompt — ${String(fresh)} new tokens (${String(delta.promptProgress.cache)} reused from cache). On a slower PC this takes a while; it is working, not stuck.`);
              }
            }
            stream.push('thinking', delta.thinking);
            if (delta.text) {
              roundText += delta.text;
              assistant += delta.text;
              stream.push('text', delta.text);
            }
            if (delta.toolCalls.length > 0) calls.push(delta.toolCalls);
            if (delta.finishReason) finishReason = delta.finishReason;
            if (delta.promptTokens !== null) {
              lastPromptTokens = delta.promptTokens;
              const measured = calibrateCharsPerToken(sentChars, delta.promptTokens);
              if (measured !== null) {
                charsPerToken = measured;
                ratioMeasured = true;
              }
              args.onUsage?.(delta.promptTokens, delta.completionTokens ?? 0, contextSize);
            }
          }
        }
        stream.flush();
        inst.lastUsedAt = Date.now();

        const toolCalls = calls.collect();
        if (toolCalls.length === 0) break; // 도구를 안 불렀으면 이 턴은 여기서 끝이다

        // 이 왕복의 assistant 를 이력·문맥 양쪽에 남긴다 — 짝(assistant→tool)이 깨지면
        //   다음 요청에서 엔진이 "결과 없는 호출" 이라며 통째로 거절한다.
        const assistantMsg: ChatMessage = { role: 'assistant', content: roundText, tool_calls: toolCalls };
        messages.push(assistantMsg);
        turnMessages.push(assistantMsg);

        for (const call of toolCalls) {
          if (ac.signal.aborted) break;
          const toolName = call.function.name;
          const parsedArgs = parseToolArguments(call.function.arguments);
          const toolInput = parsedArgs.args;
          args.onToolEvent?.('tool_use', summarizeToolInput(toolName, toolInput), toolName, call.id);

          const repeated = repeatedCallNotice(repeatSeen, toolName, call.function.arguments);
          // §5.19 (J) 계획 먼저 — 승인 전에는 계획 파일 밖의 쓰기·셸을 사람에게 묻기 전에 막는다.
          const gateRefusal = args.planGate && root ? planGateRefusal(toolName, toolInput, root, args.planGate.fileRel) : null;

          // 훅 사전 이벤트 — 권한 판정 전에 낸다. 거절된 호출도 **시도된 일**이라 원장에 남아야
          //   하고, Bash 이력 엔트리도 여기서 만들어져야 사후 결과가 그 자리에 붙는다.
          const hookStartedAt = Date.now();
          // 엔진의 call.id 는 세션·왕복마다 재사용될 수 있다. 모델 메시지는 그대로 두고 훅만 분리한다.
          const hookToolUseId = `local-tool:${randomUUID()}`;
          args.onHookEvent?.({ phase: 'pre', toolName, toolInput, toolUseId: hookToolUseId, cwd: root });

          let resultBody: string;
          // 실행 전 거절·잘못된 인자도 성공한 절차로 채굴되면 안 된다.
          let toolIsError = true;
          let shellResult: Pick<LocalHookToolEvent, 'exitCode' | 'completionStatus'> = toolName === 'Bash' ? { completionStatus: 'declined' } : {};
          if (parsedArgs.error) {
            // 인자를 못 읽었으면 **그 사실**을 결과로 준다 — 빈 인자로 실행하면 모델은 도구가
            //   이상하다고 여기고 같은 깨진 JSON 을 다시 보낸다.
            resultBody = parsedArgs.error;
          } else if (!LOCAL_TOOL_NAMES.includes(toolName)) {
            // 없는 도구를 부르면 그 사실을 **결과로** 알린다(턴을 죽이지 않는다).
            resultBody = `unknown tool: ${toolName}. Available tools: ${LOCAL_TOOL_NAMES.join(', ')}`;
          } else if (repeated) {
            // 같은 호출을 되풀이하는 중 — 실행도 승인 요청도 하지 않는다(사람을 같은 팝업으로 괴롭히지 않는다).
            resultBody = repeated;
          } else if (gateRefusal) {
            resultBody = gateRefusal;
          } else {
            const verdict = await (args.onToolRequest?.(toolName, toolInput)
              ?? Promise.resolve<LocalToolVerdict>({ allowed: false, reason: 'no permission broker' }));
            // An approval may resolve just before stop but resume after it. Host tools
            // and file tools must not start; still close the attempted call's result.
            if (ac.signal.aborted) {
              resultBody = 'tool cancelled by user before execution';
            } else if (!verdict.allowed) {
              resultBody = `permission denied: ${verdict.reason ?? 'the user did not allow this tool call'}`;
            } else {
              if (LOCAL_HOST_TOOLS.includes(toolName)) {
                // 호스트 도구는 파일을 안 건드리므로 잘라 낼 것도 없다(돌아오는 건 짧은 확인 한 줄).
                resultBody = args.onHostTool
                  ? await args.onHostTool(toolName, toolInput)
                  : `${toolName} is not available in this session`;
                args.onHookEvent?.({
                  phase: 'post', toolName, toolInput, toolResponse: resultBody,
                  toolUseId: hookToolUseId, cwd: root, durationMs: Date.now() - hookStartedAt,
                });
                args.onToolEvent?.('tool_result', resultBody, toolName, call.id);
                const hostMsg: ChatMessage = { role: 'tool', content: resultBody, tool_call_id: call.id };
                messages.push(hostMsg);
                turnMessages.push(hostMsg);
                continue;
              }
              const outcome = await runLocalTool(toolName, toolInput, root, ac.signal);
              toolIsError = outcome.isError;
              shellResult = {
                ...(outcome.exitCode !== undefined ? { exitCode: outcome.exitCode } : {}),
                ...(outcome.completionStatus ? { completionStatus: outcome.completionStatus } : {}),
              };
              // 고정 상한(24,000자)은 16K 문맥의 절반을 한 번에 삼킨다 — 이 창이 감당할 몫으로
              //   한 번 더 접는다. 자른 사실은 `clipToolResult` 가 본문에 남긴다.
              // §5.19 (J) — 몫은 잰 글자/토큰 비와 출력 상한 옵션으로, 명령 출력은 앞·뒤를 남긴다(실패는 끝에 있다).
              const budget = localToolResultBudget(contextSize, charsPerToken, LOCAL_TOOL_OUTPUT_CAP_RATIO[assist?.toolOutputCap ?? 'normal']);
              resultBody = toolName === 'Bash' ? clipHeadTail(outcome.content, budget) : clipToolResult(outcome.content, budget);
              // 잘린 원문은 프로젝트 안에 두고 그 경로를 적는다 — 보관본을 다시 읽은 결과는 또 보관하지 않는다.
              const readingKept = toolName === 'Read' && /\.vibisual[\\/]local-outputs[\\/]/.test(String(toolInput['path'] ?? ''));
              if (assist?.keepFullOutput && resultBody !== outcome.content && !readingKept) {
                const kept = await saveFullToolOutput(root, subAgentId, outcome.content);
                if (kept) resultBody = `${resultBody}\n${savedOutputPointer(kept)}`;
              }
            }
          }

          args.onHookEvent?.({
            phase: 'post', toolName, toolInput, toolResponse: resultBody, toolIsError, ...shellResult,
            toolUseId: hookToolUseId, cwd: root, durationMs: Date.now() - hookStartedAt,
          });
          args.onToolEvent?.('tool_result', resultBody, toolName, call.id);
          const toolMsg: ChatMessage = { role: 'tool', content: resultBody, tool_call_id: call.id };
          messages.push(toolMsg);
          turnMessages.push(toolMsg);
        }

        if (ac.signal.aborted) break;
        if (round === LOCAL_TOOL_MAX_ROUNDS - 1) {
          hitMaxRounds = true;
          onEvent('system', `[local] stopped after ${String(LOCAL_TOOL_MAX_ROUNDS)} tool rounds — ask again to continue`);
        }
      }

      ac.signal.throwIfAborted();
      if (!assistant && !stoppedToAsk) {
        // 답이 비었는데 조용히 "완료"로 끝내면 사용자는 **아무 일도 안 일어난 것**으로 본다.
        //   왜 비었는지를 말해 주는 것이 최소한이다.
        onEvent(
          'system',
          finishReason === 'length'
            ? `[local] no answer — the model spent the whole ${String(lastAnswerBudget)}-token budget without finishing an answer`
            : `[local] no answer — the model produced no output (finish_reason=${finishReason ?? 'unknown'})`,
        );
        // 도구만 돌고 말이 없던 턴이라도 **도구 왕복은 남긴다** — 다음 턴이 무엇을 했는지 알아야 한다.
        if (turnMessages.length > 1) persist();
      } else if (!assistant) {
        // §5.19 (J) 멈추고 묻기 — 정리하지 않고 끝냈다. 여기까지 한 왕복은 남긴다.
        if (turnMessages.length > 1) persist();
      } else {
        // 빈 답을 이력에 남기면 다음 턴이 "아무 말도 안 한 나"를 문맥으로 물고 간다.
        record({ role: 'assistant', content: assistant });
        persist();
      }
      onEvent('result', assistant);
      onDone(undefined, {
        ...(finishReason ? { finishReason } : {}),
        ...(hitMaxRounds ? { maxRounds: true } : {}),
      });
    } catch (err) {
      const aborted = ac.signal.aborted;
      stream.flush(); // 붙잡아 둔 마지막 조각까지 화면에 보낸 뒤에 끝맺는다
      // The remaining calls in the last round were never executed. Pair them with
      // a result so the next turn cannot inherit an incomplete tool round.
      const closeOpenCalls = (reason: string): void => {
        let lastCalls = turnMessages.length - 1;
        while (lastCalls >= 0 && !turnMessages[lastCalls]?.tool_calls?.length) lastCalls -= 1;
        if (lastCalls < 0) return;
        const answered = new Set(turnMessages.slice(lastCalls + 1).map((message) => message.tool_call_id));
        for (const call of turnMessages[lastCalls]!.tool_calls ?? []) {
          if (!answered.has(call.id)) record({ role: 'tool', tool_call_id: call.id, content: reason });
        }
      };
      if (aborted) {
        // 중지는 실패가 아니다 — 여기까지 나온 말과 **도구 왕복**을 이력에 남겨 다음 턴이 이어지게 한다.
        closeOpenCalls('tool cancelled by user before completion');
        if (assistant) record({ role: 'assistant', content: assistant });
        if (turnMessages.length > 1) persist();
        onDone();
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error(`[localRunner] turn failed for ${subAgentId}`, err);
        // §5.19 (J) ①4 — 실패한 턴도 이미 한 일은 남긴다. 파일은 고쳤는데 대화가 그 일을 모르면 다음 턴이 같은 일을 다시 한다.
        if (turnMessages.length > 1) {
          closeOpenCalls(`tool not run — the turn failed: ${msg.slice(0, 300)}`);
          if (assistant) record({ role: 'assistant', content: assistant });
          persist();
        }
        // ⚠ 여기서 `onEvent('error', msg)` 를 **직접 뱉지 않는다.** 실패 카드는 `onDone(error)` 를 받은 `failCommand` 가 `[local] 원문` 봉투로 한 장만 낸다.
        // 여기서 또 흘리면 ① 카드가 두 장 ② 봉투가 없어 클라가 CLI 종료로 폴백해 로컬 실패를 "Claude CLI 가 예기치 않게 종료"로 잘못 말한다.
        onDone(msg);
      }
    } finally {
      if (running.get(subAgentId) === ac) running.delete(subAgentId);
      if (inst) releaseModel(inst);
    }
  })();
}

// ─── 받은 모델이 실제로 말을 하는지 (§5.19 (E)) ───

/** 점검용 생성 길이. 깨진 출력은 첫 줄부터 깨져 있으므로 길게 뽑을 이유가 없다. */
const OUTPUT_CHECK_TOKENS = 48;
/** 어떤 모델이든 답할 수 있고, 답이 사람 말인지 바로 보이는 질문. */
const OUTPUT_CHECK_PROMPT = 'Reply with one short sentence: what is 2 plus 3?';

/**
 * 사람이 읽을 수 있는 말인지 본다 — 엔진이 못 다루는 아키텍처는 파일이 온전해도 `????????`·`GGGGGGGG`·`<=@F75D=4:)%B!52F%` 같은 반복·기호를 뱉는다(2026-08-21 실측).
 * 멀쩡한 모델을 막지 않게 **좁게** 잡고, `true` 여도 알리기만 한다.
 */
export function looksDegenerate(sample: string): boolean {
  const text = sample.trim();
  if (text.length < 4) return true; // 아예 아무 말도 못 했다
  if (new Set(text).size <= 3) return true; // 같은 글자만 되풀이한다
  if (text.length >= 40) {
    // 사람 글에는 소문자·한글·가나·한자·띄어쓰기·문장부호가 섞인다. 기호 나열에는 없다.
    const friendly = text.match(/[a-z가-힣ぁ-んァ-ヶ一-龥\s.,!?'"]/gu)?.length ?? 0;
    if (friendly / text.length < 0.2) return true;
  }
  return false;
}

/** 이 모델의 구조를 읽어 판정을 장부에 남긴다 — 같은 구조는 두 번 확인할 필요가 없다. */
function rememberArch(modelPath: string, verdict: 'ok' | 'broken'): void {
  const arch = readLocalArchitecture(modelPath);
  if (!arch) return;
  recordArchVerdict(getEngineState().build ?? 'unknown', arch, verdict);
}

/** §5.19 (E) — 받자마자 한 번 말을 시켜 보고 결과를 남긴다. 받았다고 쓸 수 있는 것은 아니다(없으면 빈 답을 받고서야 안다). */
export async function verifyModelOutput(modelId: string): Promise<'ok' | 'broken' | 'skipped'> {
  const model = findModel(modelId);
  if (!model || model.companion === true || (model.missingParts?.length ?? 0) > 0) return 'skipped';
  let inst: LoadedModel | null = null;
  try {
    const timeout = AbortSignal.timeout(60_000);
    inst = await ensureLoaded(modelId, LOCAL_DEFAULT_CONTEXT_SIZE, timeout);
    const res = await fetch(`http://127.0.0.1:${inst.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: OUTPUT_CHECK_PROMPT }],
        stream: false,
        max_tokens: OUTPUT_CHECK_TOKENS,
      }),
      signal: timeout,
    });
    if (!res.ok) { await res.body?.cancel(); return 'skipped'; }
    const body = (await res.json()) as {
      choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
    };
    const message = body.choices?.[0]?.message;
    // 생각만 하고 끝난 모델도 있으므로 둘을 합쳐서 본다.
    const sample = `${message?.content ?? ''}${message?.reasoning_content ?? ''}`;
    if (sample.trim().length < 4) return 'skipped';
    const verdict = looksDegenerate(sample) ? 'broken' : 'ok';
    recordOutputCheck(modelId, model.sizeBytes, verdict);
    // One broken quantization says nothing about the rest of this model family.
    if (verdict === 'ok') rememberArch(model.path, verdict);
    logger.info(`[localRunner] output check ${model.name} -> ${verdict}`);
    return verdict;
  } catch (err) {
    // Without generated output there is no evidence of broken output. Driver errors,
    // memory pressure and timeouts must not blacklist an entire architecture.
    logger.warn(`[localRunner] output check skipped for ${modelId}`, err);
    return 'skipped';
  } finally {
    if (inst) releaseModel(inst);
  }
}

/** 모델 파일 경로를 미리 확인해 둔다(설정 화면이 "지금 고른 모델이 실제로 있는지"를 물을 때). */
export async function probeModelReadable(modelId: string): Promise<boolean> {
  const m = findModel(modelId);
  if (!m) return false;
  try {
    await fsp.access(m.path, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}
