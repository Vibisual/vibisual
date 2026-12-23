/**
 * §4 (CLI 사양 추종) — 설정이 만드는 claude 인자가 설치된 CLI 사양과 맞는가. CLI 는 모르는 플래그에 `error: unknown option` 으로 즉시 끝나므로
 * 사라진 플래그 하나가 그 에이전트를 못 뜨게 한다(CLI 2.1.223 에 없는 `--isolation` 을 붙이면 worktree 에이전트가 스폰마다 죽는다).
 * 그래서 "어떤 플래그가 나가는가"를 못 박고, 마지막 검사는 낼 수 있는 플래그를 명시 목록으로 고정한다 — 새 플래그는 설치본 확인 뒤 목록과 함께 고친다.
 * `buildConfigArgs` 는 내부 함수라 헤드리스·CMD 가 공유하는 공개 입구 `buildInteractiveClaudeArgs` 로 관찰한다.
 */
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentConfig } from '@vibisual/shared';
import { DEFAULT_AGENT_CONFIG, AVAILABLE_PERMISSION_MODES, toCliPermissionMode, AVAILABLE_AGENT_TOOLS, CLI_BUILTIN_TOOLS, CLI_UNDOCUMENTED_TOOLS, LEGACY_AGENT_TOOLS, BACKFILL_AGENT_TOOLS, AGENT_TOOLS_BACKFILL_GEN, AGENT_TOOLS_GEN_ADDITIONS, backfillAgentTools, toolsMissingFromCatalog, supportsEffortSelection, supportsFastMode, resolveAliasToLatest } from '@vibisual/shared';
import { modelRegistryService } from './modelRegistryService.js';

// Fast 모드·자기 기억은 `--settings` **파일**로 나간다 — 사용자 홈(`~/.vibisual`)에 쓰지 않도록
// `os.homedir()` 만 임시 폴더로 돌린다(다른 테스트가 실제 app-state 를 더럽혔던 선례를 반복하지 않는다).
let fakeHome: string;
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, default: { ...actual, homedir: () => process.env.__VIBI_FAKE_HOME__ ?? actual.homedir() } };
});

import { buildInteractiveClaudeArgs, buildInteractiveCliPrefill, buildBashTimeoutEnv } from './subAgentManager.js';

beforeAll(() => {
  fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-cliargs-'));
  process.env.__VIBI_FAKE_HOME__ = fakeHome;
});

afterAll(() => {
  delete process.env.__VIBI_FAKE_HOME__;
  try {
    fs.rmSync(fakeHome, { recursive: true, force: true });
  } catch {
    /* 임시 폴더 정리 실패는 테스트 결과와 무관 */
  }
});

const cfg = (over: Partial<AgentConfig> = {}): AgentConfig => ({ ...DEFAULT_AGENT_CONFIG, ...over });

/** `--flag value` 에서 값 하나를 꺼낸다. 없으면 undefined. */
const valueOf = (args: string[], flag: string): string | undefined => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

describe('스폰 인자 — 격리(worktree)', () => {
  it('worktree 는 `--worktree` 로 나간다 — 사라진 `--isolation` 은 절대 나가지 않는다', () => {
    const args = buildInteractiveClaudeArgs(cfg({ isolation: 'worktree' }));
    expect(args).toContain('--worktree');
    expect(args).not.toContain('--isolation');
  });

  it("`'none'` 이면 워크트리 플래그가 아예 없다 — 부모 cwd 에서 돈다", () => {
    const args = buildInteractiveClaudeArgs(cfg({ isolation: 'none' }));
    expect(args).not.toContain('--worktree');
    expect(args).not.toContain('--isolation');
  });

  it('미설정도 워크트리를 만들지 않는다', () => {
    expect(buildInteractiveClaudeArgs(cfg())).not.toContain('--worktree');
  });
});

/**
 * §4 (CLI 사양 추종) — 권한 모드를 무플래그로 CLI 기본에 맡기지 않는다. 2026-08-14 부터 CLI 무플래그 기본이 `auto`(분류기 자동 승인)라,
 * `'default'`(Manual)에 플래그를 안 붙이면 "위험한 동작마다 확인"이라 적힌 에이전트가 자동 승인으로 돈다(안전 문제).
 * 그래서 "무엇이 반드시 나가는가"를 못 박는다 — 플랜·조직 정책·판올림으로 CLI 기본이 또 바뀌어도 서 있다.
 */
describe('스폰 인자 — 권한 모드', () => {
  it("`'default'`(화면 이름 Manual)는 `--permission-mode manual` 로 **명시**된다 — 무플래그 ❌", () => {
    const args = buildInteractiveClaudeArgs(cfg({ permissionMode: 'default' }));
    expect(valueOf(args, '--permission-mode')).toBe('manual');
  });

  // §4 (2-a) — 내장 기본 `auto` 도 무플래그로 맡기지 않는다(`-p` 의 무플래그 기본은 Manual 이고, CLI 기본이 또 바뀌어도 우리가 고른 값이 간다).
  it('내장 기본 설정 그대로면 `--permission-mode auto` 가 명시돼 나간다', () => {
    expect(DEFAULT_AGENT_CONFIG.permissionMode).toBe('auto');
    expect(valueOf(buildInteractiveClaudeArgs(cfg()), '--permission-mode')).toBe('auto');
  });

  it('설정이 비어 있어도 manual 로 떨어진다 — 옛 설정이 자동 승인으로 승격되지 않는다', () => {
    const args = buildInteractiveClaudeArgs(cfg({ permissionMode: '' }));
    expect(valueOf(args, '--permission-mode')).toBe('manual');
  });

  it('저장값 `default` 는 CLI 로 새 나가지 않는다 — CLI 선택지에 없는 값이다', () => {
    const args = buildInteractiveClaudeArgs(cfg({ permissionMode: 'default' }));
    expect(args).not.toContain('default');
  });

  it('bypassPermissions 는 전용 플래그로 나간다', () => {
    const args = buildInteractiveClaudeArgs(cfg({ permissionMode: 'bypassPermissions' }));
    expect(args).toContain('--dangerously-skip-permissions');
    expect(args).not.toContain('--permission-mode');
  });

  it.each(['acceptEdits', 'plan', 'auto', 'dontAsk'])('%s 는 CLI 값 그대로 전달된다', (mode) => {
    expect(valueOf(buildInteractiveClaudeArgs(cfg({ permissionMode: mode })), '--permission-mode')).toBe(mode);
  });

  // 알 수 없는 값이 저장돼 있어도 스폰을 죽이지 않는다 — CLI 는 선택지 밖 값을 거부하고 즉시 끝난다.
  it('모르는 값은 플래그를 흘리지 않는다 — 그 에이전트가 영영 못 뜨는 일이 없게', () => {
    expect(buildInteractiveClaudeArgs(cfg({ permissionMode: 'notARealMode' }))).not.toContain('--permission-mode');
  });

  // 우리 목록의 모든 값이 CLI 가 실제로 받는 값으로 옮겨지는지 — 새 모드를 추가하면서
  //   변환표를 안 고치면 여기서 걸린다(그 모드는 조용히 플래그 없이 나가 버린다).
  it('선택 가능한 모드는 전부 CLI 표현을 갖는다', () => {
    for (const mode of AVAILABLE_PERMISSION_MODES) {
      if (mode === 'bypassPermissions') continue; // 전용 플래그 경로
      expect(toCliPermissionMode(mode)).toBeTruthy();
    }
  });
});
describe('스폰 인자 — 신규 CLI 옵션', () => {
  it('전부 미설정이면 해당 플래그가 하나도 붙지 않는다 — 종전과 같은 인자로 뜬다', () => {
    const args = buildInteractiveClaudeArgs(cfg());
    for (const flag of ['--setting-sources', '--safe-mode', '--betas', '--exclude-dynamic-system-prompt-sections']) {
      expect(args).not.toContain(flag);
    }
  });

  // §4 (CLI 사양 추종) — 시스템 프롬프트 박제 끄기. 설치본 기본이 `on` 이라 **안 붙이면 켜진 것**이고,
  //   그러면 첫 턴의 `--append-system-prompt` 가 굳어 이후 턴의 집행 문구가 조용히 무시된다.
  //   증상이 "글이 안 바뀐다" 뿐이라 이 검사가 없으면 되돌아가도 아무도 모른다.
  it('시스템 프롬프트 박제를 끈다 — 매 턴 바뀌는 `--append-system-prompt` 가 첫 턴에 굳지 않게', () => {
    const args = buildInteractiveClaudeArgs(cfg());
    expect(valueOf(args, '--system-prompt-snapshot')).toBe('off');
  });

  it('설정과 무관하게 항상 꺼진다 — 사용자 축이 아니라 우리 배선을 지키는 고정값이다', () => {
    const on = buildInteractiveClaudeArgs(cfg({ permissionMode: 'bypassPermissions', safeMode: true }));
    expect(valueOf(on, '--system-prompt-snapshot')).toBe('off');
  });

  it("CLI 선택지 밖 값은 절대 나가지 않는다 — 'off'/'on' 뿐이고 그 밖이면 스폰이 즉사한다", () => {
    const args = buildInteractiveClaudeArgs(cfg());
    expect(['on', 'off']).toContain(valueOf(args, '--system-prompt-snapshot'));
  });

  // §4 (CLI 사양 추종) (5) — 압축 시점은 CLI 가 정한다. 우리 칸은 없앴지만 옛 저장분에는 값이 남아 있을 수 있고,
  // `--autocompact off` 가 나가면 CLI 가 즉시 종료해(실측 2.1.252) 그 에이전트가 영영 못 뜬다.
  const staleAutoCompact = (value: string): Partial<AgentConfig> => ({ autoCompact: value, autoCompactPct: 60 } as Partial<AgentConfig>);

  it.each(['', 'off', 'auto', '100000', '400000', '1000000', 'abc'])(
    '옛 저장분의 자동 압축 값(%s)은 스폰 인자에 실리지 않는다',
    (value) => {
      const args = buildInteractiveClaudeArgs(cfg(staleAutoCompact(value)));
      expect(args).toEqual(buildInteractiveClaudeArgs(cfg()));
      expect(args).not.toContain('--autocompact');
    },
  );

  it('CMD 터미널에 미리 쳐 넣는 줄에도 실리지 않는다', () => {
    const { prefill, managed } = buildInteractiveCliPrefill({
      config: cfg(staleAutoCompact('400000')), claudeBinPath: 'claude', platform: 'linux',
    });
    expect(managed).toBe(true);
    expect(prefill).not.toContain('--autocompact');
  });

  it('다른 설정은 그대로 실린다', () => {
    const args = buildInteractiveClaudeArgs(cfg({
      settingSources: ['user', 'project'],
      safeMode: true,
      betas: ['beta-a', 'beta-b'],
      excludeDynamicSystemPromptSections: true,
    }));
    expect(valueOf(args, '--setting-sources')).toBe('user,project');
    expect(args).toContain('--safe-mode');
    expect(args).toContain('--exclude-dynamic-system-prompt-sections');
    // `--betas` 는 가변 인자(공백 구분)라 값이 이어 붙는다.
    expect(args.slice(args.indexOf('--betas') + 1, args.indexOf('--betas') + 3)).toEqual(['beta-a', 'beta-b']);
  });

  it('빈 값·빈 배열은 미설정과 같다 — 빈 플래그를 흘리지 않는다', () => {
    const args = buildInteractiveClaudeArgs(cfg({ settingSources: [], betas: ['', '  '] }));
    expect(args).not.toContain('--setting-sources');
    expect(args).not.toContain('--betas');
  });

  it('`--fallback-model` 은 여기서 나가지 않는다 — `--print` 전용이라 헤드리스 스폰부가 붙인다', () => {
    expect(buildInteractiveClaudeArgs(cfg({ fallbackModel: 'sonnet' }))).not.toContain('--fallback-model');
  });
});

/**
 * §4 (Fast 모드) — 플래그가 아니라 설정 파일로 나간다. 헤드리스 스폰은 CLI 가 Agent SDK 세션으로 보고 Fast 를 막아
 * (`fast_mode_disabled_reason: 'sdk_opt_in_required'`) `--settings` 의 `flagSettings` 층 opt-in 만 인정한다.
 * `--settings` 는 두 번 주면 앞엣것이 통째로 죽으므로 기억 설정과 한 장이어야 한다(마지막 검사).
 */
describe('스폰 인자 — Fast 모드', () => {
  /** `--settings` 로 나간 파일의 본문. 플래그가 없으면 null. */
  const settingsBody = (args: string[]): Record<string, unknown> | null => {
    const i = args.indexOf('--settings');
    if (i < 0) return null;
    return JSON.parse(fs.readFileSync(args[i + 1]!, 'utf8')) as Record<string, unknown>;
  };

  it('미설정이면 설정 파일이 아예 안 붙는다 — 종전과 같은 인자로 뜬다', () => {
    expect(buildInteractiveClaudeArgs(cfg())).not.toContain('--settings');
  });

  it('Opus + 켬 이면 `--settings` 파일에 `fastMode: true` 로 실린다', () => {
    const args = buildInteractiveClaudeArgs(cfg({ model: 'opus', fastMode: true }));
    expect(args).toContain('--settings');
    expect(settingsBody(args)).toEqual({ fastMode: true });
  });

  it('`--fast` 같은 플래그는 절대 나가지 않는다 — 그런 플래그는 CLI 에 없다', () => {
    const args = buildInteractiveClaudeArgs(cfg({ model: 'opus', fastMode: true }));
    expect(args).not.toContain('--fast');
    expect(args).not.toContain('--fast-mode');
  });

  it.each(['sonnet', 'haiku'])('%s 에서는 켜도 아무것도 안 붙는다 — CLI 가 사유도 없이 무시하는 조합', (model) => {
    expect(buildInteractiveClaudeArgs(cfg({ model, fastMode: true }))).not.toContain('--settings');
  });

  it('풀ID 핀이 alias 를 이긴다 — 옛 Opus 를 핀하면 Fast 가 실리지 않는다', () => {
    const args = buildInteractiveClaudeArgs(cfg({ model: 'opus', modelVersion: 'claude-opus-4-7', fastMode: true }));
    expect(args).not.toContain('--settings');
  });

  it('1M 변형은 접미사일 뿐이라 그대로 실린다', () => {
    const args = buildInteractiveClaudeArgs(cfg({ model: 'opus', modelVersion: 'claude-opus-5', fastMode: true }));
    expect(settingsBody(args)).toEqual({ fastMode: true });
  });

  it('Opus 4.8 핀은 Fast 를 싣지 않는다 — 11-30 제거 뒤엔 그 요청이 오류로 끝나고 표준으로 내려가지 않는다', () => {
    expect(buildInteractiveClaudeArgs(cfg({ model: 'opus', modelVersion: 'claude-opus-4-8', fastMode: true }))).not.toContain('--settings');
    expect(supportsFastMode('claude-opus-4-8')).toBe(false);
    expect(supportsFastMode('claude-opus-4-8[1m]')).toBe(false);
    expect(supportsFastMode('claude-opus-5-5')).toBe(true);
    expect(supportsFastMode('claude-opus-5-5[1m]')).toBe(true);
    expect(supportsFastMode('opus')).toBe(true);
  });

  it('이 에이전트만의 자동 압축도 같은 한 장에 실린다 — CMD 에 CLI 기본은 싣지 않는다', () => {
    const own = buildInteractiveClaudeArgs(cfg({ model: 'opus', fastMode: true, autoCompactOwn: 700_000 }));
    expect(own.filter((a) => a === '--settings')).toHaveLength(1);
    expect(settingsBody(own)).toEqual({ fastMode: true, autoCompactEnabled: true, autoCompactWindow: 700_000 });
    expect(settingsBody(buildInteractiveClaudeArgs(cfg({ autoCompactOwn: 'off' })))).toEqual({ autoCompactEnabled: false });
    const { prefill } = buildInteractiveCliPrefill({ config: cfg({ model: 'opus' }), claudeBinPath: 'claude', platform: 'linux' });
    expect(prefill).not.toContain('--settings');
  });

  it('기억과 함께 켜도 `--settings` 는 **정확히 한 번** — 두 번이면 앞엣것이 죽는다', () => {
    const args = buildInteractiveClaudeArgs(cfg({
      model: 'opus',
      fastMode: true,
      memory: 'user',
    }));
    expect(args.filter((a) => a === '--settings')).toHaveLength(1);
    const body = settingsBody(args);
    expect(body?.fastMode).toBe(true);
    expect(typeof body?.autoMemoryDirectory).toBe('string');
  });
});

/**
 * §4 (CLI 사양 추종) 규약 (3) — 목록에 없는 내장 도구는 그 에이전트에게 없다. `--tools` 를 늘 명시하므로 이 목록이 능력의 상한인데,
 * 빠뜨려도 화면·타입·저장은 멀쩡하다(`LSP`·`Task*`·`PowerShell` 이 빠져 있던 적이 있다). 공식 표를 대조본으로 못 박는다.
 */
describe('도구 목록 — 공식 표 추종', () => {
  it('공식 표와 표 밖 실측 도구가 전부 선택 가능 목록에 있다', () => {
    const missing = [...CLI_BUILTIN_TOOLS, ...CLI_UNDOCUMENTED_TOOLS].filter((t) => !AVAILABLE_AGENT_TOOLS.includes(t));
    expect(missing).toEqual([]);
  });

  it('목록의 이름은 공식 표·표 밖 실측·명시된 legacy 뿐이다 — 오타가 조용히 섞이지 않는다', () => {
    const known = new Set([...CLI_BUILTIN_TOOLS, ...CLI_UNDOCUMENTED_TOOLS, ...LEGACY_AGENT_TOOLS]);
    expect(AVAILABLE_AGENT_TOOLS.filter((t) => !known.has(t))).toEqual([]);
  });

  it('legacy 는 공식 표와 겹치지 않는다 — 표에서 "Removed" 로 내려간 이름만 legacy 다', () => {
    expect(LEGACY_AGENT_TOOLS.filter((t) => CLI_BUILTIN_TOOLS.includes(t))).toEqual([]);
  });

  it('init 이 옛 이름으로 보고한 도구는 별칭을 거쳐 대조한다 — `Task` 는 우리 `Agent` 다', () => {
    expect(toolsMissingFromCatalog(['Task', 'Read', 'Bash'])).toEqual([]);
    expect(toolsMissingFromCatalog(['Task', 'BrandNewTool', 'BrandNewTool'])).toEqual(['BrandNewTool']);
  });

  it('중복이 없다', () => {
    expect(new Set(AVAILABLE_AGENT_TOOLS).size).toBe(AVAILABLE_AGENT_TOOLS.length);
  });

  it('기본 설정은 목록 전체를 갖는다', () => {
    expect(DEFAULT_AGENT_CONFIG.tools).toEqual([...AVAILABLE_AGENT_TOOLS]);
  });

  it('그 도구들이 실제로 `--tools` 로 나간다', () => {
    const args = buildInteractiveClaudeArgs(cfg());
    const tools = (valueOf(args, '--tools') ?? '').split(',');
    for (const t of CLI_BUILTIN_TOOLS) expect(tools).toContain(t);
  });
});

/** §4 (CLI 사양 추종) — 도구 백필은 한 번만 돈다. 세대 도장이 없으면 복원·병합 때마다 돌아 사용자가 끈 도구가 재시작마다 되살아난다. */
describe('도구 백필 — 세대 도장', () => {
  it('기본 설정에는 현행 세대 도장이 찍혀 있다', () => {
    expect(DEFAULT_AGENT_CONFIG.toolsBackfillGen).toBe(AGENT_TOOLS_BACKFILL_GEN);
  });

  it('새 도구를 넣으면서 세대를 안 올리면 이미 백필받은 설정은 그 도구를 영영 못 갖는다', () => {
    // 목록이 커졌는데 세대가 1 에 머물러 있으면 이 검사가 먼저 걸린다.
    expect(AGENT_TOOLS_BACKFILL_GEN).toBeGreaterThanOrEqual(3);
  });

  it('백필 대상은 선택 가능 목록 전체다 — 손으로 나열하다 빠뜨리는 자리를 없앤다', () => {
    expect([...BACKFILL_AGENT_TOOLS]).toEqual([...AVAILABLE_AGENT_TOOLS]);
  });

  it('세대 차분 표의 마지막 세대가 현행 세대다 — 표에 적고 세대를 안 올리면(또는 그 반대면) 새 도구가 안 간다', () => {
    const gens = Object.keys(AGENT_TOOLS_GEN_ADDITIONS).map(Number);
    expect(Math.max(...gens)).toBe(AGENT_TOOLS_BACKFILL_GEN);
    for (const tools of Object.values(AGENT_TOOLS_GEN_ADDITIONS)) {
      for (const t of tools) expect(AVAILABLE_AGENT_TOOLS).toContain(t);
    }
  });

  it('세대 3 에서 좁혀 둔 에이전트는 새 도구만 받는다 — 끈 Bash·Write 가 되살아나지 않는다', () => {
    const out = backfillAgentTools({ tools: ['Read', 'Glob', 'Grep', 'LSP'], toolsBackfillGen: 3 });
    expect(out.tools).not.toContain('Bash');
    expect(out.tools).not.toContain('Write');
    expect(out.tools).toEqual(['Read', 'Glob', 'Grep', 'LSP', ...AGENT_TOOLS_GEN_ADDITIONS[4]!]);
    expect(out.toolsBackfillGen).toBe(AGENT_TOOLS_BACKFILL_GEN);
  });

  it('도장이 없는 옛 설정은 종전대로 목록 전체를 채운다', () => {
    const out = backfillAgentTools({ tools: ['Read'] });
    expect(new Set(out.tools)).toEqual(new Set(AVAILABLE_AGENT_TOOLS));
  });

  it('현행 세대 도장이면 건드리지 않는다', () => {
    const cfgIn = { tools: ['Read'], toolsBackfillGen: AGENT_TOOLS_BACKFILL_GEN };
    expect(backfillAgentTools(cfgIn)).toBe(cfgIn);
  });
});

describe('스폰 인자 — 미지의 플래그 차단', () => {  /**
   * 이 함수가 낼 수 있는 플래그 전부. **설치된 CLI 의 `--help` 로 실재를 확인한 것만** 올린다
   * (확인 방법: `claude <플래그> --print` 를 프롬프트 없이 실행 — 통과하면 "Input must be provided",
   * 없는 플래그면 "unknown option"). 새 플래그를 달면서 이 목록을 고치지 않으면 이 검사가 막는다.
   */
  const ALLOWED = new Set([
    // `--autocompact` 는 나가지 않는다(§4 CLI 사양 추종 (5)) — 다시 싣는다면 이 목록과 SSOT 를 함께 고친다.
    '--model', '--permission-mode', '--dangerously-skip-permissions', '--effort',
    '--tools', '--disallowedTools', '--allowedTools', '--mcp-config', '--settings',
    '--worktree', '--exclude-dynamic-system-prompt-sections',
    '--setting-sources', '--safe-mode', '--betas', '--append-system-prompt',
    '--agents', '--plugin-dir', '--system-prompt-snapshot',
  ]);

  it('모든 설정을 켜도 목록 밖 플래그는 나오지 않는다', () => {
    const args = buildInteractiveClaudeArgs(cfg({
      model: 'opus',
      permissionMode: 'acceptEdits',
      effort: 'high',
      isolation: 'worktree',
      disallowedTools: ['Bash'],
      settingSources: ['local'],
      safeMode: true,
      betas: ['b1'],
      excludeDynamicSystemPromptSections: true,
      fastMode: true,
      memory: 'user',
      rules: '규칙',
      agentDefinitions: [{ name: 'reviewer', description: '검토', prompt: '너는 검토자다' }],
      pluginDirs: ['C:/plugins/a'],
    }), { includeRules: true });
    const flags = args.filter((a) => a.startsWith('--'));
    expect(flags.length).toBeGreaterThan(0);
    for (const f of flags) expect(ALLOWED).toContain(f);
  });
});

/**
 * §4 (CLI 사양 추종) — 세션 한정 서브에이전트 정의(`--agents`). 우리는 순서 있는 배열, CLI 는 이름 키 객체를 받는다(뒤집는 자리는 하나).
 * 반쯤 채운 정의를 넘기지 마라 — `description`/`prompt` 중 하나만 있으면 CLI 가 인자 파싱에서 거부해 에이전트가 통째로 못 뜬다.
 */
describe('스폰 인자 — 세션 한정 서브에이전트(--agents)', () => {
  const parse = (args: string[]): Record<string, Record<string, unknown>> =>
    JSON.parse(valueOf(args, '--agents') ?? '{}') as Record<string, Record<string, unknown>>;

  it('미설정이면 플래그가 아예 없다', () => {
    expect(buildInteractiveClaudeArgs(cfg())).not.toContain('--agents');
    expect(buildInteractiveClaudeArgs(cfg({ agentDefinitions: [] }))).not.toContain('--agents');
  });

  it('이름을 키로 하는 객체로 뒤집힌다', () => {
    const args = buildInteractiveClaudeArgs(cfg({
      agentDefinitions: [
        { name: 'reviewer', description: '코드 검토', prompt: '너는 검토자다', tools: ['Read', 'Grep'], model: 'sonnet' },
      ],
    }));
    expect(parse(args)).toEqual({
      reviewer: { description: '코드 검토', prompt: '너는 검토자다', tools: ['Read', 'Grep'], model: 'sonnet' },
    });
  });

  it('선택 필드는 비면 키 자체가 안 실린다', () => {
    const args = buildInteractiveClaudeArgs(cfg({
      agentDefinitions: [{ name: 'debugger', description: '디버깅', prompt: '너는 디버거다', tools: [], model: '  ' }],
    }));
    expect(parse(args)['debugger']).toEqual({ description: '디버깅', prompt: '너는 디버거다' });
  });

  it('이름은 CLI 규칙(소문자·하이픈)으로 다듬어 나간다', () => {
    const args = buildInteractiveClaudeArgs(cfg({
      agentDefinitions: [{ name: '  Code Reviewer:v2  ', description: 'd', prompt: 'p' }],
    }));
    expect(Object.keys(parse(args))).toEqual(['code-reviewer-v2']);
  });

  it('이름은 256자에서 자른다 — CLI 2.1.292 부터 에이전트 이름 상한이다', () => {
    const long = `${'a'.repeat(255)}-${'b'.repeat(40)}`; // 256번째 글자가 하이픈 — 자른 끝에 하이픈이 남는 자리
    const args = buildInteractiveClaudeArgs(cfg({
      agentDefinitions: [{ name: long, description: 'd', prompt: 'p' }],
    }));
    const [name] = Object.keys(parse(args));
    expect(name).toBe('a'.repeat(255));
    expect(name!.length).toBeLessThanOrEqual(256);
  });

  it('필수 항목이 빈 정의는 통째로 버린다 — 스폰을 죽이지 않는다', () => {
    const args = buildInteractiveClaudeArgs(cfg({
      agentDefinitions: [
        { name: 'ok', description: 'd', prompt: 'p' },
        { name: '', description: 'd', prompt: 'p' },
        { name: 'nodesc', description: '   ', prompt: 'p' },
        { name: 'noprompt', description: 'd', prompt: '' },
      ],
    }));
    expect(Object.keys(parse(args))).toEqual(['ok']);
  });

  it('쓸 만한 정의가 하나도 없으면 빈 객체 대신 플래그를 안 붙인다', () => {
    const args = buildInteractiveClaudeArgs(cfg({
      agentDefinitions: [{ name: '', description: '', prompt: '' }],
    }));
    expect(args).not.toContain('--agents');
  });

  it('이름이 겹치면 먼저 적은 것이 남는다(뒤엣것이 조용히 덮지 않는다)', () => {
    const args = buildInteractiveClaudeArgs(cfg({
      agentDefinitions: [
        { name: 'dup', description: '첫째', prompt: 'p1' },
        { name: 'DUP', description: '둘째', prompt: 'p2' },
      ],
    }));
    expect(parse(args)).toEqual({ dup: { description: '첫째', prompt: 'p1' } });
  });
});

/**
 * §4 (CLI 사양 추종) — 세션 한정 플러그인(`--plugin-dir`).
 * **반복 플래그**라 경로마다 한 번씩 붙는다 — 쉼표로 이으면 CLI 가 그 전체를 폴더 이름 하나로 읽는다.
 */
describe('스폰 인자 — 세션 한정 플러그인(--plugin-dir)', () => {
  const dirsOf = (args: string[]): string[] =>
    args.flatMap((a, i) => (a === '--plugin-dir' ? [args[i + 1] ?? ''] : []));

  it('미설정이면 플래그가 없다', () => {
    expect(buildInteractiveClaudeArgs(cfg())).not.toContain('--plugin-dir');
    expect(buildInteractiveClaudeArgs(cfg({ pluginDirs: [] }))).not.toContain('--plugin-dir');
  });

  it('경로마다 플래그가 한 번씩 반복된다', () => {
    const args = buildInteractiveClaudeArgs(cfg({ pluginDirs: ['C:/a', '/srv/plugins/b', 'C:/c.zip'] }));
    expect(dirsOf(args)).toEqual(['C:/a', '/srv/plugins/b', 'C:/c.zip']);
  });

  it('빈 줄·중복은 걸러내되 경로 글자는 손대지 않는다(리눅스는 대소문자를 구분한다)', () => {
    const args = buildInteractiveClaudeArgs(cfg({ pluginDirs: ['  /p/A  ', '', '/p/A', '/p/a'] }));
    expect(dirsOf(args)).toEqual(['/p/A', '/p/a']);
  });
});

/**
 * §4 (CLI 사양 추종) — Bash 타임아웃은 플래그가 아니라 env 로 나간다(허용 플래그 목록 검사 밖이라 여기서 못 박는다).
 * 미설정이면 키 자체가 없어야 한다 — 빈 문자열·'0' 이 실리면 CLI 가 타임아웃 0 으로 잡아 Bash 가 즉시 죽는다.
 */
describe('스폰 env — Bash 타임아웃', () => {
  it('미설정이면 키가 아예 없다 — 종전과 같은 env 로 뜬다', () => {
    expect(buildBashTimeoutEnv(cfg())).toEqual({});
  });

  it('설정하면 ms 문자열로 나간다', () => {
    expect(buildBashTimeoutEnv(cfg({ bashDefaultTimeoutMs: 300_000, bashMaxTimeoutMs: 3_600_000 })))
      .toEqual({ BASH_DEFAULT_TIMEOUT_MS: '300000', BASH_MAX_TIMEOUT_MS: '3600000' });
  });

  it('한쪽만 설정하면 그 키만 나간다 — 둘은 직교 축이다', () => {
    expect(buildBashTimeoutEnv(cfg({ bashMaxTimeoutMs: 1_800_000 })))
      .toEqual({ BASH_MAX_TIMEOUT_MS: '1800000' });
  });

  it('범위 밖(0 · 음수 · 24시간 초과)은 미설정으로 떨어진다', () => {
    expect(buildBashTimeoutEnv(cfg({ bashDefaultTimeoutMs: 0, bashMaxTimeoutMs: -1 }))).toEqual({});
    expect(buildBashTimeoutEnv(cfg({ bashMaxTimeoutMs: 86_400_001 }))).toEqual({});
  });
});

// §4 (xhigh effort 등급) — Effort 칸은 Opus 만이 아니라 클로드 네 패밀리에 열린다.
// 2.1.300 실측: Fable 5.1·Sonnet 5.5·Haiku 5.5·옛 Sonnet 4.5·Haiku 4.5 모두 `--effort` 를 거부하지 않았다.
describe('Effort 칸 — 클로드 네 패밀리에 열리고, 고른 값은 모델을 가리지 않고 실린다', () => {
  it('alias 네 패밀리와 그 풀ID 는 열린다', () => {
    for (const id of ['opus', 'fable', 'sonnet', 'haiku', 'claude-opus-5-5', 'claude-fable-5-1', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-opus-5-5[1m]']) {
      expect(supportsEffortSelection(id)).toBe(true);
    }
  });

  it('패밀리 밖(빈 값·레지스트리가 새로 알려 준 패밀리·다른 엔진의 모델)은 닫힌다', () => {
    for (const id of ['', undefined, null, 'mythos', 'claude-mythos-1', 'gpt-5.5', 'qwen3.8-27b']) {
      expect(supportsEffortSelection(id)).toBe(false);
    }
  });

  it('Opus 밖의 모델에도 고른 값이 그대로 --effort 로 나가고, default 는 붙지 않는다', () => {
    for (const model of ['fable', 'sonnet', 'haiku']) {
      const args = buildInteractiveClaudeArgs(cfg({ model, effort: 'max' }));
      const i = args.indexOf('--effort');
      expect(i).toBeGreaterThan(-1);
      expect(args[i + 1]).toBe('max');
      expect(buildInteractiveClaudeArgs(cfg({ model, effort: 'default' }))).not.toContain('--effort');
    }
  });
});

// §4 (상태바 모델 칸 ③⑤) — 별칭 치환은 설치본이 아는 만큼만. 2.1.300 도움말은 `--model` 예로 fable 을 적는데 종전 치환 셋이 fable 을
// 시드 최신 풀ID 로 바꿔 CLI 가 자기 최신(Fable 5.2)을 고를 기회가 없었다 — 대화록에 옛 판만 남아 관측 경로도 배우지 못했다.
describe('모델 별칭 — CLI 가 아는 별칭은 bare 로, 모르는 별칭만 레지스트리 latest 로', () => {
  afterEach(() => vi.restoreAllMocks());

  const withAliases = (nativeModelAliases: string[] | undefined) => {
    const real = modelRegistryService.getRegistry();
    vi.spyOn(modelRegistryService, 'getRegistry').mockReturnValue({ ...real, nativeModelAliases });
    return real;
  };

  it('도움말이 fable 을 적었으면 `--model fable` 그대로 나간다 — CLI 가 자기 latest 로 해소한다', () => {
    withAliases(['fable', 'opus', 'sonnet']);
    expect(valueOf(buildInteractiveClaudeArgs(cfg({ model: 'fable' })), '--model')).toBe('fable');
  });

  it('도움말을 못 읽었으면(폴백 셋) fable 은 레지스트리 latest 풀ID 로 치환된다 — 모르는 별칭을 bare 로 받은 옛 판은 opus 로 떨어졌다', () => {
    const real = withAliases(undefined);
    const v = valueOf(buildInteractiveClaudeArgs(cfg({ model: 'fable' })), '--model');
    expect(v).toMatch(/^claude-fable-\d/);
    expect(v).toBe(resolveAliasToLatest('fable', real));
  });

  it('폴백 셋(opus·sonnet·haiku)은 도움말과 무관하게 bare 다', () => {
    withAliases(undefined);
    expect(valueOf(buildInteractiveClaudeArgs(cfg({ model: 'sonnet' })), '--model')).toBe('sonnet');
    expect(valueOf(buildInteractiveClaudeArgs(cfg({ model: 'haiku' })), '--model')).toBe('haiku');
    // opus 는 1M 기본이라 `[1m]` 이 붙되 별칭은 그대로다.
    expect(valueOf(buildInteractiveClaudeArgs(cfg({ model: 'opus' })), '--model')).toMatch(/^opus/);
  });

  it('핀(modelVersion)은 별칭 판정보다 앞선다', () => {
    withAliases(['fable', 'opus', 'sonnet']);
    expect(valueOf(buildInteractiveClaudeArgs(cfg({ model: 'fable', modelVersion: 'claude-fable-5-1' })), '--model')).toBe('claude-fable-5-1');
  });
});
