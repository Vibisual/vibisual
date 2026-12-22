import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AGENT_CARD_ENV_AUTH, CMD_CLI_KINDS, DEFAULT_AGENT_CONFIG, resolveAgentConfig, type AgentConfig,
} from '@vibisual/shared';

/**
 * §4 (CMD ⑭) — Codex CMD 가 클로드 CMD 와 같은 몫을 받는다: 표(`caps`) → env · 규칙 파일 · 이어 열 대화 · 물려받는 설정.
 * 다른 CLI 에는 아무것도 새지 않아야 한다(§4 ⑧).
 */

let fakeHome: string;
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  const homedir = (): string => process.env.__VIBI_FAKE_HOME__ ?? actual.homedir();
  return { ...actual, homedir, default: { ...actual, homedir } };
});

import { getCmdResumeSession, getCmdSessionIds, prepareCodexCmdInstructions, recordCmdTermSession } from './subAgentManager.js';
import { buildCmdIdentityEnv, normalizeCmdProvider, noteCmdTermKind, resolveCmdHookKind } from './cmdLaunchEnv.js';

beforeAll(() => {
  fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-codex-cmd-'));
  process.env.__VIBI_FAKE_HOME__ = fakeHome;
});
afterAll(() => {
  delete process.env.__VIBI_FAKE_HOME__;
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

const cfg = (over: Partial<AgentConfig> = {}): AgentConfig => ({ ...DEFAULT_AGENT_CONFIG, ...over });
const sessionsFile = (agentId: string): string => path.join(fakeHome, '.vibisual', 'cmd-agents', agentId, 'sessions.json');

describe('CMD_CLI_KINDS — 무엇을 붙여 줄 수 있는가', () => {
  it('이어하기·규칙·카드·훅은 claude 와 codex 에만 켜진다', () => {
    const owned = CMD_CLI_KINDS.filter((k) => Object.values(k.caps).every(Boolean)).map((k) => k.value);
    expect(owned).toEqual(['claude', 'codex']);
    for (const k of CMD_CLI_KINDS) {
      if (owned.includes(k.value)) continue;
      expect(Object.values(k.caps)).not.toContain(true);
      expect(k.args).toBe('none');
    }
  });
});

describe('buildCmdIdentityEnv', () => {
  const card = { port: 4801, token: 'tok', identityFile: '/tmp/id.json' };
  const base = { termId: 'term:agent-a:sub-1', agentId: 'agent-a', subAgentId: 'sub-1', isRunLauncher: false, card };
  const claudeEnv = {
    VIBISUAL_OWNER_TERM_ID: 'term:agent-a:sub-1', VIBISUAL_OWNER_AGENT_ID: 'agent-a',
    VIBISUAL_HOOK_PORT: '4801', VIBISUAL_HOOK_TOKEN: 'tok', VIBISUAL_AGENT_ID: 'agent-a', VIBISUAL_SUB_AGENT_ID: 'sub-1',
    VIBISUAL_HOOK_IDENTITY: '/tmp/id.json',
  };

  it('claude 는 종전 그대로다', () => {
    expect(buildCmdIdentityEnv({ ...base, cliKind: 'claude' })).toEqual(claudeEnv);
    expect(buildCmdIdentityEnv({ ...base, cliKind: undefined })).toEqual(claudeEnv);
  });

  it('codex 는 같은 신원에, 도구 셸이 거르지 않는 이름의 토큰을 하나 더 싣는다', () => {
    expect(buildCmdIdentityEnv({ ...base, cliKind: 'codex' })).toEqual({ ...claudeEnv, [AGENT_CARD_ENV_AUTH]: 'tok' });
  });

  it.each(['gemini', 'cursor', 'opencode', 'aider', 'shell'])('%s 에는 터미널 id 만 남는다', (cliKind) => {
    expect(buildCmdIdentityEnv({ ...base, cliKind })).toEqual({ VIBISUAL_OWNER_TERM_ID: base.termId });
  });

  it('실행 런처와 신원이 아직 없는 순간에는 카드 env 를 싣지 않는다', () => {
    expect(buildCmdIdentityEnv({ ...base, cliKind: 'codex', isRunLauncher: true })).toEqual({ VIBISUAL_OWNER_TERM_ID: base.termId });
    expect(buildCmdIdentityEnv({ ...base, cliKind: 'codex', card: null })).toEqual({
      VIBISUAL_OWNER_TERM_ID: base.termId, VIBISUAL_OWNER_AGENT_ID: 'agent-a',
    });
  });
});

describe('resolveCmdHookKind — 어느 CLI 가 낸 훅인가', () => {
  it.each([
    ['C:\\Users\\me\\.codex\\sessions\\2026\\10\\01\\rollout-2026-10-01T10-00-00-0198.jsonl', 'codex'], // privacy-ok — 가상 경로
    ['/home/me/.codex/sessions/2026/10/01/rollout-2026-10-01T10-00-00-0198.jsonl', 'codex'], // privacy-ok — 가상 경로
    ['/home/me/.claude/projects/p/0f0f0f0f-0000-0000-0000-000000000000.jsonl', 'claude'], // privacy-ok — 가상 경로
  ])('기록 파일 이름이 먼저다 — %s', (transcript, kind) => {
    noteCmdTermKind('term:agent-k:s', kind === 'codex' ? 'claude' : 'codex');
    expect(resolveCmdHookKind('term:agent-k:s', transcript)).toBe(kind);
  });

  it('기록 경로가 없으면 그 터미널을 열 때의 CLI, 그것도 모르면 claude', () => {
    noteCmdTermKind('term:agent-k:open', 'codex');
    expect(resolveCmdHookKind('term:agent-k:open', undefined)).toBe('codex');
    expect(resolveCmdHookKind('term:agent-k:open', null)).toBe('codex');
    expect(resolveCmdHookKind('term:agent-k:unknown', undefined)).toBe('claude');
    expect(resolveCmdHookKind(undefined, undefined)).toBe('claude');
  });
});

describe('sessions.json — CLI 별 칸', () => {
  it('같은 탭에서 CLI 를 바꿔도 서로의 대화를 이어 열지 않는다', () => {
    const term = 'term:agent-r:sub-1';
    recordCmdTermSession(term, 'claude-1');
    recordCmdTermSession(term, 'codex-1', 'codex');
    recordCmdTermSession(`${term}#2`, 'codex-2', 'codex');
    expect(getCmdResumeSession(term)).toBe('claude-1');
    expect(getCmdResumeSession(term, 'claude')).toBe('claude-1');
    expect(getCmdResumeSession(term, 'codex')).toBe('codex-1');
    expect(getCmdResumeSession(`${term}#2`, 'codex')).toBe('codex-2');
    expect(getCmdResumeSession(`${term}#2`)).toBeNull();
    // 결과 패널은 claude 기록만 읽는다 — 코덱스 id 가 섞이면 없는 JSONL 을 찾는다.
    expect(getCmdSessionIds('agent-r')).toEqual(['claude-1']);
  });

  it('종전 파일을 그대로 읽고, 코덱스 칸을 더해도 남은 줄을 지우지 않는다', () => {
    fs.mkdirSync(path.dirname(sessionsFile('agent-old')), { recursive: true });
    fs.writeFileSync(sessionsFile('agent-old'), JSON.stringify({ main: 'c-1', 'sub-9': 'c-9' }));
    recordCmdTermSession('term:agent-old:main', 'x-1', 'codex');
    expect(getCmdResumeSession('term:agent-old:main')).toBe('c-1');
    expect(getCmdResumeSession('term:agent-old:sub-9')).toBe('c-9');
    expect(getCmdResumeSession('term:agent-old:main', 'codex')).toBe('x-1');
  });

  it('깨진 파일이면 이어 열지 않는다', () => {
    fs.mkdirSync(path.dirname(sessionsFile('agent-bad')), { recursive: true });
    fs.writeFileSync(sessionsFile('agent-bad'), '[1,2');
    expect(getCmdResumeSession('term:agent-bad:main', 'codex')).toBeNull();
    fs.writeFileSync(sessionsFile('agent-bad'), JSON.stringify({ '@codex': 'not-a-map' }));
    expect(getCmdResumeSession('term:agent-bad:main', 'codex')).toBeNull();
  });
});

describe('prepareCodexCmdInstructions — 규칙은 파일로, 명령줄에는 안내만', () => {
  const agentsMd = (id: string): string => fs.readFileSync(path.join(fakeHome, '.vibisual', 'cmd-agents', id, 'AGENTS.md'), 'utf8');

  it('규칙·집행 지시·카드 규약을 AGENTS.md 에 쓰고 그 경로를 가리킨다', () => {
    const value = prepareCodexCmdInstructions('agent-i', cfg({ rules: 'RULE-LINE' }), { enforcementBlock: 'ENFORCE-LINE', platform: 'linux' });
    const body = agentsMd('agent-i');
    for (const part of ['RULE-LINE', 'ENFORCE-LINE', '::VIBISUAL-CARD::', `$${AGENT_CARD_ENV_AUTH}`]) expect(body).toContain(part);
    expect(value).toContain(path.join(fakeHome, '.vibisual', 'cmd-agents', 'agent-i', 'AGENTS.md'));
    expect(value).not.toContain('RULE-LINE');
    expect(value).not.toContain('\n');
  });

  it('win32 는 PowerShell 예시를, 다른 OS 는 셸 변수 표기를 준다', () => {
    prepareCodexCmdInstructions('agent-w', cfg(), { platform: 'win32' });
    expect(agentsMd('agent-w')).toContain(`$env:${AGENT_CARD_ENV_AUTH}`);
    prepareCodexCmdInstructions('agent-w', cfg(), { platform: 'darwin' });
    expect(agentsMd('agent-w')).not.toContain('$env:');
  });

  it('사용자가 코덱스 설정에 적어 둔 지시를 지우지 않는다 — 짧은 한 줄이면 앞에 잇는다', () => {
    const value = prepareCodexCmdInstructions('agent-n', cfg(), { nativeInstructions: 'Answer briefly.', platform: 'linux' });
    expect(value?.startsWith('Answer briefly. Before ')).toBe(true);
  });

  it.each([['긴 글', 'N'.repeat(5000)], ['여러 줄', 'first\nsecond'], ['따옴표·cmd 글자', 'say "hi" & stop']])(
    '명령줄에 못 싣는 모양(%s)은 파일로 옮긴다', (_label, native) => {
      const value = prepareCodexCmdInstructions('agent-n', cfg(), { nativeInstructions: native, platform: 'linux' });
      expect(value).not.toContain(native);
      expect(agentsMd('agent-n').startsWith(native)).toBe(true);
    },
  );
});

describe('설정 3층 — Codex CMD 는 코덱스 기본을 물려받는다', () => {
  const identity = { executionMode: 'interactive-terminal', cliKind: 'codex' } as const;

  it('안 고른 권한이 클로드의 auto(코덱스에서는 승인 없이 실행)로 풀리지 않는다', () => {
    expect(resolveAgentConfig({ ...identity }).permissionMode).toBe('default');
    expect(resolveAgentConfig({ executionMode: 'interactive-terminal' }).permissionMode).toBe('auto');
    expect(resolveAgentConfig({ ...identity, cliKind: 'gemini' }).permissionMode).toBe('auto');
  });

  it('설정 창의 코덱스 칸은 cmdProvider 로 내려오고 provider(버블 정체)는 비어 있다', () => {
    const defaults = { engineConfigs: { codex: { provider: { kind: 'codex-cli' as const, modelId: 'gpt-a', reasoningEffort: 'high' } } } };
    const inherited = resolveAgentConfig({ ...identity }, defaults);
    expect(inherited.cmdProvider).toMatchObject({ kind: 'codex-cli', modelId: 'gpt-a', reasoningEffort: 'high' });
    expect(inherited.provider).toBeUndefined();
    const own = resolveAgentConfig({ ...identity, cmdProvider: { kind: 'codex-cli', modelId: 'gpt-b' } }, defaults);
    expect(own.cmdProvider).toMatchObject({ modelId: 'gpt-b', reasoningEffort: 'high' });
  });

  it('저장 요청은 코덱스 값만 받는다', () => {
    expect(normalizeCmdProvider({ kind: 'codex-cli', modelId: ' gpt-b ', webSearch: 'bogus' })).toEqual({ kind: 'codex-cli', modelId: 'gpt-b' });
    expect(normalizeCmdProvider({ kind: 'local-llama', modelId: 'x' })).toBeUndefined();
    expect(normalizeCmdProvider('x')).toBeUndefined();
  });
});

describe('배선 — 훅 입구와 저장 창구', () => {
  const src = fs.readFileSync(new URL('../index.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

  it('대화 id 를 CLI 별로 적고, 빈 코덱스 대화창이 열린 것은 활동으로 세지 않는다', () => {
    expect(src).toContain('recordCmdTermSession(cmdTermId, claudeSessionId, cmdHookKind)');
    expect(src).toContain('claudeSessionId && !isCodexCmdOpen');
    expect(src).toContain('marksActivity(body.hook_event_name) && !isCodexCmdOpen');
  });

  it('cmdProvider 는 없으면 이전 값을 지키고 루프백에서는 바뀌지 않는다', () => {
    expect(src).toContain('cmdProvider: fromLoopback ? prev?.cmdProvider : normalizeCmdProvider(body.cmdProvider) ?? prev?.cmdProvider');
  });
});
