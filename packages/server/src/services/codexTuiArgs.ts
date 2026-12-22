import type { AgentProvider } from '@vibisual/shared';
import { buildCodexExecArgs } from './codexRunner.js';

/**
 * §4 (CMD ⑭) — Codex CMD 가 셸에 채울 `codex` TUI 인자. 설정 → 인자 변환은 헤드리스와 같은 `buildCodexExecArgs` 가 하고, 여기서는 TUI 가 받는 것만 남긴다
 * (`--json`·`--skip-git-repo-check` 는 `exec` 전용이라 TUI 에 주면 바로 종료된다).
 * 목록의 근거: `codex --help`·`codex resume --help`(0.167·0.177) + 공개 설정 문서(https://learn.chatgpt.com/docs/config-file/config-reference) +
 * 빈 `CODEX_HOME` 에서 `codex -c <키>=<값> features list` — 엉뚱한 값은 거부되고 우리가 싣는 값은 통과했다.
 */
const TUI_CONFIG_KEYS: ReadonlySet<string> = new Set([
  'model_reasoning_effort',
  'model_reasoning_summary',
  'model_verbosity',
  'model_auto_compact_token_limit',
  'web_search',
  'personality',
  'service_tier',
  'sandbox_workspace_write.network_access',
  'windows.sandbox',
]);

/** 턴 끝·승인 요청을 `OSC 9` 로 내보내게 한다. 초점 조건이 기본(`unfocused`)이면 보고 있는 탭의 상태가 안 바뀐다. */
export const CODEX_TUI_NOTIFY_ARGS: readonly string[] = [
  '-c', 'tui.notifications=true',
  '-c', 'tui.notification_method=osc9',
  '-c', 'tui.notification_condition=always',
];

export interface CodexTuiArgsInput {
  /** Codex CMD 의 코덱스 칸(`AgentConfig.cmdProvider`). 없으면 코덱스 설정 파일을 따른다. */
  provider?: AgentProvider;
  permissionMode?: string;
  /** 이어 열 대화 id(`sessions.json`). */
  resumeId?: string | null;
  /** `developer_instructions` 로 실을 본문(규칙 파일 안내). */
  instructions?: string | null;
  /** win32 에서 코덱스 설정 어디에도 `[windows] sandbox` 가 없다(`windowsSandboxUnsetFor`). */
  windowsSandboxUnset?: boolean;
  /** 공유 배경 서버를 쓰지 않는다 — 그 서버가 띄운 훅·셸에는 이 터미널의 env(소유자 태그·카드 신원)가 없다. */
  noDaemon?: boolean;
  platform: NodeJS.Platform;
}

export function buildCodexTuiArgs(input: CodexTuiArgsInput): string[] {
  const p = input.provider;
  const exec = buildCodexExecArgs({
    cwd: '',
    platform: input.platform,
    model: p?.modelId ?? '',
    permissionMode: input.permissionMode,
    reasoningEffort: p?.reasoningEffort,
    webSearch: p?.webSearch,
    networkAccess: p?.networkAccess,
    modelVerbosity: p?.modelVerbosity,
    reasoningSummary: p?.reasoningSummary,
    personality: p?.personality,
    serviceTier: p?.serviceTier,
    autoCompactTokenLimit: p?.autoCompactTokenLimit,
    windowsSandboxUnset: input.windowsSandboxUnset,
  });
  // 훅이 실어 온 값이다 — id 모양이 아니면 새 대화로 연다.
  const resumeId = input.resumeId && /^[A-Za-z0-9][\w-]*$/.test(input.resumeId) ? input.resumeId : null;
  const out: string[] = resumeId ? ['resume', resumeId] : [];
  if (input.noDaemon) out.push('--no-daemon');
  for (let i = 0; i + 1 < exec.length; i++) {
    const flag = exec[i];
    const value = exec[i + 1] as string;
    if (flag === '-C') { i++; continue; }
    if (flag === '-s' || flag === '-m') { out.push(flag, value); i++; continue; }
    if (flag !== '-c') continue;
    i++;
    const eq = value.indexOf('=');
    const key = value.slice(0, eq);
    const raw = value.slice(eq + 1);
    if (key === 'approval_policy') out.push('-a', raw);
    else if (TUI_CONFIG_KEYS.has(key)) out.push('-c', `${key}=${bareTomlWord(raw)}`);
  }
  out.push(...CODEX_TUI_NOTIFY_ARGS);
  const instructions = input.instructions?.trim();
  if (instructions) out.push('-c', `developer_instructions=${tomlString(instructions)}`);
  // 제어 글자가 하나라도 남으면 셸이 그 자리에서 줄을 실행한다 — Enter 는 사람의 몫이다(§4).
  // eslint-disable-next-line no-control-regex
  return out.map((arg) => arg.replace(/[\u0000-\u001f\u007f]+/g, ' '));
}

/** `"fast"` → `fast`. TOML 로 안 읽히는 값은 글자 그대로 받는다(`--help`) — 셸 줄에 안쪽 따옴표를 남기지 않는다. */
function bareTomlWord(raw: string): string {
  const word = /^"([A-Za-z][\w-]*)"$/.exec(raw)?.[1];
  return word && !/^(?:true|false|inf|nan)$/.test(word) ? word : raw;
}

/** 한 줄짜리 TOML 문자열. 개행은 `\n` 이스케이프로 남는다 — 실제 개행이면 셸이 그 자리에서 실행한다. */
function tomlString(text: string): string {
  // eslint-disable-next-line no-control-regex
  if (!/['\u0000-\u001f\u007f]/.test(text)) return `'${text}'`;
  return JSON.stringify(text).replace(/\u007f/g, '\\u007f');
}

/**
 * 앱 전용 코덱스 판이 `--no-daemon` 을 아는가(0.167 도움말에서 확인). 사용자가 고른 실행본은 판을 모르므로 붙이지 않는다 —
 * 모르는 플래그는 실행을 죽인다.
 */
export function managedCodexHasNoDaemon(managedBin: string | null | undefined): boolean {
  const m = /[\\/]versions[\\/](\d+)\.(\d+)\./.exec(managedBin ?? '');
  if (!m) return false;
  const major = Number(m[1]);
  return major > 0 || Number(m[2]) >= 167;
}
