import { EXTERNAL_INGRESS_VALUE, LOOPBACK_INGRESS_HEADER, type AgentConfig, type AgentProvider } from '@vibisual/shared';

/**
 * §4 「집 밖 접속의 경계」 (C) — 에이전트 설정은 창이 전량을 보내므로 경로만으로는 못 가른다. 지금 값과 견줘 PC 에서 할 수 있는 일이 달라지는 칸을 찾는다.
 * 나머지 경로는 리스너가 막는다(`mobileExternalPolicy.ts`). 표식은 그 리스너가 덮어써 심는다.
 */
export function isExternalIngress(req: { get(name: string): string | undefined }): boolean {
  return req.get(LOOPBACK_INGRESS_HEADER) === EXTERNAL_INGRESS_VALUE;
}

/** 견줄 칸과 읽는 법. 기본값을 명시로 보내는 창(`'allow'`·`[]`·`false`·`''`)이 "바꿨다"로 읽히지 않게 미설정으로 접는다. */
const GUARDED: Readonly<Record<string, (config: AgentConfig) => unknown>> = {
  permissionMode: (c) => c.permissionMode,
  permissionTimeoutPolicy: (c) => (c.permissionTimeoutPolicy === 'allow' ? undefined : c.permissionTimeoutPolicy),
  tools: (c) => sorted(c.tools),
  disallowedTools: (c) => sorted(c.disallowedTools),
  askTools: (c) => sorted(c.askTools),
  mcpServers: (c) => sorted(c.mcpServers),
  pluginDirs: (c) => sorted(c.pluginDirs),
  settingSources: (c) => sorted(c.settingSources),
  safeMode: (c) => c.safeMode,
  agentDefinitions: (c) => c.agentDefinitions,
  executionMode: (c) => (c.executionMode === 'headless' ? undefined : c.executionMode),
  cliKind: (c) => (c.cliKind === 'claude' ? undefined : c.cliKind),
  provider: (c) => providerAxes(c.provider),
  cmdProvider: (c) => providerAxes(c.cmdProvider),
};

/** 바꾸면 PC 에서 할 수 있는 일이 달라지는 칸 이름. 비어 있으면 집 밖에서도 저장한다. */
export function externalAgentConfigChanges(before: AgentConfig, after: AgentConfig): string[] {
  return Object.entries(GUARDED).filter(([, read]) => canonical(read(before)) !== canonical(read(after))).map(([name]) => name);
}

function sorted(list: readonly string[] | undefined): string[] | undefined {
  return list && [...new Set(list)].sort();
}

/** 모델·문맥 크기·누적 토큰은 견주지 않는다 — 실행 중에 스스로 바뀌는 칸이라 폰의 사본은 늘 조금 옛것이다. */
function providerAxes(provider: AgentProvider | undefined): unknown {
  return provider && {
    kind: provider.kind,
    networkAccess: provider.networkAccess,
    codexTools: provider.codexTools,
    relayVerifyCommand: provider.assist?.relayVerifyCommand,
  };
}

/** 키 순서와 빈 값에 흔들리지 않는 글자. */
function canonical(value: unknown): string {
  return JSON.stringify(compact(value)) ?? '';
}

function compact(value: unknown): unknown {
  if (value === null || value === false || value === '') return undefined;
  if (Array.isArray(value)) return value.length > 0 ? value.map(compact) : undefined;
  if (typeof value !== 'object') return value;
  const entries = Object.entries(value).map(([key, item]) => [key, compact(item)] as const)
    .filter(([, item]) => item !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}
