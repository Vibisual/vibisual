import type { AgentConfig, AgentProvider, CmdCliKind } from '@vibisual/shared';
import {
  AGENT_CARD_ENV_AUTH, SESSION_KEYED_MAP_MAX, capMapSize, normalizeAgentProvider, resolveCmdCliKind,
} from '@vibisual/shared';
import { readCodexDeveloperInstructions } from './codexContextSources.js';
import { windowsSandboxUnsetFor } from './codexRunner.js';
import { prepareCodexCmdInstructions } from './subAgentManager.js';

/** 카드 신고 loopback 신원 — desktop 이 훅 리스너에서 받아 둔 값. */
export interface CmdCardIdentity {
  port: number;
  token: string;
  identityFile?: string;
}

/**
 * §4 (CMD ⑦·⑧·⑭) — PTY 에 싣는 소유자 태그와 카드 신원. 무엇을 싣는지는 `CMD_CLI_KINDS` 의 `caps` 가 정한다.
 * 실행 런처(§5.5 #17-20)와 `caps` 가 꺼진 CLI 에는 `VIBISUAL_OWNER_TERM_ID` 만 남는다 — 남의 프로세스가 우리 자식으로 읽히면 버블맵이 오염된다.
 */
export function buildCmdIdentityEnv(input: {
  cliKind: string | undefined;
  termId: string;
  agentId: string;
  subAgentId: string;
  isRunLauncher: boolean;
  card: CmdCardIdentity | null;
}): Record<string, string> {
  const row = resolveCmdCliKind(input.cliKind);
  const env: Record<string, string> = { VIBISUAL_OWNER_TERM_ID: input.termId };
  if (input.isRunLauncher) return env;
  if (row.caps.hooks && input.agentId) env['VIBISUAL_OWNER_AGENT_ID'] = input.agentId;
  if (row.caps.cards && input.card) {
    env['VIBISUAL_HOOK_PORT'] = String(input.card.port);
    env['VIBISUAL_HOOK_TOKEN'] = input.card.token;
    env['VIBISUAL_AGENT_ID'] = input.agentId;
    env['VIBISUAL_SUB_AGENT_ID'] = input.subAgentId;
    if (input.card.identityFile) env['VIBISUAL_HOOK_IDENTITY'] = input.card.identityFile;
    // 코덱스는 이름에 TOKEN 이 든 env 를 도구 셸에서 걸러 낸다 — 헤드리스와 같은 별칭을 함께 싣는다.
    if (row.args === 'codex') env[AGENT_CARD_ENV_AUTH] = input.card.token;
  }
  return env;
}

/** termId → 그 PTY 를 열 때의 CLI. 설정은 열려 있는 동안에도 바뀌므로 지금 설정이 아니라 연 순간의 값을 든다. */
const termKinds = new Map<string, CmdCliKind>();

export function noteCmdTermKind(termId: string, kind: CmdCliKind): void {
  termKinds.delete(termId);
  termKinds.set(termId, kind);
  capMapSize(termKinds, SESSION_KEYED_MAP_MAX);
}

/**
 * 이 훅을 낸 CLI. 기록 파일 이름이 먼저다 — 같은 셸에서 사람이 다른 CLI 를 직접 띄울 수 있다(코덱스 기록은 `rollout-*.jsonl`).
 * 이름을 두 구분자로 뗀다(`path.basename` 은 POSIX 에서 `\` 를 구분자로 보지 않는다).
 */
export function resolveCmdHookKind(termId: string | undefined, transcriptPath: unknown): CmdCliKind {
  if (typeof transcriptPath === 'string' && transcriptPath) {
    const name = transcriptPath.split(/[\\/]/).pop() ?? '';
    return /^rollout-.*\.jsonl$/.test(name) ? 'codex' : 'claude';
  }
  return (termId ? termKinds.get(termId) : undefined) === 'codex' ? 'codex' : 'claude';
}

/** 저장 요청의 `cmdProvider` 좁히기 — 코덱스 값만 받는다. */
export function normalizeCmdProvider(value: unknown): AgentProvider | undefined {
  const provider = normalizeAgentProvider(value);
  return provider?.kind === 'codex-cli' ? provider : undefined;
}

/** Codex CMD 를 열기 직전의 준비물 — 규칙 파일과, 이 폴더에서 코덱스가 읽을 설정을 보고 정하는 값들. */
export function prepareCodexCmdLaunch(
  agentId: string,
  config: AgentConfig,
  cwd: string,
  opts: { enforcementBlock?: string; platform?: NodeJS.Platform } = {},
): { codexInstructions: string | null; codexWindowsSandboxUnset: boolean } {
  const platform = opts.platform ?? process.platform;
  let nativeInstructions: string | null;
  try { nativeInstructions = readCodexDeveloperInstructions(cwd); } catch { nativeInstructions = null; }
  return {
    // 사용자의 값을 못 읽었으면 싣지 않는다 — 같은 키라 실으면 그 값을 지운다.
    codexInstructions: nativeInstructions === null
      ? null
      : prepareCodexCmdInstructions(agentId, config, { enforcementBlock: opts.enforcementBlock, nativeInstructions, platform }),
    codexWindowsSandboxUnset: windowsSandboxUnsetFor(cwd, platform),
  };
}
