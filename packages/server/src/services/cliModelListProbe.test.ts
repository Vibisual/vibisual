import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MODEL_REGISTRY_CLI_MANUAL_FLOOR_MS,
  MODEL_REGISTRY_CLI_TTL_MS,
  MODEL_REGISTRY_RETRY_MS,
  isPricingEstimated,
  resolveAliasToLatest,
} from '@vibisual/shared';

/** 엔진 대신 띄울 Node 스크립트. 실제 `claude` 가 없는 러너에서도 spawn·stdin 왕복을 그대로 시험한다. */
const fake = vi.hoisted(() => ({ script: '' }));

vi.mock('./claudeBin.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./claudeBin.js')>(),
  getClaudeBin: () => ({ binPath: 'fake-claude' }),
}));
vi.mock('./claudeCliRun.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./claudeCliRun.js')>(),
  buildCliInvocation: () => ({ file: process.execPath, args: ['-e', fake.script], shell: false }),
}));

import { CLI_MODEL_LIST_REQUEST, parseCliModelList } from './cliModelListProbe.js';
import { cliModelEntries, isCliModelListDue, modelRegistryService, type CliModelListClock } from './modelRegistryService.js';

/** §4 (상태바 모델 칸 ⑦) — 한 번도 안 쓴 모델도 엔진이 알면 목록에 뜬다. */

const requestId = (JSON.parse(CLI_MODEL_LIST_REQUEST) as { request_id: string }).request_id;

function answer(models: unknown, over: Record<string, unknown> = {}): string {
  return `${JSON.stringify({
    type: 'control_response',
    response: { subtype: 'success', request_id: requestId, response: { commands: [], models }, ...over },
  })}\n`;
}

/** 엔진 2.1.354 응답의 모양 — 별칭 항목은 `resolvedModel` 이 지금 가리키는 풀ID 다. */
const MODELS = [
  { value: 'default', resolvedModel: 'claude-opus-9-1', displayName: 'Default (recommended)' },
  { value: 'opus', resolvedModel: 'claude-opus-9-1', displayName: 'Opus 9.1' },
  { value: 'claude-haiku-4-5-20251001', resolvedModel: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5' },
];

describe('(가) parseCliModelList — initialize 응답에서 모델 ID 를 읽는다', () => {
  it('resolvedModel 을 등장 순으로, 중복 없이 낸다', () => {
    expect(parseCliModelList(answer(MODELS))).toEqual(['claude-opus-9-1', 'claude-haiku-4-5-20251001']);
  });

  it('resolvedModel 이 없는 옛 판은 value 를 낸다', () => {
    expect(parseCliModelList(answer([{ value: 'opus' }, { value: 'claude-sonnet-5' }]))).toEqual(['opus', 'claude-sonnet-5']);
  });

  it('앞뒤에 다른 줄이 섞여도 찾고, 덜 온 줄은 기다린다', () => {
    const line = answer(MODELS);
    expect(parseCliModelList(`not json\n{"type":"system","subtype":"init"}\n${line}`)).toHaveLength(2);
    expect(parseCliModelList(line.slice(0, line.length - 20))).toBeNull();
  });

  it('남의 응답·실패·목록 없는 응답은 답이 아니다', () => {
    expect(parseCliModelList('')).toBeNull();
    expect(parseCliModelList(answer(MODELS, { request_id: 'other' }))).toBeNull();
    expect(parseCliModelList(answer(MODELS, { subtype: 'error' }))).toBeNull();
    expect(parseCliModelList(answer(undefined))).toBeNull();
  });

  it('별칭·게이트웨이 ID·비모델은 항목이 되지 않고 날짜형은 접힌다', () => {
    const ids = cliModelEntries(['default', 'opus', 'us.anthropic.claude-opus-5-6-v1:0', 'claude-haiku-4-5-20251001', 'claude-opus-5-6[1m]', 'claude-opus-5-6', 7]);
    expect(ids).toEqual([
      { id: 'claude-haiku-4-5', family: 'haiku', source: 'cli' },
      { id: 'claude-opus-5-6', family: 'opus', source: 'cli' },
    ]);
  });
});

describe('(나) isCliModelListDue — 언제 묻는가', () => {
  const now = 1_000_000_000_000;
  const clock = (over: Partial<CliModelListClock>): CliModelListClock => ({
    now, identity: 'bin|1', askedIdentity: 'bin|1', answeredAt: now - 1_000, lastAttemptAt: now - 1_000, ...over,
  });

  it('실행본이 바뀌면 방금 물었어도 바로 묻는다', () => {
    expect(isCliModelListDue(clock({ identity: 'bin|2' }), 'periodic')).toBe(true);
    expect(isCliModelListDue(clock({ askedIdentity: null, answeredAt: 0, lastAttemptAt: 0 }), 'periodic')).toBe(true);
  });

  it('엔진이 없으면 묻지 않는다', () => {
    expect(isCliModelListDue(clock({ identity: '', askedIdentity: null }), 'manual')).toBe(false);
  });

  it('주기: 답이 신선하면 쉬고, 낡으면 묻고, 실패 뒤엔 재시도 간격을 지킨다', () => {
    const stale = now - MODEL_REGISTRY_CLI_TTL_MS;
    expect(isCliModelListDue(clock({}), 'periodic')).toBe(false);
    expect(isCliModelListDue(clock({ answeredAt: stale, lastAttemptAt: stale }), 'periodic')).toBe(true);
    expect(isCliModelListDue(clock({ answeredAt: stale }), 'periodic')).toBe(false);
    expect(isCliModelListDue(clock({ answeredAt: 0, lastAttemptAt: now - MODEL_REGISTRY_RETRY_MS }), 'periodic')).toBe(true);
  });

  it('창 열기: 하한만 지나면 신선해도 묻는다', () => {
    expect(isCliModelListDue(clock({}), 'manual')).toBe(false);
    expect(isCliModelListDue(clock({ lastAttemptAt: now - MODEL_REGISTRY_CLI_MANUAL_FLOOR_MS }), 'manual')).toBe(true);
  });
});

describe('(다) 서비스가 엔진의 답을 목록에 싣는다', () => {
  type Internals = {
    cacheLoaded: boolean;
    askCliModels(identity: string): Promise<boolean>;
    applyCliModels(ids: readonly string[] | null): boolean;
    rebuild(): void;
  };
  const service = modelRegistryService as unknown as Internals;
  const idsOf = (): string[] => modelRegistryService.getRegistry().entries.map((e) => e.id);
  /** 요청을 받은 뒤에만 답하는 엔진 — stdin 이 안 가면 답도 없다. */
  const engine = (reply: string): string => `
    process.stderr.write('warning: noise on stderr\\n');
    let input = '';
    process.stdin.on('data', (c) => { input += c; });
    process.stdin.on('end', () => {
      if (JSON.parse(input).request.subtype !== 'initialize') return;
      const reply = ${JSON.stringify(reply)};
      process.stdout.write(reply.slice(0, 40));
      setTimeout(() => process.stdout.write(reply.slice(40)), 20);
    });`;

  beforeEach(() => {
    // 부팅 확인 전이라 저장이 미뤄진다 — 가짜 모델이 개발자 PC 의 실제 캐시에 남지 않는다.
    expect(service.cacheLoaded).toBe(false);
  });
  afterEach(() => { fake.script = ''; });

  it('한 번도 안 쓴 모델이 목록에 들어가고 패밀리 최신이 그 판으로 옮는다', async () => {
    fake.script = engine(answer(MODELS));
    expect(await service.askCliModels('bin|1')).toBe(true);
    service.rebuild();

    const reg = modelRegistryService.getRegistry();
    expect(reg.entries.find((e) => e.id === 'claude-opus-9-1')?.source).toBe('cli');
    expect(resolveAliasToLatest('opus', reg)).toBe('claude-opus-9-1');
    expect(reg.cliModelsAt).toBeGreaterThan(0);
    // 엔진은 단가를 주지 않는다 — 아는 척하지 않는다.
    expect(isPricingEstimated('claude-opus-9-1', reg)).toBe(true);
    // 시드가 아는 ID 는 덮지 않는다(단가를 잃는다).
    expect(reg.entries.filter((e) => e.id === 'claude-haiku-4-5').map((e) => e.source)).toEqual(['seed']);
  });

  it('같은 답이면 바뀐 것이 없다', () => {
    expect(service.applyCliModels(['claude-haiku-4-5-20251001', 'claude-opus-9-1'])).toBe(false);
  });

  it('엔진이 답하지 못하면(모르는 옵션으로 즉시 종료) 앞서 받은 목록을 지킨다', async () => {
    fake.script = 'process.stderr.write("error: unknown option"); process.exit(1);';
    expect(await service.askCliModels('bin|2')).toBe(false);
    service.rebuild();
    expect(idsOf()).toContain('claude-opus-9-1');
  });

  it('엔진이 뺀 모델은 목록에서도 빠지되, 실제로 쓴 모델은 관측으로 남는다', () => {
    service.applyCliModels(['claude-opus-9-1', 'claude-opus-9-2']);
    service.rebuild();
    modelRegistryService.noteObservedModel('claude-opus-9-2');

    expect(service.applyCliModels(['claude-opus-9-3'])).toBe(true);
    service.rebuild();
    expect(idsOf()).not.toContain('claude-opus-9-1');
    expect(modelRegistryService.getRegistry().entries.find((e) => e.id === 'claude-opus-9-2')?.source).toBe('observed');
    expect(resolveAliasToLatest('opus', modelRegistryService.getRegistry())).toBe('claude-opus-9-3');
  });
});
