import type { PlatformName } from './pathCase.js';

/** Claude uses Git Bash on Windows; Codex uses Windows PowerShell 5.1. */
export type AgentRuleShell = 'posix' | 'powershell';
export function agentRuleShell(engine: 'claude' | 'codex' | 'local', platform: PlatformName): AgentRuleShell {
  return engine === 'codex' && platform === 'win32' ? 'powershell' : 'posix';
}

// The alias carries only our per-launch credential through Codex's default TOKEN-name filter.
// Explicit user include/exclude filters still apply. Never put its value in prompts or CLI args.
export const AGENT_CARD_ENV_AUTH = 'VIBISUAL_HOOK_AUTH';
export const AGENT_AUTH_POSIX = '${VIBISUAL_TOKEN:-$VIBISUAL_HOOK_AUTH}';

/** Every tool invocation starts a fresh shell, so every snippet needs this header. */
export function agentPowershellHead(serverBase: string): string[] {
  return [
    "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8",
    `$B = if ($env:VIBISUAL_BASE) { $env:VIBISUAL_BASE } else { '${serverBase.replace(/'/g, "''")}' }`,
    `$H = @{ 'x-vibisual-hook-token' = $(if ($env:VIBISUAL_TOKEN) { "$env:VIBISUAL_TOKEN" } else { "$env:${AGENT_CARD_ENV_AUTH}" }) }`,
    'function Send($Method, $Uri, $Type, $Text) { $a = @{ Method = $Method; Uri = $Uri; Headers = $H }; if ($null -ne $Text) { $a.ContentType = "$Type; charset=utf-8"; $a.Body = [Text.Encoding]::UTF8.GetBytes($Text) }; try { Invoke-RestMethod @a } catch { $r = $_.Exception.Response; if (-not $r) { throw }; $d = if ($_.ErrorDetails.Message) { $_.ErrorDetails.Message } else { (New-Object IO.StreamReader $r.GetResponseStream()).ReadToEnd() }; throw "HTTP $([int]$r.StatusCode) $d" } }',
  ];
}

/**
 * §4 (CMD ⑭) — CMD 카드 규약에 덧붙이는 코덱스 몫. 코덱스는 이름에 TOKEN 이 든 env 를 도구 셸에 넘기지 않아
 * 공통 문서의 `$VIBISUAL_HOOK_TOKEN` 이 비어 보이고, Windows 에서는 bash heredoc 예시가 통하지 않는다.
 */
export function buildCodexCmdCardAddendum(platform: PlatformName): string {
  const powershell = agentRuleShell('codex', platform) === 'powershell';
  const ref = powershell ? `$env:${AGENT_CARD_ENV_AUTH}` : `$${AGENT_CARD_ENV_AUTH}`;
  const lines = [
    '## 코덱스 터미널의 카드 전송',
    `이 셸에는 \`VIBISUAL_HOOK_TOKEN\` 이 보이지 않는다. 같은 값이 \`${ref}\` 에 있으니 카드 규칙의 토큰 자리에 그것을 쓰고, 값이 있으면 HTTP 로 보낸다(마커는 값이 없을 때만). 토큰 값을 본문에 옮겨 적지 마라.`,
  ];
  if (powershell) {
    lines.push(
      '명령은 PowerShell 에서 돈다. curl heredoc 예시 대신 아래 모양으로 보내고, 주소 끝과 필드는 카드 종류에 맞게 바꾼다.',
      '```powershell',
      "$Body = @{ agentId = $env:VIBISUAL_AGENT_ID; subAgentId = $env:VIBISUAL_SUB_AGENT_ID; did = @('완료한 일'); userActions = @('사용자가 할 일') } | ConvertTo-Json -Depth 8",
      `Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$env:VIBISUAL_HOOK_PORT/api/agent-report" -Headers @{ 'x-vibisual-hook-token' = $env:${AGENT_CARD_ENV_AUTH} } -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($Body))`,
      '```',
    );
  }
  return lines.join('\n');
}

/** JSON/text stays literal; UTF-8 bytes preserve Korean on Windows PowerShell 5.1. */
export function agentPowershellRequest(args: {
  serverBase: string;
  endpoint: string;
  body: string;
  method?: 'Post' | 'Put';
  contentType?: string;
  before?: string[];
  after?: string[];
}): string {
  return ['```powershell', ...agentPowershellHead(args.serverBase), ...(args.before ?? []),
    "$Body = @'", args.body, "'@",
    `$Response = Send ${args.method ?? 'Post'} "$B${args.endpoint}" '${args.contentType ?? 'application/json'}' $Body`,
    ...(args.after ?? ['$Response | ConvertTo-Json -Depth 32']), '```'].join('\n');
}
