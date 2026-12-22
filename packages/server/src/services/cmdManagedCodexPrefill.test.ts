import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODEX_MANAGED_TUI_ARGS, DEFAULT_AGENT_CONFIG, type AgentConfig } from '@vibisual/shared';

/**
 * §4 (앱 전용 엔진) ⑤ — CMD 의 코덱스도 앱 전용 사본을 띄운다: 있으면 그 절대 경로 + 시작 시 업데이트 확인 끄기, 없으면 맨 이름 `codex`(셸 PATH).
 * §4 (CMD ⑭) — 그 뒤에 버블 설정·이어 열 대화·규칙 안내가 코덱스 TUI 의 인자로 붙는다. claude 인자는 섞이지 않는다.
 */

let fakeHome: string;
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, default: { ...actual, homedir: () => process.env.__VIBI_FAKE_HOME__ ?? actual.homedir() } };
});

import { buildInteractiveCliPrefill } from './subAgentManager.js';

beforeAll(() => {
  fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-cmd-codex-'));
  process.env.__VIBI_FAKE_HOME__ = fakeHome;
});

afterAll(() => {
  delete process.env.__VIBI_FAKE_HOME__;
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

const cfg = (over: Partial<AgentConfig> = {}): AgentConfig => ({ ...DEFAULT_AGENT_CONFIG, ...over });

describe('CMD 코덱스 줄', () => {
  it.each([
    ['win32', 'C:\\Windows\\System32\\cmd.exe', 'C:\\Users\\me\\.vibisual\\cli-engines\\codex\\versions\\0.164.0\\bin\\codex.exe'], // privacy-ok — 가상 경로
    ['darwin', '/bin/zsh', '/Users/me/.vibisual/cli-engines/codex/versions/0.164.0/bin/codex'], // privacy-ok — 가상 경로
    ['linux', '/bin/bash', '/home/me/.vibisual/cli-engines/codex/versions/0.164.0/bin/codex'], // privacy-ok — 가상 경로
  ] as const)('%s — 앱 전용 실행본이 있으면 그 경로 + 업데이트 확인 끄기', (platform, shell, bin) => {
    const r = buildInteractiveCliPrefill({ config: cfg({ cliKind: 'codex' }), claudeBinPath: 'claude', shell, platform, managedCodexBin: bin });
    expect(r.managed).toBe(false);
    expect(r.kind).toBe('codex');
    expect(r.prefill).toContain(bin.includes(' ') ? `"${bin}"` : bin);
    for (const a of CODEX_MANAGED_TUI_ARGS) expect(r.prefill).toContain(a);
    // claude 인자는 붙지 않는다.
    expect(r.prefill).not.toContain('--resume');
    expect(r.prefill).not.toContain('--permission-mode');
  });

  it.each([
    ['win32', 'C:\\Windows\\System32\\cmd.exe', 'C:\\Users\\me\\AppData\\Roaming\\npm\\codex.cmd'], // privacy-ok — 가상 경로
    ['darwin', '/bin/zsh', '/opt/homebrew/bin/codex'],
    ['linux', '/bin/bash', '/usr/local/bin/codex'],
  ] as const)('%s — 사용자가 보조로 고른 설치본이 있으면 그것이 먼저다(업데이트 확인 끄기는 붙이지 않는다)', (platform, shell, selected) => {
    const managedBin = '/x/.vibisual/cli-engines/codex/versions/0.164.0/bin/codex';
    const r = buildInteractiveCliPrefill({ config: cfg({ cliKind: 'codex' }), claudeBinPath: 'claude', shell, platform, managedCodexBin: managedBin, selectedCodexBin: selected });
    expect(r.prefill).toContain(selected);
    expect(r.prefill).not.toContain(managedBin);
    for (const a of CODEX_MANAGED_TUI_ARGS) if (a !== '-c') expect(r.prefill).not.toContain(a);
    // 판을 모르는 실행본에 모르는 플래그를 주면 실행이 죽는다.
    expect(r.prefill).not.toContain('--no-daemon');
  });

  it.each([
    ['win32', 'C:\\Windows\\System32\\cmd.exe',
      "-c ^\"developer_instructions='read C:\\Users\\me\\rules.md once'^\""], // privacy-ok — 가상 경로
    ['darwin', '/bin/zsh', "-c 'developer_instructions='\\''read C:\\Users\\me\\rules.md once'\\'''"], // privacy-ok — 가상 경로
    ['linux', '/bin/bash', "-c 'developer_instructions='\\''read C:\\Users\\me\\rules.md once'\\'''"], // privacy-ok — 가상 경로
  ] as const)('%s — 이어 열기 · 설정 · 규칙 안내가 그 셸의 인용으로 한 줄에 들어간다', (platform, shell, instructions) => {
    const { prefill } = buildInteractiveCliPrefill({
      config: cfg({
        cliKind: 'codex', permissionMode: 'default',
        cmdProvider: { kind: 'codex-cli', modelId: 'gpt-x', reasoningEffort: 'high', serviceTier: 'fast', networkAccess: true },
      }),
      claudeBinPath: 'claude', shell, platform,
      managedCodexBin: '/x/cli-engines/codex/versions/0.177.1/bin/codex',
      resumeId: '01980000-0000-7000-8000-000000000000',
      codexInstructions: 'read C:\\Users\\me\\rules.md once', // privacy-ok — 가상 경로
      codexWindowsSandboxUnset: platform === 'win32',
    });
    expect(prefill.startsWith('/x/cli-engines/codex/versions/0.177.1/bin/codex resume 01980000-0000-7000-8000-000000000000 --no-daemon -s workspace-write -m gpt-x -a on-request ')).toBe(true);
    expect(prefill).toContain(instructions);
    for (const kv of ['model_reasoning_effort=high', 'service_tier=fast', 'sandbox_workspace_write.network_access=true', 'tui.notifications=true', 'tui.notification_method=osc9', 'tui.notification_condition=always']) {
      expect(prefill).toContain(platform === 'win32' ? `-c ${kv}` : `-c '${kv}'`);
    }
    expect(prefill.includes('windows.sandbox=unelevated')).toBe(platform === 'win32');
    expect(prefill).not.toMatch(/[\r\n]/);
  });

  it('exec 전용 플래그와 앱이 턴마다 싣는 훅은 TUI 줄에 없다', () => {
    const { prefill } = buildInteractiveCliPrefill({
      config: cfg({ cliKind: 'codex', cmdProvider: { kind: 'codex-cli', modelId: 'gpt-x', codexTools: { shell: 'deny' } } }),
      claudeBinPath: 'claude', platform: 'linux',
    });
    for (const no of ['exec', '--json', '--skip-git-repo-check', ' -C ', 'hooks', 'approvals_reviewer', 'approval_policy']) expect(prefill).not.toContain(no);
  });

  it('값에 섞인 개행은 남지 않고, id 모양이 아닌 이어 열기 값은 버린다 — 줄을 실행하는 것은 사람이다', () => {
    const { prefill } = buildInteractiveCliPrefill({
      config: cfg({ cliKind: 'codex', cmdProvider: { kind: 'codex-cli', modelId: 'gpt\nrm' } }),
      claudeBinPath: 'claude', platform: 'linux', resumeId: '--last\r', codexInstructions: 'a\nb',
    });
    expect(prefill).not.toMatch(/[\r\n]/);
    expect(prefill).not.toContain('resume');
  });

  it('앱 전용이 없으면 종전 맨 이름으로 띄운다', () => {
    for (const managedCodexBin of [null, undefined]) {
      const { prefill } = buildInteractiveCliPrefill({ config: cfg({ cliKind: 'codex' }), claudeBinPath: 'claude', managedCodexBin });
      expect(prefill).toMatch(/^codex -s /);
      for (const a of CODEX_MANAGED_TUI_ARGS) if (a !== '-c') expect(prefill).not.toContain(a);
    }
  });

  it('다른 CLI 갈래에는 영향이 없다', () => {
    expect(buildInteractiveCliPrefill({ config: cfg({ cliKind: 'gemini' }), claudeBinPath: 'claude', managedCodexBin: '/x/codex' }).prefill).toBe('gemini');
    expect(buildInteractiveCliPrefill({ config: cfg({ cliKind: 'shell' }), claudeBinPath: 'claude', managedCodexBin: '/x/codex' }).prefill).toBe('');
  });

  it('터미널 매니저가 앱 전용 코덱스 경로를 넘기고, 앱 전용 claude 를 띄우는 세션에 갱신 끄기를 얹는다', () => {
    const src = fs.readFileSync(fileURLToPath(new URL('../../../desktop/src/main/terminalManager.ts', import.meta.url)), 'utf8')
      .replace(/\r\n/g, '\n');
    expect(src).toContain("managedCodexBin: findManagedBin('codex')");
    expect(src).toContain('selectedCodexBin: codexBinOverride()');
    expect(src).toContain('...(managed ? claudeManagedEnvFor(binPath) : {})');
    expect(src).toContain("claudeManagedEnvFor(spec.env['VIBISUAL_CLAUDE_LOGIN_BIN'])");
  });
});
