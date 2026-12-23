import { describe, expect, it } from 'vitest';
import { INHERITED_CLAUDE_SESSION_ENV, stripInheritedClaudeSessionEnv } from './inheritedSessionEnv.js';

const THREE_OS: NodeJS.Platform[] = ['win32', 'darwin', 'linux'];

describe('stripInheritedClaudeSessionEnv — 물려받은 Claude 세션 이름표', () => {
  it('세 OS 모두 VS Code 진입점·확장 실행본 경로·부모 세션 값을 지운다', () => {
    for (const platform of THREE_OS) {
      const env: NodeJS.ProcessEnv = Object.fromEntries(INHERITED_CLAUDE_SESSION_ENV.map((name) => [name, 'x']));
      env['PATH'] = '/bin';
      expect(stripInheritedClaudeSessionEnv(env, platform).sort()).toEqual([...INHERITED_CLAUDE_SESSION_ENV].sort());
      expect(env).toEqual({ PATH: '/bin' });
    }
  });

  it('사용자가 정한 Claude 설정과 VS Code 자체 변수는 그대로 둔다', () => {
    const keep: NodeJS.ProcessEnv = {
      CLAUDE_CONFIG_DIR: '/cfg',
      CLAUDE_CODE_USE_BEDROCK: '1',
      CLAUDE_CODE_OAUTH_TOKEN: 'token',
      CLAUDE_CODE_MAX_OUTPUT_TOKENS: '1000',
      ANTHROPIC_API_KEY: 'key',
      VSCODE_PID: '1',
    };
    const env = { ...keep, CLAUDE_CODE_ENTRYPOINT: 'claude-vscode' };
    expect(stripInheritedClaudeSessionEnv(env, 'linux')).toEqual(['CLAUDE_CODE_ENTRYPOINT']);
    expect(env).toEqual(keep);
  });

  it('이름의 대소문자는 Windows 에서만 무시한다', () => {
    const win: NodeJS.ProcessEnv = { Claude_Code_Entrypoint: 'claude-vscode' };
    expect(stripInheritedClaudeSessionEnv(win, 'win32')).toEqual(['Claude_Code_Entrypoint']);
    expect(win).toEqual({});
    const linux: NodeJS.ProcessEnv = { Claude_Code_Entrypoint: 'mine' };
    expect(stripInheritedClaudeSessionEnv(linux, 'linux')).toEqual([]);
    expect(linux).toEqual({ Claude_Code_Entrypoint: 'mine' });
  });

  it('물려받은 것이 없으면 아무것도 하지 않는다', () => {
    const env: NodeJS.ProcessEnv = { PATH: '/bin' };
    expect(stripInheritedClaudeSessionEnv(env, 'darwin')).toEqual([]);
    expect(env).toEqual({ PATH: '/bin' });
  });
});
