import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { AgentConfig, AgentProvider, BubbleData, ProjectCheckpoint, UserDefaults } from '@vibisual/shared';
import { AGENT_TOOLS_BACKFILL_GEN, AVAILABLE_AGENT_TOOLS, AVAILABLE_PERMISSION_MODES, CMD_AGENT_COLOR, DEFAULT_AGENT_CONFIG, ENGINE_DEFAULT_PERMISSION_MODE } from '@vibisual/shared';
import { readServerSource } from '../serverSource.testHelpers.js';

/**
 * §4 (설정 3층) — 에이전트 설정이 에이전트 → 설정 창 → 내장 순으로 풀리는지 고정한다. 넷 다 화면엔 정상으로 보이며 깨진다:
 * (1) 생성 때 전역값을 복사해 넣으면 설정 창을 고쳐도 기존 버블에 안 닿는다(어느 칸이 사용자의 뜻인지 데이터가 사라진다).
 * (2) 관측 모델을 저장분에 쓰면서 도구 목록까지 내장 기본으로 덮으면 설정 창의 도구 선택이 살아남지 못한다.
 * (3) 도구 백필은 전역 프리셋에도 돈다 — 아니면 옛 전역 목록이 모든 새 에이전트의 상한이 된다(씨앗의 세대 도장 탓에 복원으로도 안 풀린다).
 * (4) 완성본만 있는 옛 체크포인트 이관은 동작을 바꾸지 않는다(갈라진 칸은 갈라진 채, 같던 칸은 위층을 따라).
 */

/** 이 테스트가 흉내내는 설정 창의 전역 기본값. 실제 `~/.vibisual/user-defaults.json` 은 읽지 않는다. */
const globalDefaults: { value: UserDefaults } = { value: { updatedAt: 1 } };

function setGlobalDefaults(agentConfig: UserDefaults['agentConfig']): void {
  globalDefaults.value = { agentConfig, updatedAt: (globalDefaults.value.updatedAt ?? 0) + 1 };
}

vi.mock('./userDefaultsService.js', () => ({
  userDefaultsService: { get: () => globalDefaults.value, subscribe: () => () => {} },
}));

const { ProjectGraph } = await import('./projectGraph.js');

/** 창이 저장하는 것과 같은 모양 — 완성본 한 벌(서버가 갈라진 칸만 남긴다). */
function fullConfig(graph: InstanceType<typeof ProjectGraph>, agentId: string, patch: Partial<AgentConfig>): AgentConfig {
  const base = graph.getAgentConfig(agentId);
  if (!base) throw new Error(`no config for ${agentId}`);
  return { ...base, ...patch };
}

beforeEach(() => {
  globalDefaults.value = { updatedAt: 1 };
});

describe('§4 설정 3층 — 안 건드린 칸은 설정 창을 따라간다', () => {
  it('이미 만들어져 있던 에이전트도 설정 창 변경을 따라간다', () => {
    const graph = new ProjectGraph();
    const agent = graph.createCustomAgent('Follower');

    // 만들 때는 전역이 비어 있었다 → 내장 기본.
    expect(graph.getAgentConfig(agent.id)?.model).toBe(DEFAULT_AGENT_CONFIG.model);

    // 만든 **뒤에** 설정 창을 고쳐도 기존 버블에 닿아야 한다.
    setGlobalDefaults({ model: 'sonnet', effort: 'high' });

    expect(graph.getAgentConfig(agent.id)?.model).toBe('sonnet');
    expect(graph.getAgentConfig(agent.id)?.effort).toBe('high');
  });

  it('개별로 고친 칸은 그 에이전트에 못 박히고, 나머지는 계속 따라간다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ model: 'sonnet', effort: 'high' });
    const agent = graph.createCustomAgent('Pinned');

    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { model: 'opus' }));

    // 못 박은 칸 하나만 저장된다.
    expect(graph.getAgentConfigOverrides(agent.id)).toEqual({ model: 'opus' });

    // 전역을 다시 바꿔도 못 박은 칸은 그대로, 안 건드린 칸은 따라간다.
    setGlobalDefaults({ model: 'haiku', effort: 'max' });
    expect(graph.getAgentConfig(agent.id)?.model).toBe('opus');
    expect(graph.getAgentConfig(agent.id)?.effort).toBe('max');
  });

  it('창을 열어 아무것도 안 고치고 저장하면 못 박히는 칸이 없다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ model: 'sonnet', permissionMode: 'acceptEdits' });
    const agent = graph.createCustomAgent('Untouched');

    // 완성본을 한 번 저장해도 그 시점 전역값 한 벌이 굳지 않는다(덮어쓴 칸이 비어 있다).
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, {}));

    expect(graph.getAgentConfigOverrides(agent.id)).toEqual({});
    setGlobalDefaults({ model: 'haiku', permissionMode: 'plan' });
    expect(graph.getAgentConfig(agent.id)?.model).toBe('haiku');
    expect(graph.getAgentConfig(agent.id)?.permissionMode).toBe('plan');
  });

  // 개별 저장은 개별로 남는다 — 전역과 같은 값으로 바꿔도 그 버블이 고른 값이다(위층과만 대조하면 그 순간 빠져 전역이 바뀔 때 따라 바뀐다).
  it('못 박은 칸을 전역과 같은 값으로 바꿔도 그 값으로 남고, 전역이 바뀌어도 따라가지 않는다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ model: 'sonnet' });
    const agent = graph.createCustomAgent('Reverted');

    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { model: 'opus' }));
    expect(graph.getAgentConfigOverrides(agent.id)).toEqual({ model: 'opus' });

    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { model: 'sonnet' }));
    expect(graph.getAgentConfigOverrides(agent.id)).toEqual({ model: 'sonnet' });

    setGlobalDefaults({ model: 'haiku' });
    expect(graph.getAgentConfig(agent.id)?.model).toBe('sonnet');
  });

  it('CMD·로컬 버블의 정체성은 위층이 정할 수 없으므로 태어날 때부터 못 박힌다', () => {
    const graph = new ProjectGraph();
    const cmd = graph.createCustomAgent('Term', undefined, null, { executionMode: 'interactive-terminal' });

    expect(graph.getAgentConfigOverrides(cmd.id)?.executionMode).toBe('interactive-terminal');
    // 정체성만으로는 "사용자가 손댔다"가 되지 않는다(만들자마자 자동 동기화에서 빠지면 안 된다).
    expect(graph.getAgentConfig(cmd.id)?.executionMode).toBe('interactive-terminal');
  });

  it('Codex CMD 는 코덱스 기본을 물려받고, 고른 코덱스 칸만 cmdProvider 에 남는다', () => {
    const graph = new ProjectGraph();
    const cmd = graph.createCustomAgent('Codex term', undefined, null, { executionMode: 'interactive-terminal', cliKind: 'codex' });
    expect(graph.getAgentConfig(cmd.id)?.permissionMode).toBe(ENGINE_DEFAULT_PERMISSION_MODE.codex);

    graph.setAgentConfig(cmd.id, fullConfig(graph, cmd.id, { cmdProvider: { kind: 'codex-cli', modelId: '', webSearch: 'live' } }));
    const saved = graph.getAgentConfigOverrides(cmd.id);
    expect(saved?.cmdProvider).toMatchObject({ kind: 'codex-cli', webSearch: 'live' });
    expect(saved?.provider).toBeUndefined();
    expect(saved).not.toHaveProperty('permissionMode');

    // 다른 CLI 로 바꿔도 코덱스 칸은 남고, 권한은 그 엔진의 기본으로 돌아간다.
    graph.setAgentConfig(cmd.id, fullConfig(graph, cmd.id, { cliKind: 'claude', permissionMode: ENGINE_DEFAULT_PERMISSION_MODE.claude }));
    expect(graph.getAgentConfig(cmd.id)?.permissionMode).toBe(ENGINE_DEFAULT_PERMISSION_MODE.claude);
    expect(graph.getAgentConfigOverrides(cmd.id)?.cmdProvider).toMatchObject({ webSearch: 'live' });
  });
});

/**
 * §4 (2-a) — 내장 권한 모드는 엔진마다 다르다. 클로드는 `auto`(CLI 분류기), 코덱스·로컬은 `default` 그대로
 * (코덱스 `auto` 는 분류기 없이 `approval never` 라 같은 이름이 다른 뜻이다). 설정 창·개별 저장값은 늘 내장 기본을 이긴다.
 */
describe('§4 (2-a) 내장 권한 모드 — 클로드 auto, 코덱스·로컬 default', () => {
  it('설정 창을 안 만졌으면 새 클로드 버블은 auto 다', () => {
    const graph = new ProjectGraph();
    const agent = graph.createCustomAgent('Fresh');

    expect(graph.getAgentConfig(agent.id)?.permissionMode).toBe('auto');
  });

  it('코덱스·로컬 버블은 클로드 값을 따라가지 않는다 — default 그대로', () => {
    const graph = new ProjectGraph();
    const codex = graph.createCustomAgent('Codex', undefined, null, { provider: { kind: 'codex-cli', modelId: '' } });
    const local = graph.createCustomAgent('Local', undefined, null, { provider: { kind: 'local-llama', modelId: '' } });

    expect(graph.getAgentConfig(codex.id)?.permissionMode).toBe('default');
    expect(graph.getAgentConfig(local.id)?.permissionMode).toBe('default');
  });

  it('설정 창에 저장한 권한 모드가 내장 기본을 이긴다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ permissionMode: 'default' });
    const agent = graph.createCustomAgent('Manual by options');

    expect(graph.getAgentConfig(agent.id)?.permissionMode).toBe('default');
  });

  it('새 버블에서 Manual 을 고르면 내장 기본과 달라 그 버블에 못 박힌다', () => {
    const graph = new ProjectGraph();
    const agent = graph.createCustomAgent('Manual by bubble');
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { permissionMode: 'default' }));

    expect(graph.getAgentConfigOverrides(agent.id)).toEqual({ permissionMode: 'default' });
    expect(graph.getAgentConfig(agent.id)?.permissionMode).toBe('default');
  });

  // 표에 모르는 값이 들어가면 저장은 되돌려지고(`applyIngressPermissionGuard`) CLI 로는 플래그가 빠진다.
  it('엔진별 내장 값은 전부 선택 가능한 모드다', () => {
    for (const mode of Object.values(ENGINE_DEFAULT_PERMISSION_MODE)) {
      expect(AVAILABLE_PERMISSION_MODES).toContain(mode);
    }
  });
});

describe('§4 설정 3층 — 도구 목록', () => {
  it('전역 프리셋의 옛 도구 목록도 백필을 받는다(신규 에이전트가 도구를 잃지 않는다)', () => {
    const graph = new ProjectGraph();
    // 판올림 전에 저장된 모양 — 짧은 목록 + 세대 도장 없음.
    setGlobalDefaults({ tools: ['Read', 'Bash'] });
    const agent = graph.createCustomAgent('Toolful');

    const tools = graph.getAgentConfig(agent.id)?.tools ?? [];
    expect(tools).toEqual(expect.arrayContaining([...AVAILABLE_AGENT_TOOLS]));
    expect(tools).toContain('TodoWrite');
  });

  it('사용자가 전역에서 고른 도구 목록이 자동 동기화로 되돌아가지 않는다', () => {
    const graph = new ProjectGraph();
    // 세대 도장이 찍힌 = "이 목록은 지금 화면에서 직접 고른 것" 이라는 뜻.
    setGlobalDefaults({ tools: ['Read', 'Bash'], toolsBackfillGen: AGENT_TOOLS_BACKFILL_GEN });
    const agent = graph.createCustomAgent('Narrow');

    // 스냅샷이 도구를 내장 전체 목록으로 되돌리면 안 된다("tools reset to all").
    graph.getSnapshot();

    expect(graph.getAgentConfig(agent.id)?.tools).toEqual(['Read', 'Bash']);
  });
});

describe('§4 설정 3층 — 영속화', () => {
  it('저장분은 갈라진 칸만 담고, 구버전용 완성본 사본도 함께 남는다', () => {
    const graph = new ProjectGraph();
    const project = graph.registerProject(process.cwd());
    setGlobalDefaults({ model: 'sonnet' });
    const agent = graph.createCustomAgent('Saved', undefined, project.name);
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { maxTurns: 42 }));

    const cp = graph.toProjectCheckpoint(project.name);
    expect(cp?.agentConfigOverrides?.[agent.id]).toEqual({ maxTurns: 42 });
    // 되돌아간 구버전 앱은 이 사본만 읽는다 — 빼면 그 사용자의 에이전트가 전부 내장 기본이 된다.
    expect(cp?.agentConfigs?.[agent.id]?.maxTurns).toBe(42);
    expect(cp?.agentConfigs?.[agent.id]?.model).toBe('sonnet');
  });

  it('갈라진 칸만 담긴 저장분을 왕복해도 못 박은 값과 따라가는 값이 그대로다', () => {
    const graph = new ProjectGraph();
    const project = graph.registerProject(process.cwd());
    setGlobalDefaults({ model: 'sonnet', effort: 'high' });
    const agent = graph.createCustomAgent('RoundTrip', undefined, project.name);
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { model: 'opus' }));
    const cp = graph.toProjectCheckpoint(project.name)!;

    const restored = new ProjectGraph();
    restored.restoreFromCheckpoint(cp);

    expect(restored.getAgentConfig(agent.id)?.model).toBe('opus');
    setGlobalDefaults({ model: 'haiku', effort: 'max' });
    expect(restored.getAgentConfig(agent.id)?.model).toBe('opus');
    expect(restored.getAgentConfig(agent.id)?.effort).toBe('max');
  });

  it('판올림 전 저장분(완성본만)을 열어도 지금 동작이 바뀌지 않는다', () => {
    const graph = new ProjectGraph();
    const project = graph.registerProject(process.cwd());
    const agent = graph.createCustomAgent('Legacy', undefined, project.name);
    const cp = graph.toProjectCheckpoint(project.name)!;

    // 옛 모양으로 되돌린다 — 완성본 한 벌만 있고 갈라진 칸 필드는 없다.
    const legacy: ProjectCheckpoint = {
      ...cp,
      agentConfigOverrides: undefined,
      agentConfigs: {
        [agent.id]: { ...DEFAULT_AGENT_CONFIG, model: 'opus', effort: 'high', tools: ['Read'], toolsBackfillGen: undefined },
      },
    };

    setGlobalDefaults({ model: 'sonnet' });
    const restored = new ProjectGraph();
    restored.restoreFromCheckpoint(legacy);

    // 기본값과 **달랐던** 칸은 갈라진 채 남아 계속 그 값으로 돈다.
    expect(restored.getAgentConfig(agent.id)?.model).toBe('opus');
    expect(restored.getAgentConfig(agent.id)?.effort).toBe('high');
    // 옛 저장분의 짧은 도구 목록은 **옮기기 전에** 백필된다(짧은 목록이 못 박히면 영영 못 받는다).
    expect(restored.getAgentConfig(agent.id)?.tools).toContain('TodoWrite');
  });

  it('없앤 자동 압축 칸은 저장분을 읽을 때 걷힌다 — 갈라진 칸 저장분·완성본 저장분 둘 다', () => {
    const graph = new ProjectGraph();
    const project = graph.registerProject(process.cwd());
    const agent = graph.createCustomAgent('Retired', undefined, project.name);
    const cp = graph.toProjectCheckpoint(project.name)!;
    const stale = { autoCompact: '200000', autoCompactPct: 60 };

    const sparse = new ProjectGraph();
    sparse.restoreFromCheckpoint({ ...cp, agentConfigOverrides: { [agent.id]: { model: 'opus', ...stale } as Partial<AgentConfig> } });
    expect(sparse.getAgentConfigOverrides(agent.id)).toEqual({ model: 'opus' });

    const full = new ProjectGraph();
    full.restoreFromCheckpoint({
      ...cp,
      agentConfigOverrides: undefined,
      agentConfigs: { [agent.id]: { ...DEFAULT_AGENT_CONFIG, model: 'opus', ...stale } as AgentConfig },
    });
    expect(full.getAgentConfig(agent.id)?.model).toBe('opus');
    expect(full.getAgentConfigOverrides(agent.id)).not.toHaveProperty('autoCompact');
    expect(full.getAgentConfigOverrides(agent.id)).not.toHaveProperty('autoCompactPct');
  });

  it('전역과 같던 칸은 마이그레이션 뒤 위층을 따라간다', () => {
    const graph = new ProjectGraph();
    const project = graph.registerProject(process.cwd());
    const agent = graph.createCustomAgent('Same', undefined, project.name);
    const cp = graph.toProjectCheckpoint(project.name)!;

    setGlobalDefaults({ model: 'sonnet' });
    const legacy: ProjectCheckpoint = {
      ...cp,
      agentConfigOverrides: undefined,
      // 저장분의 값이 지금 전역값과 같다 = 사용자가 고른 게 아니라 그때의 전역값이었다.
      agentConfigs: { [agent.id]: { ...DEFAULT_AGENT_CONFIG, model: 'sonnet' } },
    };
    const restored = new ProjectGraph();
    restored.restoreFromCheckpoint(legacy);

    expect(restored.getAgentConfigOverrides(agent.id)?.model).toBeUndefined();
    setGlobalDefaults({ model: 'haiku' });
    expect(restored.getAgentConfig(agent.id)?.model).toBe('haiku');
  });
});

/*
 * §4 (설정 3층) — 관측 모델은 훅 버블에만 얹는다. 우리가 띄운 버블의 모델은 3층이 정하고 관측은 그 결과일 뿐이라, 얹으면 기본값과 같은
 * 모델을 고른 저장이 지난 턴 관측으로 덮여 창·상태바·스폰(`--model`)이 옛 모델로 남는다(전역 opus 에서 Fable → Opus 로 바꿔도 fable 로 돈다).
 */
describe('§4 설정 3층 — 관측 모델은 우리가 띄운 버블의 선택을 덮지 않는다', () => {
  /** 스냅샷이 버블에 실측 모델을 실어 동기화하는 한 걸음만 흉내낸다(대화록·sub 없이). */
  function syncObserved(graph: InstanceType<typeof ProjectGraph>, agent: BubbleData, modelName: string): void {
    (graph as unknown as { syncDetectedAgentConfigs(agents: BubbleData[]): void })
      .syncDetectedAgentConfigs([{ ...agent, modelName }]);
  }

  it('지난 턴이 다른 모델로 돌았어도 기본값과 같은 모델로 바꾼 저장이 산다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ model: 'opus' });
    const agent = graph.createCustomAgent('Switcher');
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { model: 'fable' }));
    syncObserved(graph, agent, 'claude-fable-5-1');

    // 기본값(opus)과 같아도 이 버블이 고른 값이라 못 박힌다 — 지난 턴의 관측이 그 자리를 덮으면 안 된다.
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { model: 'opus' }));
    syncObserved(graph, agent, 'claude-fable-5-1');

    expect(graph.getAgentConfigOverrides(agent.id)?.model).toBe('opus');
    expect(graph.getAgentConfig(agent.id)?.model).toBe('opus');
  });

  it('한 턴 돈 버블도 설정 창의 기본 모델 변경을 따라간다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ model: 'opus' });
    const agent = graph.createCustomAgent('Follower');
    syncObserved(graph, agent, 'claude-opus-5-5');

    setGlobalDefaults({ model: 'sonnet' });
    syncObserved(graph, agent, 'claude-opus-5-5');

    expect(graph.getAgentConfig(agent.id)?.model).toBe('sonnet');
  });

  it('훅 버블은 종전대로 관측 모델이 그 버블의 모델이다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ model: 'opus' });
    // 우리가 띄우지 않은 외부 세션 — 고른 값이 없어 관측이 유일한 진실이다.
    const hook = { id: 'agent-hook-observed', bubbleType: 'agent', customCreated: false } as BubbleData;
    syncObserved(graph, hook, 'claude-sonnet-5');

    expect(graph.getAgentConfig(hook.id)?.model).toBe('sonnet');
  });
});

/*
 * §2.2 (에이전트 CMD) — CMD 색은 생성 때 설정에 구워진다. 상수만 바꾸면 이미 만든 CMD 버블은
 * 옛 teal 로 남아 새 버블과 색이 갈린다 — 복원·병합이 함께 거치는 한 곳에서 옛 색만 옮기는지 고정한다.
 */
describe('§2.2 CMD 버블 색 — 옛 색 이관', () => {
  /** 색을 바꾸기 전에 만든 CMD 버블의 저장분 — 생성 때 구운 색 자리에 `color` 가 들어 있다. */
  function cmdCheckpoint(color: string): { cmdId: string; cp: ProjectCheckpoint } {
    const graph = new ProjectGraph();
    const project = graph.registerProject(process.cwd());
    const cmd = graph.createCustomAgent('Term', undefined, project.name, { executionMode: 'interactive-terminal' });
    const cp = graph.toProjectCheckpoint(project.name)!;
    const overrides = { ...cp.agentConfigOverrides?.[cmd.id], color };
    return { cmdId: cmd.id, cp: { ...cp, agentConfigOverrides: { ...cp.agentConfigOverrides, [cmd.id]: overrides } } };
  }

  it('새로 만든 CMD 버블은 지금 색을 굽는다', () => {
    const graph = new ProjectGraph();
    const cmd = graph.createCustomAgent('Term', undefined, null, { executionMode: 'interactive-terminal' });
    expect(graph.getAgentConfigOverrides(cmd.id)?.color).toBe(CMD_AGENT_COLOR);
  });

  it('옛 teal 로 구워진 CMD 버블은 복원 때 지금 색으로 옮겨진다(대소문자 무관)', () => {
    for (const old of ['#0d9488', '#0D9488']) {
      const { cmdId, cp } = cmdCheckpoint(old);
      const restored = new ProjectGraph();
      restored.restoreFromCheckpoint(cp);

      expect(restored.getAgentConfig(cmdId)?.color).toBe(CMD_AGENT_COLOR);
      // 옮긴 값이 저장분에 들어가야 다음 저장부터 옛 색이 사라진다.
      expect(restored.getAgentConfigOverrides(cmdId)?.color).toBe(CMD_AGENT_COLOR);
      expect(restored.getAgentConfig(cmdId)?.executionMode).toBe('interactive-terminal');
    }
  });

  it('병합으로 들어온 CMD 버블도 같은 규칙으로 옮겨진다', () => {
    const { cmdId, cp } = cmdCheckpoint('#0d9488');
    const merged = new ProjectGraph();
    merged.mergeFromCheckpoint(cp);

    expect(merged.getAgentConfig(cmdId)?.color).toBe(CMD_AGENT_COLOR);
  });

  it('판올림 전 저장분(완성본만)의 CMD 버블도 옮겨진다', () => {
    const { cmdId, cp } = cmdCheckpoint('#0d9488');
    const legacy: ProjectCheckpoint = {
      ...cp,
      agentConfigOverrides: undefined,
      agentConfigs: { [cmdId]: { ...DEFAULT_AGENT_CONFIG, executionMode: 'interactive-terminal', color: '#0d9488' } },
    };
    const restored = new ProjectGraph();
    restored.restoreFromCheckpoint(legacy);

    expect(restored.getAgentConfig(cmdId)?.color).toBe(CMD_AGENT_COLOR);
  });

  it('사용자가 CMD 버블에 고른 다른 색은 그대로 둔다', () => {
    const { cmdId, cp } = cmdCheckpoint('#ef4444');
    const restored = new ProjectGraph();
    restored.restoreFromCheckpoint(cp);

    expect(restored.getAgentConfig(cmdId)?.color).toBe('#ef4444');
  });

  it('CMD 가 아닌 에이전트의 teal 은 건드리지 않는다', () => {
    const graph = new ProjectGraph();
    const project = graph.registerProject(process.cwd());
    const agent = graph.createCustomAgent('Teal', undefined, project.name);
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { color: '#0d9488' }));
    const cp = graph.toProjectCheckpoint(project.name)!;

    const restored = new ProjectGraph();
    restored.restoreFromCheckpoint(cp);

    expect(restored.getAgentConfig(agent.id)?.color).toBe('#0d9488');
  });
});

/*
 * §4 (설정 3층) — 반대 방향: 아래층이 위층에서 켠 축을 끌 수 있는가. 끔이 저장분에 안 남으면 읽는 순간 위층이 도로 얹혀 "개별 설정이 안 먹는다".
 * 미설정을 `undefined` 로 담지 마라 — `sparsifyAgentConfig` 비교에서 `JSON.stringify` 가 키째 버린다. 아래층은 그 축의 미설정 표기
 * (false · '' · [] · 0)를 명시로 보낸다(설정 창이 `null` 로 푼 것과 같은 문제).
 */
describe('§4 설정 3층 — 위층이 켠 것을 아래층에서 끌 수 있다', () => {
  it('전역이 켠 스위치를 이 버블에서 끄면 그 끔이 못 박힌다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ agentCanCompact: true });
    const agent = graph.createCustomAgent('Compact');
    expect(graph.getAgentConfig(agent.id)?.agentCanCompact).toBe(true);

    // 창이 보내는 완성본 — 끔은 undefined 가 아니라 **명시 false** 다.
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { agentCanCompact: false }));

    expect(graph.getAgentConfigOverrides(agent.id)?.agentCanCompact).toBe(false);
    expect(graph.getAgentConfig(agent.id)?.agentCanCompact).toBe(false);
  });

  it('못 박은 끔은 전역을 나중에 또 켜도 흔들리지 않는다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ agentCanCompact: true });
    const agent = graph.createCustomAgent('Pinned');
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { agentCanCompact: false }));

    setGlobalDefaults({ agentCanCompact: true, model: 'sonnet' });

    // 손댄 칸은 그 버블의 뜻이 이기고, 안 건드린 칸은 여전히 위층을 따라간다.
    expect(graph.getAgentConfig(agent.id)?.agentCanCompact).toBe(false);
    expect(graph.getAgentConfig(agent.id)?.model).toBe('sonnet');
  });

  it('전역이 깔아 둔 규칙을 이 버블에서 비울 수 있다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ rules: '전역 규칙' });
    const agent = graph.createCustomAgent('NoRules');
    expect(graph.getAgentConfig(agent.id)?.rules).toBe('전역 규칙');

    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { rules: '' }));

    expect(graph.getAgentConfig(agent.id)?.rules).toBe('');
  });

  it('전역이 고른 목록을 이 버블에서 빈 목록으로 되돌릴 수 있다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ settingSources: ['user', 'project'] });
    const agent = graph.createCustomAgent('NoSources');
    expect(graph.getAgentConfig(agent.id)?.settingSources).toEqual(['user', 'project']);

    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { settingSources: [] }));

    expect(graph.getAgentConfig(agent.id)?.settingSources).toEqual([]);
  });

  it('전역이 건 예산 상한을 이 버블에서 0(무제한)으로 풀 수 있다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ maxBudgetUsd: 5 });
    const agent = graph.createCustomAgent('NoBudget');
    expect(graph.getAgentConfig(agent.id)?.maxBudgetUsd).toBe(5);

    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { maxBudgetUsd: 0 }));

    expect(graph.getAgentConfig(agent.id)?.maxBudgetUsd).toBe(0);
  });

  // 켬이 기본인 축은 반대다 — 위층이 끈 것을 아래층에서 켜려면 명시 `true` 가 저장돼야 한다(undefined 로 접히면 버블마다 못 켠다).
  it('전역이 꺼 둔 켬-기본 축을 이 버블에서 다시 켤 수 있다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ thinking: false });
    const agent = graph.createCustomAgent('Thinker');
    expect(graph.getAgentConfig(agent.id)?.thinking).toBe(false);

    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { thinking: true }));

    expect(graph.getAgentConfig(agent.id)?.thinking).toBe(true);
  });

  // 반대쪽 사고 — 명시 표기를 실어 보낸다고 **안 건드린 칸까지 못 박히면** 3층이 도로 씨앗
  //   모델이 된다(창을 열어 저장만 해도 그 시점 전역값 한 벌이 굳던 판올림 전 동작).
  it('아무것도 안 고치고 저장하면 못 박히는 칸이 없다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ agentCanCompact: true, rules: '전역 규칙', maxBudgetUsd: 5, settingSources: ['user'] });
    const agent = graph.createCustomAgent('Untouched');

    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, {}));

    expect(graph.getAgentConfigOverrides(agent.id)).toEqual({});
    setGlobalDefaults({ agentCanCompact: false, rules: '바뀐 규칙', maxBudgetUsd: 9, settingSources: [] });
    expect(graph.getAgentConfig(agent.id)?.agentCanCompact).toBe(false);
    expect(graph.getAgentConfig(agent.id)?.rules).toBe('바뀐 규칙');
    expect(graph.getAgentConfig(agent.id)?.maxBudgetUsd).toBe(9);
  });
});

/*
 * §4 저장한 설정 (d) — 개별 저장은 개별로 남는다. 남는 칸 = 위층과 다른 칸 + 이미 못 박은 칸 + 이번에 바꾼 칸.
 * 위층과만 대조하면 ① 고른 값이 그때 전역과 같다는 이유로 안 남고 ② 다시 저장할 때 못 박은 칸도 빠져,
 * 설정 창이나 판올림의 기본이 바뀌면 버블이 따라 바뀐다(화면엔 "저장했는데 업데이트 뒤 바뀌어 있다"로만 보인다).
 */
describe('§4 개별 저장은 개별로 남는다', () => {
  it('전역과 같은 값을 골라도 그 칸은 이 버블에 못 박힌다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ effort: 'high' });
    const agent = graph.createCustomAgent('Chooser');
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { effort: 'max' }));

    // 상태바 모델 카드에서 강도를 전역과 같은 high 로 고른다.
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { effort: 'high' }));

    expect(graph.getAgentConfigOverrides(agent.id)?.effort).toBe('high');
    setGlobalDefaults({ effort: 'xhigh' });
    expect(graph.getAgentConfig(agent.id)?.effort).toBe('high');
  });

  it('못 박은 칸은 전역이 같은 값이 된 뒤 다른 칸을 저장해도 빠지지 않는다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ effort: 'high' });
    const agent = graph.createCustomAgent('Kept');
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { effort: 'xhigh' }));

    // 전역을 그 버블과 같은 값으로 바꾼 뒤 다른 칸을 저장한다(권한 카드의 "항상"도 완성본 한 벌을 다시 저장한다).
    setGlobalDefaults({ effort: 'xhigh' });
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { permissionMode: 'plan' }));

    expect(graph.getAgentConfigOverrides(agent.id)).toEqual({ effort: 'xhigh', permissionMode: 'plan' });
    setGlobalDefaults({ effort: 'max' });
    expect(graph.getAgentConfig(agent.id)?.effort).toBe('xhigh');
  });

  it('아무것도 안 바꾸고 다시 저장하면 저장분이 그대로다 — 새로 박히는 칸도 빠지는 칸도 없다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ model: 'sonnet', effort: 'high' });
    const agent = graph.createCustomAgent('Same');
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { model: 'opus' }));
    const pinned = graph.getAgentConfigOverrides(agent.id);

    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, {}));

    expect(graph.getAgentConfigOverrides(agent.id)).toEqual(pinned);
    setGlobalDefaults({ model: 'haiku', effort: 'max' });
    expect(graph.getAgentConfig(agent.id)?.model).toBe('opus');
    expect(graph.getAgentConfig(agent.id)?.effort).toBe('max');
  });

  it('내장 기본과 같은 값으로 고른 칸도 재시작 뒤 기본이 바뀌어도 그대로다', () => {
    const graph = new ProjectGraph();
    const project = graph.registerProject(process.cwd());
    const agent = graph.createCustomAgent('Survivor', undefined, project.name);
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { model: 'sonnet' }));
    // 전역을 비워 둔 채 내장 기본(opus)과 같은 모델로 되돌린다.
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { model: DEFAULT_AGENT_CONFIG.model }));
    const cp = graph.toProjectCheckpoint(project.name)!;

    // 판올림으로 기본 모델이 바뀐 것처럼 — 다시 켠 앱이 읽는 위층이 다르다.
    setGlobalDefaults({ model: 'fable' });
    const restored = new ProjectGraph();
    restored.restoreFromCheckpoint(cp);

    expect(restored.getAgentConfig(agent.id)?.model).toBe(DEFAULT_AGENT_CONFIG.model);
  });

  // 오지 않은 값(일부만 보내는 루프백 빌더 · 창이 "없음"을 `undefined` 로 접는 칸)은 종전대로 위층을 따른다.
  it('값이 오지 않은 칸은 못 박혀 있었어도 위층을 따른다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ effort: 'high' });
    const agent = graph.createCustomAgent('Unset');
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { effort: 'xhigh' }));

    graph.setAgentConfig(agent.id, { ...fullConfig(graph, agent.id, {}), effort: undefined });

    expect(graph.getAgentConfigOverrides(agent.id)?.effort).toBeUndefined();
    expect(graph.getAgentConfig(agent.id)?.effort).toBe('high');
  });

  it('코덱스 모델·추론 강도도 전역과 같은 값으로 고르면 남고, 빈 값(프로젝트 / 공통 기본값)을 고르면 다시 따른다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ provider: { kind: 'codex-cli', modelId: 'gpt-a', reasoningEffort: 'high' } });
    const agent = graph.createCustomAgent('Codex', undefined, null, { provider: { kind: 'codex-cli', modelId: '' } });
    /** 창이 저장하는 모양 — 완성본의 provider 위에 고친 칸만 얹는다. */
    const codex = (patch: Partial<AgentProvider>): AgentConfig => {
      const base = graph.getAgentConfig(agent.id)!;
      return { ...base, provider: { ...base.provider!, ...patch } };
    };

    // 안 건드린 칸은 물려받는다(모델 빈 값 · 강도 없음).
    graph.setAgentConfig(agent.id, codex({}));
    expect(graph.getAgentConfigOverrides(agent.id)?.provider?.modelId).toBe('');
    expect(graph.getAgentConfigOverrides(agent.id)?.provider?.reasoningEffort).toBeUndefined();

    // 다른 값을 골랐다가 전역과 같은 값으로 되돌려도 그 버블의 값으로 남는다.
    graph.setAgentConfig(agent.id, codex({ modelId: 'gpt-b', reasoningEffort: 'max' }));
    graph.setAgentConfig(agent.id, codex({ modelId: 'gpt-a', reasoningEffort: 'high' }));
    setGlobalDefaults({ provider: { kind: 'codex-cli', modelId: 'gpt-c', reasoningEffort: 'xhigh' } });
    expect(graph.getAgentConfig(agent.id)?.provider).toMatchObject({ modelId: 'gpt-a', reasoningEffort: 'high' });

    // 빈 값 = 「프로젝트 / 공통 기본값」 — 창은 빈 강도를 키째 뺀다.
    const inherit = codex({ modelId: '' });
    delete inherit.provider!.reasoningEffort;
    graph.setAgentConfig(agent.id, inherit);
    expect(graph.getAgentConfig(agent.id)?.provider).toMatchObject({ modelId: 'gpt-c', reasoningEffort: 'xhigh' });
  });

  it('빈 코덱스 도구 정책은 키 순서·빈 객체 표기 차이로 못 박히지 않는다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ provider: { kind: 'codex-cli', modelId: 'gpt-a' } });
    const agent = graph.createCustomAgent('Tools', undefined, null, { provider: { kind: 'codex-cli', modelId: '' } });
    const base = graph.getAgentConfig(agent.id)!;

    // 창은 정책이 없을 때 `{}` 를 싣는다 — 물려받을 정책도 비어 있으면 저장할 것이 없다.
    graph.setAgentConfig(agent.id, { ...base, provider: { ...base.provider!, codexTools: {} } });

    expect(graph.getAgentConfigOverrides(agent.id)?.provider?.codexTools).toBeUndefined();
  });

  it('명시적으로 비운 코덱스 도구 정책은 전역도 비워진 뒤 저장해도 유지된다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ provider: { kind: 'codex-cli', modelId: 'gpt-a', codexTools: { shell: 'deny' } } });
    const agent = graph.createCustomAgent('Unrestricted', undefined, null, { provider: { kind: 'codex-cli', modelId: '' } });
    const base = graph.getAgentConfig(agent.id)!;
    graph.setAgentConfig(agent.id, { ...base, provider: { ...base.provider!, codexTools: {} } });
    expect(graph.getAgentConfigOverrides(agent.id)?.provider?.codexTools).toEqual({});

    // 위층과 같아진 때 다른 칸을 저장해도 제한 없음이라는 개별 선택이 사라지면 안 된다.
    setGlobalDefaults({ provider: { kind: 'codex-cli', modelId: 'gpt-a', codexTools: {} } });
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, { permissionMode: 'plan' }));
    expect(graph.getAgentConfigOverrides(agent.id)?.provider?.codexTools).toEqual({});

    setGlobalDefaults({ provider: { kind: 'codex-cli', modelId: 'gpt-a', codexTools: { shell: 'deny' } } });
    expect(graph.getAgentConfig(agent.id)?.provider?.codexTools).toEqual({});
  });

  it.each(['omitted', 'undefined'] as const)('코덱스 도구 정책을 보내지 않으면 다시 상속한다 (%s)', (reset) => {
    const graph = new ProjectGraph();
    setGlobalDefaults({ provider: { kind: 'codex-cli', modelId: 'gpt-a', codexTools: { shell: 'deny' } } });
    const agent = graph.createCustomAgent('Reset tools', undefined, null, { provider: { kind: 'codex-cli', modelId: '' } });
    const base = graph.getAgentConfig(agent.id)!;
    graph.setAgentConfig(agent.id, { ...base, provider: { ...base.provider!, codexTools: {} } });

    const config = fullConfig(graph, agent.id, {});
    config.provider = { ...config.provider! };
    if (reset === 'omitted') delete config.provider.codexTools;
    else config.provider.codexTools = undefined;
    graph.setAgentConfig(agent.id, config);

    expect(graph.getAgentConfigOverrides(agent.id)?.provider).not.toHaveProperty('codexTools');
    expect(graph.getAgentConfig(agent.id)?.provider?.codexTools).toEqual({ shell: 'deny' });
  });
});

/*
 * §4 (설정 3층) — `PUT /api/agent-config/:agentId` 는 body 로 `AgentConfig` 한 벌을 새로 짓고 `setAgentConfig` 는 병합 없이 갈아치운다.
 * 그 조립에서 빠진 축은 저장할 때마다 조용히 사라진다("켰는데 안 먹는다" — `modelVersion`·`includeHookEvents`·`agentDefinitions`·`pluginDirs` 가 그랬다).
 * 이 테스트가 빠지면 안 되는 축 목록이다.
 */
describe('§4 설정 3층 — PUT 이 비교 대상 축을 하나도 빠뜨리지 않는다', () => {
  /** PUT 핸들러가 짓는 `AgentConfig` 조립 블록만 잘라 온다. */
  function putConfigBlock(): string {
    const source = readServerSource();
    const start = source.indexOf("app.put('/api/agent-config/:agentId'");
    expect(start).toBeGreaterThan(-1);
    const bodyStart = source.indexOf('const config: AgentConfig = {', start);
    expect(bodyStart).toBeGreaterThan(-1);
    const bodyEnd = source.indexOf('\n      };', bodyStart);
    expect(bodyEnd).toBeGreaterThan(bodyStart);
    return source.slice(bodyStart, bodyEnd);
  }

  it('AGENT_CONFIG_COMPARED_FIELDS 가 전부 PUT 조립에 있다', async () => {
    const { AGENT_CONFIG_COMPARED_FIELDS } = await import('@vibisual/shared');
    const block = putConfigBlock();

    const missing = AGENT_CONFIG_COMPARED_FIELDS.filter((f) => !new RegExp(`^\\s*${f}:`, 'm').test(block));
    expect(missing).toEqual([]);
  });

  /*
   * 목록만으로는 모자라고 값 정규화도 지켜야 한다 — `body.X === true ? true : undefined` 는 명시 `false` 를 뭉개 위층이 도로 얹힌다.
   * 규약: 키가 오면 그 값(빈 값 포함)을 받고, 키가 없을 때만 undefined.
   */
  it('스위치 축은 body 의 명시 false 를 그대로 받는다', () => {
    const block = putConfigBlock();
    const BOOLEAN_FIELDS = [
      'agentCanCompact', 'excludeDynamicSystemPromptSections', 'safeMode', 'fastMode',
      'thinking', 'forwardSubagentText', 'replayUserMessages', 'promptSuggestions', 'includeHookEvents',
    ];

    const folded = BOOLEAN_FIELDS.filter(
      (f) => !new RegExp(`${f}: typeof body\\.${f} === 'boolean'`).test(block),
    );
    expect(folded).toEqual([]);
  });

  it('문자열·목록 축은 body 의 빈 값을 그대로 받는다', () => {
    const block = putConfigBlock();

    // `&& body.X.trim()` 을 덧붙이면 빈 문자열이 undefined 로 접혀 위층을 못 지운다.
    expect(block).toMatch(/fallbackModel: typeof body\.fallbackModel === 'string' \? body\.fallbackModel\.trim\(\) : undefined/);
    // §4 CLI 사양 추종 (5) — 없앤 칸은 옛 창이 보내도 받지 않는다.
    expect(block).not.toMatch(/autoCompact(Pct)?\b/);
    // 빈 목록을 undefined 로 접으면 위층이 고른 목록을 비울 수 없다.
    expect(block).not.toMatch(/picked\.length > 0 \? picked : undefined/);
    expect(block).toMatch(/^\s*rules: nextRules,/m);
  });

  // §4 상태바 자동 압축 칸 (B)② — 이 칸을 모르는 창이 저장해도 값이 남고, null 이면 공통으로 돌아간다.
  it('이 에이전트만의 자동 압축은 키가 없으면 이전 값, null 이면 공통을 따른다', () => {
    expect(putConfigBlock()).toMatch(/autoCompactOwn: 'autoCompactOwn' in body \? readAgentAutoCompact\(body\.autoCompactOwn\) : prev\?\.autoCompactOwn/);
    const graph = new ProjectGraph();
    setGlobalDefaults({});
    const project = graph.registerProject(process.cwd());
    const agent = graph.createCustomAgent('OwnCompact', undefined, project.name);
    const save = (own: AgentConfig['autoCompactOwn']): void => {
      graph.setAgentConfig(agent.id, { ...(graph.getAgentConfig(agent.id) ?? DEFAULT_AGENT_CONFIG), autoCompactOwn: own });
    };
    for (const own of ['off', 'auto', 700_000] as const) {
      save(own);
      const reopened = new ProjectGraph();
      reopened.restoreFromCheckpoint(graph.toProjectCheckpoint(project.name)!);
      expect(reopened.getAgentConfig(agent.id)?.autoCompactOwn).toBe(own);
    }
    save(undefined);
    const cleared = new ProjectGraph();
    cleared.restoreFromCheckpoint(JSON.parse(JSON.stringify(graph.toProjectCheckpoint(project.name)!)));
    expect(cleared.getAgentConfig(agent.id)?.autoCompactOwn).toBeUndefined();
  });

  // §5.26 (P) — 교대 스위치는 설정 창이 아직 그리지 않는 칸이다. 키 없이 저장하면 이전 값을 지켜야 한다(다른 칸 저장이 지우면 안 된다).
  it('세션 교대 칸은 키가 없으면 이전 값, null 이면 전역을 따른다', () => {
    const block = putConfigBlock();
    expect(block).toMatch(/sessionRollover: typeof body\.sessionRollover === 'boolean'\s*\? body\.sessionRollover\s*: \('sessionRollover' in body \? undefined : prev\?\.sessionRollover\)/);
  });
});

describe('§5.26 (P) 세션 교대 칸 — 명시 끔이 저장에 남는다', () => {
  it('전역을 켠 채 이 버블만 끈 값(false)이 개별 저장으로 남는다', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({});
    const agent = graph.createCustomAgent('NoRoll');
    graph.setAgentConfig(agent.id, { ...fullConfig(graph, agent.id, {}), sessionRollover: false });
    expect(graph.getAgentConfigOverrides(agent.id)?.sessionRollover).toBe(false);
    expect(graph.getAgentConfig(agent.id)?.sessionRollover).toBe(false);
  });

  it('안 건드린 버블에는 키가 생기지 않는다(종전 저장분과 같다)', () => {
    const graph = new ProjectGraph();
    setGlobalDefaults({});
    const agent = graph.createCustomAgent('Plain');
    graph.setAgentConfig(agent.id, fullConfig(graph, agent.id, {}));
    expect(graph.getAgentConfigOverrides(agent.id) ?? {}).not.toHaveProperty('sessionRollover');
  });
});
