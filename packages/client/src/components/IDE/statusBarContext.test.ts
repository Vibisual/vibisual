import { describe, it, expect } from 'vitest';
import {
  resolveStatusBarContext, resolveStatusBarModel, resolveStatusBarUsage,
  resolveStatusBarThinkingOff, resolveStatusBarEffort, canOpenModelQuickSwitch,
} from './statusBarContext.js';

/**
 * §5.5 — 상태바 한 줄의 주어가 하나이고 칸이 사라지지 않는가: 버블 값으로 그리면 숫자가 세션 사이를 뛰고, 칸별 `?? agent.X` 폴백이면 세션을 넘겨도 안 변하고,
 * 값 없을 때 칸을 지우면 옆 칸이 밀린다(모르면 `0`).
 */
describe('resolveStatusBarContext', () => {
  it('세션이 자기 컨텍스트를 갖고 있으면 세션 값을 쓴다 (버블 값은 무시)', () => {
    expect(resolveStatusBarContext(
      { contextUsed: 284_000, contextMax: 1_000_000 },
      { contextUsed: 76_000, contextMax: 1_000_000 },
    )).toEqual({ used: 76_000, max: 1_000_000 });
  });

  it('세션이 여럿 돌아 버블 값이 흔들려도 보고 있는 세션 값은 그대로다', () => {
    const session = { contextUsed: 50_000, contextMax: 1_000_000 };
    // 서버가 매 스냅샷 다른 sub 로 채워 넣는 버블 값(76K → 284K → 111K …).
    for (const jitter of [76_000, 284_000, 111_000, 220_000]) {
      expect(resolveStatusBarContext({ contextUsed: jitter, contextMax: 1_000_000 }, session))
        .toEqual({ used: 50_000, max: 1_000_000 });
    }
  });

  it('세션을 골랐는데 그 세션이 컨텍스트를 모르면 버블 값으로 채우지 않는다', () => {
    // ← 여기서 버블 값(153K)으로 물러나면 세션을 넘겨도 숫자가 안 변한다.
    expect(resolveStatusBarContext(
      { contextUsed: 153_000, contextMax: 1_000_000 },
      { contextUsed: undefined, contextMax: undefined },
    )).toEqual({ used: 0, max: 0 });
  });

  it('실측이 없으면 그 모델의 창 크기로 칸을 채운다 — 창 크기는 세션이 아니라 모델의 성질이다', () => {
    expect(resolveStatusBarContext({ contextUsed: 153_000, contextMax: 1_000_000 }, {}, 1_000_000))
      .toEqual({ used: 0, max: 1_000_000 });
    // 모델조차 몰라 폴백이 0 이면 지어내지 않는다.
    expect(resolveStatusBarContext({}, {}, 0)).toEqual({ used: 0, max: 0 });
  });

  it('never null — 값이 없다고 칸을 지우지 않는다 (줄이 흔들린다)', () => {
    expect(resolveStatusBarContext({}, {})).toEqual({ used: 0, max: 0 });
    expect(resolveStatusBarContext({}, null)).toEqual({ used: 0, max: 0 });
    expect(resolveStatusBarContext({}, undefined)).toEqual({ used: 0, max: 0 });
  });

  it('선택된 세션이 없으면(훅 버블 메인 탭 등) 버블 값을 쓴다', () => {
    expect(resolveStatusBarContext({ contextUsed: 42_000, contextMax: 200_000 }, null))
      .toEqual({ used: 42_000, max: 200_000 });
    expect(resolveStatusBarContext({ contextUsed: 42_000, contextMax: 200_000 }, undefined))
      .toEqual({ used: 42_000, max: 200_000 });
  });

  it('used/max 를 섞지 않는다 — 세션을 골랐으면 max 도 세션 것이다', () => {
    // 모델이 다르면 창 크기도 다르다(1M vs 200K). 섞으면 비율이 거짓이 된다.
    expect(resolveStatusBarContext(
      { contextUsed: 900_000, contextMax: 1_000_000 },
      { contextUsed: 150_000, contextMax: 200_000 },
    )).toEqual({ used: 150_000, max: 200_000 });
  });

  it('세션이 아직 한 턴도 안 돌아 used 가 없으면 0 으로 그린다 (칸은 남는다)', () => {
    expect(resolveStatusBarContext(
      { contextUsed: 284_000, contextMax: 1_000_000 },
      { contextMax: 1_000_000 },
    )).toEqual({ used: 0, max: 1_000_000 });
  });

  it('창 크기를 못 잰 값(0)은 "있다"로 치지 않는다', () => {
    // 세션 쪽 0 → 세션을 골랐으므로 버블로 굴러떨어지지 않고, 폴백(모델 창)으로 간다.
    expect(resolveStatusBarContext(
      { contextUsed: 10_000, contextMax: 200_000 },
      { contextUsed: 5_000, contextMax: 0 },
      200_000,
    )).toEqual({ used: 0, max: 200_000 });
  });
});

describe('resolveStatusBarModel', () => {
  it('세션의 실측 모델이 1순위', () => {
    expect(resolveStatusBarModel(
      { modelName: 'claude-opus-5' },
      { modelName: 'claude-sonnet-5' },
      'claude-haiku-4-5',
    )).toBe('claude-sonnet-5');
  });

  it('한 턴도 안 돈 세션은 이 에이전트에 설정된 모델 — 다른 세션의 실측 모델 ❌', () => {
    expect(resolveStatusBarModel({ modelName: 'claude-opus-5' }, {}, 'claude-haiku-4-5'))
      .toBe('claude-haiku-4-5');
    // 설정도 모르면 undefined — 호출부가 "모름"을 적는다(버블 모델을 빌려오지 않는다).
    expect(resolveStatusBarModel({ modelName: 'claude-opus-5' }, {})).toBeUndefined();
  });

  it('세션을 안 골랐으면 버블 모델', () => {
    expect(resolveStatusBarModel({ modelName: 'claude-opus-5' }, null)).toBe('claude-opus-5');
  });

  it('`<synthetic>`(한도로 끊긴 턴)은 실측이 아니다 — 설정 모델로 떨어진다', () => {
    expect(resolveStatusBarModel({ modelName: 'claude-opus-5' }, { modelName: '<synthetic>' }, 'claude-opus-5-5'))
      .toBe('claude-opus-5-5');
    expect(resolveStatusBarModel({ modelName: '<synthetic>' }, null, 'claude-sonnet-5-5')).toBe('claude-sonnet-5-5');
    // 세션을 골랐을 때 다른 세션(버블) 실측은 여전히 빌리지 않는다.
    expect(resolveStatusBarModel({ modelName: 'claude-opus-5' }, { modelName: '<synthetic>' })).toBeUndefined();
  });
});

describe('resolveStatusBarUsage', () => {
  /** 실제 보고 화면의 값 — 24개 세션을 가진 커스텀 버블. */
  const bubble = {
    modelName: 'claude-opus-5',
    contextUsed: 157_000,
    contextMax: 1_000_000,
    totalInputTokens: 1_267_200_000,
    totalOutputTokens: 7_400_000,
  };

  it('세션을 고르면 토큰도 그 세션 것이다', () => {
    const session = {
      modelName: 'claude-sonnet-5',
      contextUsed: 50_000,
      contextMax: 200_000,
      totalInputTokens: 9_733_989,
      totalOutputTokens: 63_663,
    };
    expect(resolveStatusBarUsage(bubble, session)).toEqual({
      scope: 'session',
      model: 'claude-sonnet-5',
      context: { used: 50_000, max: 200_000 },
      inputTokens: 9_733_989,
      outputTokens: 63_663,
    });
  });

  it('갓 연 세션 넷을 오가도 24개 세션 합계(1267.2M)가 뜨지 않는다 — 0 이 정답이다', () => {
    // 재현: 방금 만든 탭은 아직 JSONL 이 없어 토큰이 비어 있다.
    for (const fresh of [{}, { modelName: undefined }, { totalInputTokens: undefined }]) {
      const usage = resolveStatusBarUsage(bubble, fresh);
      expect(usage.inputTokens).toBe(0);
      expect(usage.outputTokens).toBe(0);
      expect(usage.scope).toBe('session');
    }
  });

  it('아무것도 모르는 세션도 칸은 전부 남는다 — 컨텍스트는 0/0, 토큰은 0', () => {
    const usage = resolveStatusBarUsage({}, {});
    expect(usage.context).toEqual({ used: 0, max: 0 });
    expect(usage.inputTokens).toBe(0);
    expect(usage.outputTokens).toBe(0);
    expect(usage.model).toBeUndefined();
  });

  it('창 크기 폴백을 주면 첫 턴 전에도 0/1.0M 이 뜬다', () => {
    const usage = resolveStatusBarUsage(bubble, {}, {
      configuredModel: 'claude-opus-5',
      fallbackContextMax: 1_000_000,
    });
    expect(usage.model).toBe('claude-opus-5');
    expect(usage.context).toEqual({ used: 0, max: 1_000_000 });
  });

  it('세션을 안 골랐으면(훅 버블) 종전대로 버블 값을 그린다', () => {
    expect(resolveStatusBarUsage(bubble, null)).toEqual({
      scope: 'agent',
      model: 'claude-opus-5',
      context: { used: 157_000, max: 1_000_000 },
      inputTokens: 1_267_200_000,
      outputTokens: 7_400_000,
    });
  });
});

/** §4 (Thinking on/off) — 「확장 사고 꺼짐」 칸: `undefined` 는 켬이고, 설정을 안 받는 세션(훅·프로바이더·클로드가 아닌 CMD)에는 안 뜬다. */
describe('resolveStatusBarThinkingOff', () => {
  const on = { isCustom: true } as const;

  it('한 번도 안 만진 에이전트(undefined)는 켬이라 안 뜬다', () => {
    expect(resolveStatusBarThinkingOff({ ...on })).toBe(false);
  });

  it('명시 true 도 켬이라 안 뜬다', () => {
    expect(resolveStatusBarThinkingOff({ ...on, agentThinking: true })).toBe(false);
  });

  it('명시 false 일 때만 뜬다', () => {
    expect(resolveStatusBarThinkingOff({ ...on, agentThinking: false })).toBe(true);
  });

  it('그 에이전트가 값을 안 가졌으면 설정 창 전역을 따라간다', () => {
    expect(resolveStatusBarThinkingOff({ ...on, userDefaultThinking: false })).toBe(true);
  });

  it('에이전트가 못 박은 값이 전역을 이긴다 — 전역이 꺼져 있어도 이 버블은 켬이다', () => {
    expect(resolveStatusBarThinkingOff({
      ...on, agentThinking: true, userDefaultThinking: false,
    })).toBe(false);
  });

  it('훅 버블에는 안 뜬다 — 우리가 띄운 세션이 아니라 이 설정이 닿지 않는다', () => {
    expect(resolveStatusBarThinkingOff({ isCustom: false, agentThinking: false })).toBe(false);
  });

  it('프로바이더 버블(코덱스·로컬)에는 안 뜬다 — 클로드 settings 키를 그 턴이 읽지 않는다', () => {
    expect(resolveStatusBarThinkingOff({
      ...on, providerKind: 'codex-cli', agentThinking: false,
    })).toBe(false);
    expect(resolveStatusBarThinkingOff({
      ...on, providerKind: 'local-llama', agentThinking: false,
    })).toBe(false);
  });

  it('클로드가 아닌 CMD 갈래에는 안 뜬다 — 우리가 조립한 설정 파일이 안 붙는다', () => {
    expect(resolveStatusBarThinkingOff({ ...on, cliKind: 'gemini', agentThinking: false })).toBe(false);
    expect(resolveStatusBarThinkingOff({ ...on, cliKind: 'shell', agentThinking: false })).toBe(false);
  });

  it('CMD 갈래가 claude 이거나 아예 없으면(헤드리스) 뜬다', () => {
    expect(resolveStatusBarThinkingOff({ ...on, cliKind: 'claude', agentThinking: false })).toBe(true);
    expect(resolveStatusBarThinkingOff({ ...on, cliKind: undefined, agentThinking: false })).toBe(true);
  });

  // 공식 모델 개요표의 Thinking 행이 "Adaptive (always on)" 인 모델 — API 가 사고 끄기를 400 으로 거부하므로 꺼 둔
  //   설정이 실려도 그 턴은 생각한다. 칸이 뜨면 생각하는 세션을 "안 생각한다"고 말하게 된다(2026-10-15).
  it('사고를 끌 수 없는 모델(실측 풀ID·날짜형·1M 변형)이면 꺼 둬도 안 뜬다', () => {
    for (const model of ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-opus-5-5', 'claude-opus-5-5[1m]', 'claude-fable-5-1', 'claude-fable-5']) {
      expect(resolveStatusBarThinkingOff({ ...on, agentThinking: false, model }), model).toBe(false);
    }
  });

  it('alias 는 지금 가리키는 최신으로 본다 — 레지스트리가 없으면 시드 최신(opus = Opus 5.6)', () => {
    expect(resolveStatusBarThinkingOff({ ...on, agentThinking: false, model: 'opus' })).toBe(false);
    expect(resolveStatusBarThinkingOff({ ...on, agentThinking: false, model: 'fable' })).toBe(false);
    expect(resolveStatusBarThinkingOff({ ...on, agentThinking: false, model: 'sonnet' })).toBe(false);
    // 레지스트리가 opus 의 최신을 옛 판으로 말하면 그 판으로 본다(끌 수 있는 판).
    const registry = {
      entries: [{ id: 'claude-opus-5', family: 'opus', source: 'seed' as const, isLatestOfFamily: true }],
      updatedAt: 0,
      sourceMix: 'seed-only' as const,
    };
    expect(resolveStatusBarThinkingOff({ ...on, agentThinking: false, model: 'opus', registry })).toBe(true);
  });

  it('끌 수 있는 모델(Opus 5·Sonnet 5.5·Haiku)이면 종전대로 뜬다 — 모르는 것을 잠그지 않는다', () => {
    for (const model of ['claude-opus-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'haiku', 'claude-zzz-9']) {
      expect(resolveStatusBarThinkingOff({ ...on, agentThinking: false, model }), model).toBe(true);
    }
  });
});

/** §4 (상태바 모델 칸 ①) — 추론 강도: `'default'`·빈 값은 "안 정함"(서버가 `--effort` 를 안 붙이는 조건), 코덱스는 `reasoningEffort`, 안 읽는 갈래엔 자리 없음. */
describe('resolveStatusBarEffort', () => {
  const custom = { isCustom: true } as const;

  it('클로드 경로 — 에이전트에 실린 강도를 그대로 적는다', () => {
    expect(resolveStatusBarEffort({ ...custom, agentEffort: 'xhigh' })).toEqual({ kind: 'level', value: 'xhigh' });
    // 설치된 CLI 가 새로 내놓은 등급도 표를 거치지 않고 그대로 적는다.
    expect(resolveStatusBarEffort({ ...custom, agentEffort: 'ultracode' })).toEqual({ kind: 'level', value: 'ultracode' });
  });

  it("'default'·빈 값·미설정은 실제 강도를 알 수 없으며 값을 지어내지 않는다", () => {
    expect(resolveStatusBarEffort({ ...custom, agentEffort: 'default' })).toEqual({ kind: 'unknown' });
    expect(resolveStatusBarEffort({ ...custom, agentEffort: '' })).toEqual({ kind: 'unknown' });
    expect(resolveStatusBarEffort({ ...custom, agentEffort: '  ' })).toEqual({ kind: 'unknown' });
    expect(resolveStatusBarEffort({ ...custom })).toEqual({ kind: 'unknown' });
  });

  it('그 에이전트를 아예 모를 때만 설정 창 전역을 따른다', () => {
    expect(resolveStatusBarEffort({ ...custom, userDefaultEffort: 'high' })).toEqual({ kind: 'level', value: 'high' });
    // 서버가 겹쳐 준 값이 있으면(전역을 되돌린 'default' 포함) 그것이 이긴다.
    expect(resolveStatusBarEffort({ ...custom, agentEffort: 'default', userDefaultEffort: 'high' })).toEqual({ kind: 'unknown' });
    expect(resolveStatusBarEffort({ ...custom, agentEffort: 'low', userDefaultEffort: 'high' })).toEqual({ kind: 'level', value: 'low' });
  });

  it('코덱스는 reasoningEffort 를 본다 — 클로드 칸의 강도를 빌려오지 않는다', () => {
    expect(resolveStatusBarEffort({
      ...custom, providerKind: 'codex-cli', codexEffort: 'medium', agentEffort: 'xhigh',
    })).toEqual({ kind: 'level', value: 'medium' });
    expect(resolveStatusBarEffort({
      ...custom, providerKind: 'codex-cli', agentEffort: 'xhigh',
    })).toEqual({ kind: 'unknown' });
  });

  it('코덱스 미설정은 선택한 세션의 실제 강도로 해소하고 명시한 선택이 우선한다', () => {
    const codex = { ...custom, providerKind: 'codex-cli', sessionEffort: 'xhigh' };
    for (const codexEffort of [undefined, '', '  ', 'default']) {
      expect(resolveStatusBarEffort({ ...codex, codexEffort })).toEqual({ kind: 'level', value: 'xhigh' });
    }
    expect(resolveStatusBarEffort({ ...codex, codexEffort: 'low' })).toEqual({ kind: 'level', value: 'low' });
    expect(resolveStatusBarEffort({ ...codex, sessionEffort: 'high' })).toEqual({ kind: 'level', value: 'high' });
    expect(resolveStatusBarEffort({ ...codex, sessionEffort: undefined })).toEqual({ kind: 'unknown' });
  });

  it('새 코덱스 세션은 프로젝트·전역 강도를 상속하고 개별 설정이 있으면 그 값을 쓴다', () => {
    const codex = { ...custom, providerKind: 'codex-cli', inheritedCodexEffort: 'high' };
    expect(resolveStatusBarEffort(codex)).toEqual({ kind: 'level', value: 'high' });
    expect(resolveStatusBarEffort({ ...codex, codexEffort: 'low' })).toEqual({ kind: 'level', value: 'low' });
    expect(resolveStatusBarEffort({ ...codex, sessionEffort: 'medium' })).toEqual({ kind: 'level', value: 'high' });
    for (const codexEffort of ['', '  ', 'default']) {
      expect(resolveStatusBarEffort({ ...codex, codexEffort })).toEqual({ kind: 'level', value: 'high' });
    }
  });

  const codexModel = {
    slug: 'model-a', displayName: 'Model A', reasoningLevels: ['low', 'medium', 'high'], defaultReasoningLevel: 'medium',
  };
  const codexConfig = {
    cwd: '/project', checkedAt: 1,
    layers: [{ source: 'user' as const, path: '/home/config.toml', values: { reasoningEffort: 'high' } }],
  };

  it('설정 파일의 강도를 모델 기본·이전 턴보다 먼저 읽고 Vibisual 설정이 이를 덮는다', () => {
    const codex = { ...custom, providerKind: 'codex-cli', codexModel, codexConfig, sessionEffort: 'low' };
    expect(resolveStatusBarEffort(codex)).toEqual({ kind: 'level', value: 'high' });
    expect(resolveStatusBarEffort({ ...codex, inheritedCodexEffort: 'medium' })).toEqual({ kind: 'level', value: 'medium' });
    expect(resolveStatusBarEffort({ ...codex, codexEffort: 'ultra', inheritedCodexEffort: 'medium' })).toEqual({ kind: 'level', value: 'ultra' });
  });

  it('파일을 확인했고 강도가 없을 때 첫 턴 전에도 그 모델의 기본 강도를 표시한다', () => {
    const codex = { ...custom, providerKind: 'codex-cli', codexModel, codexConfig: { ...codexConfig, layers: [] } };
    expect(resolveStatusBarEffort(codex)).toEqual({ kind: 'level', value: 'medium' });
    expect(resolveStatusBarEffort({ ...codex, sessionEffort: 'high' })).toEqual({ kind: 'level', value: 'high' });
    expect(resolveStatusBarEffort({ ...codex, codexModel: undefined })).toEqual({ kind: 'unknown' });
  });

  it('설정 파일을 못 읽으면 카탈로그 값으로 추측하지 않고 확인된 설정·세션 값만 쓴다', () => {
    for (const unavailable of [null, undefined, 'failed' as const]) {
      const codex = { ...custom, providerKind: 'codex-cli', codexModel, codexConfig: unavailable };
      expect(resolveStatusBarEffort(codex)).toEqual({ kind: 'unknown' });
      expect(resolveStatusBarEffort({ ...codex, inheritedCodexEffort: 'high' })).toEqual({ kind: 'level', value: 'high' });
      expect(resolveStatusBarEffort({ ...codex, sessionEffort: 'low' })).toEqual({ kind: 'level', value: 'low' });
    }
  });

  it('모델 변경 후에는 이전 세션 대신 새 모델의 설정·기본값을 쓴다', () => {
    const codex = {
      ...custom, providerKind: 'codex-cli', providerModelId: codexModel.slug, codexModel,
      sessionModel: 'old-model', sessionEffort: 'low', codexConfig,
    };
    expect(resolveStatusBarEffort(codex)).toEqual({ kind: 'level', value: 'high' });
    expect(resolveStatusBarEffort({ ...codex, codexConfig: { ...codexConfig, layers: [] } })).toEqual({ kind: 'level', value: 'medium' });
  });

  it('모델을 바꾸면 이전 모델의 세션 강도를 새 모델의 선택값처럼 표시하지 않는다', () => {
    const codex = { ...custom, providerKind: 'codex-cli', providerModelId: 'new-model', sessionModel: 'old-model', sessionEffort: 'xhigh' };
    expect(resolveStatusBarEffort(codex)).toEqual({ kind: 'unknown' });
    expect(resolveStatusBarEffort({ ...codex, sessionModel: 'new-model' })).toEqual({ kind: 'level', value: 'xhigh' });
    expect(resolveStatusBarEffort({ ...codex, codexEffort: 'high' })).toEqual({ kind: 'level', value: 'high' });
  });

  it('훅 버블·로컬 버블·클로드가 아닌 CMD 갈래에는 강도 자리가 없다', () => {
    expect(resolveStatusBarEffort({ isCustom: false, agentEffort: 'xhigh' })).toBeNull();
    expect(resolveStatusBarEffort({ ...custom, providerKind: 'local-llama', agentEffort: 'xhigh' })).toBeNull();
    expect(resolveStatusBarEffort({ ...custom, cliKind: 'gemini', agentEffort: 'xhigh' })).toBeNull();
    expect(resolveStatusBarEffort({ ...custom, cliKind: 'shell', agentEffort: 'xhigh' })).toBeNull();
  });

  it('CMD 갈래가 claude 면 헤드리스와 같이 적는다', () => {
    expect(resolveStatusBarEffort({ ...custom, cliKind: 'claude', agentEffort: 'max' })).toEqual({ kind: 'level', value: 'max' });
  });
});

/**
 * §4 (상태바 모델 칸 ②) — 모델 칸이 버튼인가. 설정이 닿지 않는 갈래에서 누르면 바꿔도 아무 일도
 * 일어나지 않는 창이 뜬다 — 그것은 저장되는데 효과가 없는 손잡이다(§5.19 (G)).
 */
describe('canOpenModelQuickSwitch', () => {
  it('우리가 띄운 헤드리스 버블은 누를 수 있다(프로바이더 버블 포함 — cliKind 가 없다)', () => {
    expect(canOpenModelQuickSwitch({ isCustom: true })).toBe(true);
    expect(canOpenModelQuickSwitch({ isCustom: true, cliKind: 'claude' })).toBe(true);
  });

  it('훅 버블은 누를 수 없다', () => {
    expect(canOpenModelQuickSwitch({ isCustom: false })).toBe(false);
  });

  it('클로드가 아닌 CMD 갈래는 누를 수 없다', () => {
    expect(canOpenModelQuickSwitch({ isCustom: true, cliKind: 'codex' })).toBe(false);
    expect(canOpenModelQuickSwitch({ isCustom: true, cliKind: 'shell' })).toBe(false);
  });
});
