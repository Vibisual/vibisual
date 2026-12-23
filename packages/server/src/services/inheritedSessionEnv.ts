/**
 * §4 (앱 전용 엔진) ④ — VS Code 의 Claude Code 나 다른 claude 세션 안에서 앱을 켜면 그 세션의 이름표가 환경변수로 물려진다.
 * 그대로 두면 우리가 띄운 에이전트가 VS Code 세션으로 적히고(`~/.claude/sessions/*.json` 의 `entrypoint`), 부모 세션의 소켓·IDE 포트에 붙으려 한다.
 * 사용자가 정하는 값(`CLAUDE_CONFIG_DIR` · `CLAUDE_CODE_USE_*` · 토큰 · 상한)과 `VSCODE_*` 는 이름표가 아니라 건드리지 않는다.
 */
export const INHERITED_CLAUDE_SESSION_ENV: readonly string[] = [
  'CLAUDECODE',
  'CLAUDE_AGENT_SDK_VERSION',
  'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_SSE_PORT',
  'CLAUDE_EFFORT',
  'CLAUDE_PID',
];

/** `env` 에서 물려받은 이름표를 **그 자리에서** 지우고 지운 이름을 돌려준다. Windows 는 환경변수 이름의 대소문자를 가리지 않는다. */
export function stripInheritedClaudeSessionEnv(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  const fold = (name: string): string => (platform === 'win32' ? name.toUpperCase() : name);
  const labels = new Set(INHERITED_CLAUDE_SESSION_ENV);
  const removed = Object.keys(env).filter((name) => labels.has(fold(name)));
  for (const name of removed) delete env[name];
  return removed;
}
