/**
 * §4 (CMD ⑧·⑭) — CMD 버블 설정창이 고른 CLI 에 따라 갈리는 판정(DOM 없는 시험용). CLI 이름이 아니라 `CMD_CLI_KINDS` 표를 읽는다.
 */
import { resolveCmdCliKind, type AgentConfig, type AgentEngineKind, type AgentProvider } from '@vibisual/shared';

/** 아직 코덱스 칸을 저장한 적 없는 Codex CMD 가 그릴 값(전부 "코덱스 설정을 따름"). 렌더마다 새로 만들면 저장 콜백이 매번 바뀐다. */
const EMPTY_CODEX_PROVIDER: AgentProvider = { kind: 'codex-cli', modelId: '' };

export interface CmdCliView {
  /** 코덱스 칸(모델·강도·실행 설정)을 그린다 — 값은 `provider` 가 아니라 `cmdProvider` 에서 오고 거기로 간다. */
  isCodexCmd: boolean;
  /** 순수 셸 — 모델 칸이 가리킬 대상이 없다. */
  isShellOnly: boolean;
  /** 이 CLI 에는 아래 설정이 하나도 전달되지 않는다. */
  settingsIgnored: boolean;
  /** 이 창이 그릴 프로바이더. */
  provider: AgentProvider | undefined;
}

export function cmdCliView(
  config: Pick<AgentConfig, 'executionMode' | 'provider' | 'cmdProvider'> | null | undefined,
  cliKind: string | undefined,
): CmdCliView {
  if (config?.executionMode !== 'interactive-terminal') {
    return { isCodexCmd: false, isShellOnly: false, settingsIgnored: false, provider: config?.provider };
  }
  const row = resolveCmdCliKind(cliKind);
  const isCodexCmd = row.args === 'codex';
  return {
    isCodexCmd,
    isShellOnly: row.bin === '',
    settingsIgnored: row.args === 'none',
    provider: isCodexCmd ? (config.cmdProvider ?? EMPTY_CODEX_PROVIDER) : config.provider,
  };
}

/**
 * CLI 를 바꿀 때의 권한 모드. 엔진마다 기본이 달라(클로드의 기본 `auto` 는 코덱스에서 "승인 없이 실행"이다) 손대지 않은 기본값이면
 * 새 엔진의 기본으로 옮기고, 사용자가 고른 값이면 그대로 둔다.
 */
export function permissionModeForCliChange(input: {
  from: string | undefined;
  to: string | undefined;
  permissionMode: string;
  defaultFor: (engine: AgentEngineKind) => string;
}): string {
  const engineOf = (kind: string | undefined): AgentEngineKind => (resolveCmdCliKind(kind).args === 'codex' ? 'codex' : 'claude');
  const from = engineOf(input.from);
  const to = engineOf(input.to);
  if (from === to || input.permissionMode !== input.defaultFor(from)) return input.permissionMode;
  return input.defaultFor(to);
}
