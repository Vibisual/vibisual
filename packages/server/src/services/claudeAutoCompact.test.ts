import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  autoCompactModelKey, autoCompactStartsAt, autoCompactWindowChoices, defaultAutoWindow, effectiveAutoCompactWindow, formatAutoCompactWindow,
  isAutoCompactModelName, parseAutoCompactInput, readAgentAutoCompact, resolveAutoCompactSettings, withAutoCompactWindow, withCommonAutoCompactWindow,
} from '@vibisual/shared';
import type { AgentAutoCompact, AutoCompactLayer } from '@vibisual/shared';
import { canAskContextUsage, contextUsageRequestLine, isContextUsageResponse, readContextUsageResponse } from './cliContextUsage.js';

const paths = vi.hoisted(() => ({ managed: '', version: '2.1.354' as string | null }));
vi.mock('./hookInventoryService.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./hookInventoryService.js')>(),
  managedSettingsPath: () => paths.managed,
}));
vi.mock('./claudeVersionService.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./claudeVersionService.js')>(),
  probeClaudeBinVersion: async () => ({ version: paths.version }),
}));
vi.mock('./appState.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./appState.js')>(),
  appStateGetClaudeAccount: () => 'default',
}));

const probe = vi.hoisted(() => ({ answer: null as { window: number; tuned: boolean } | null, asked: [] as string[] }));
vi.mock('./cliAutoWindowProbe.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./cliAutoWindowProbe.js')>(),
  askCliAutoWindow: async (_bin: string, model: string) => { probe.asked.push(model); return probe.answer; },
}));

const accounts = await import('./claudeAccounts.js');
const { claudeAutoCompactService } = await import('./claudeAutoCompactService.js');
const realProbe = await vi.importActual<typeof import('./cliAutoWindowProbe.js')>('./cliAutoWindowProbe.js');
const { parseAutoWindowAnswer } = realProbe;

/** §4 상태바 자동 압축 칸 — 공통은 Claude CLI 자신의 설정 파일, 개별은 에이전트 설정. */

const MODEL = 'claude-opus-5-6';
const user = (settings: Record<string, unknown> | null): AutoCompactLayer => ({ scope: 'user', settings });
const resolve = (layers: AutoCompactLayer[], env: Record<string, string | undefined> = {}, own?: AgentAutoCompact): ReturnType<typeof resolveAutoCompactSettings> =>
  resolveAutoCompactSettings({ model: MODEL, layers, env, own });

describe('설정 우선순위', () => {
  it('아무 데도 없으면 CLI 기본(auto·켬)이다', () => {
    expect(resolve([user(null)])).toEqual({
      commonWindow: 'auto', commonEnabled: true, window: 'auto', windowFrom: 'default', enabled: true, enabledFrom: 'default',
    });
  });

  it('같은 파일 안에서는 모델별 창이 전체 창을 이긴다', () => {
    const settings = { autoCompactWindow: 200_000, modelSettings: { [MODEL]: { autoCompactWindow: 500_000 }, 'claude-sonnet-5-6': { autoCompactWindow: 300_000 } } };
    expect(resolve([user(settings)])).toMatchObject({ window: 500_000, windowFrom: 'user', commonWindow: 200_000, modelWindow: 500_000 });
    expect(resolve([user({ autoCompactWindow: 200_000 })])).toMatchObject({ window: 200_000 });
  });

  it('위 겹의 전체 창이 사용자 설정의 모델별 창을 이긴다', () => {
    const got = resolve([
      { scope: 'managed', settings: null },
      { scope: 'project', settings: { autoCompactWindow: 300_000 } },
      user({ modelSettings: { [MODEL]: { autoCompactWindow: 500_000 } } }),
    ]);
    expect(got).toMatchObject({ window: 300_000, windowFrom: 'project', modelWindow: 500_000 });
  });

  it('환경 변수가 맨 앞이고, 하한 미만은 하한으로 올린다', () => {
    expect(resolve([user({ autoCompactWindow: 300_000 })], { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '500k' })).toMatchObject({ window: 500_000, windowFrom: 'env' });
    expect(resolve([user(null)], { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '5000' }).window).toBe(100_000);
    expect(resolve([user(null)], { CLAUDE_CODE_AUTO_COMPACT_WINDOW: 'x' }).windowFrom).toBe('default');
  });

  it('켬/끔 — 끄는 환경 변수는 설정보다 앞이고, 설정은 위 겹이 이긴다', () => {
    expect(resolve([user({ autoCompactEnabled: false })])).toMatchObject({ enabled: false, enabledFrom: 'user', commonEnabled: false });
    expect(resolve([{ scope: 'local', settings: { autoCompactEnabled: true } }, user({ autoCompactEnabled: false })]))
      .toMatchObject({ enabled: true, enabledFrom: 'local', commonEnabled: false });
    expect(resolve([user({ autoCompactEnabled: true })], { DISABLE_AUTO_COMPACT: '1' })).toMatchObject({ enabled: false, enabledFrom: 'env' });
  });

  it('이 에이전트의 값은 프로젝트·사용자 설정을 이기고, 관리자 설정과 환경 변수에는 진다', () => {
    const project: AutoCompactLayer = { scope: 'project', settings: { autoCompactWindow: 300_000, autoCompactEnabled: false } };
    expect(resolve([project, user({ autoCompactWindow: 200_000 })], {}, 700_000))
      .toMatchObject({ window: 700_000, windowFrom: 'agent', enabled: true, enabledFrom: 'agent', commonWindow: 200_000 });
    expect(resolve([user({ autoCompactWindow: 200_000 })], {}, 'auto')).toMatchObject({ window: 'auto', windowFrom: 'agent' });
    // 끔은 창을 정하지 않는다.
    expect(resolve([project], {}, 'off')).toMatchObject({ enabled: false, enabledFrom: 'agent', window: 300_000, windowFrom: 'project' });
    expect(resolve([{ scope: 'managed', settings: { autoCompactWindow: 150_000 } }], {}, 700_000)).toMatchObject({ window: 150_000, windowFrom: 'managed' });
    expect(resolve([], { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '250k' }, 700_000)).toMatchObject({ window: 250_000, windowFrom: 'env' });
  });

  it('CLI 가 받지 않는 값은 없는 것으로 읽는다', () => {
    for (const bad of [5_000, '500000', null, Number.NaN]) {
      expect(resolve([user({ modelSettings: { [MODEL]: { autoCompactWindow: bad } } })]).windowFrom).toBe('default');
    }
    expect(resolve([user({ modelSettings: 'broken' })]).window).toBe('auto');
  });
});

describe('값 읽고 쓰기', () => {
  it('직접 입력은 /autocompact 와 같은 꼴을 받는다', () => {
    expect(parseAutoCompactInput('500k')).toBe(500_000);
    expect(parseAutoCompactInput(' 1M ')).toBe(1_000_000);
    expect(parseAutoCompactInput('200')).toBe(200_000);
    expect(parseAutoCompactInput('250000')).toBe(250_000);
    expect(parseAutoCompactInput('AUTO')).toBe('auto');
    for (const bad of ['', '50k', '99999', '-1', '1.2.3', 'abc']) expect(parseAutoCompactInput(bad)).toBeUndefined();
  });

  it('창 → 시작점은 공식 문서의 두 점과 같다', () => {
    expect(autoCompactStartsAt(400_000)).toBe(367_000);
    expect(autoCompactStartsAt(1_000_000)).toBe(967_000);
  });

  it('어떤 값이든 모델 창에서 잘린다', () => {
    expect(effectiveAutoCompactWindow(500_000, 200_000, 200_000)).toBe(200_000);
    expect(effectiveAutoCompactWindow('auto', 1_000_000, 400_000)).toBe(400_000);
    expect(effectiveAutoCompactWindow('auto', 200_000, 400_000)).toBe(200_000);
  });

  it('CLI 가 따로 맞추지 않는 모델의 auto 는 모델 창이다', () => {
    expect(defaultAutoWindow(MODEL, 1_000_000)).toEqual({ window: 400_000, tuned: true });
    expect(defaultAutoWindow('claude-opus-4-6', 1_000_000)).toEqual({ window: 1_000_000, tuned: false });
    expect(defaultAutoWindow('claude-haiku-4-5', 200_000)).toEqual({ window: 200_000, tuned: false });
  });

  it('공통 창을 적으면 모델마다 남은 창을 걷고 나머지 설정은 둔다', () => {
    const before = { hooks: {}, modelSettings: { [MODEL]: { effortLevel: 'high', autoCompactWindow: 700_000 }, other: { autoCompactWindow: 200_000 }, third: { effortLevel: 'low' } } };
    expect(withCommonAutoCompactWindow(before, 500_000)).toEqual({
      hooks: {}, autoCompactWindow: 500_000, modelSettings: { [MODEL]: { effortLevel: 'high' }, third: { effortLevel: 'low' } },
    });
    // CLI 기본은 키가 없는 것이고, 비어 버린 묶음은 남기지 않는다.
    expect(withCommonAutoCompactWindow({ autoCompactWindow: 500_000, modelSettings: { other: { autoCompactWindow: 200_000 } } }, 'auto')).toEqual({});
  });

  it('이 에이전트의 값은 아는 꼴만 받는다', () => {
    expect(readAgentAutoCompact('off')).toBe('off');
    expect(readAgentAutoCompact('auto')).toBe('auto');
    expect(readAgentAutoCompact(300_000)).toBe(300_000);
    for (const bad of [undefined, null, '', '400000', 5_000, true, {}]) expect(readAgentAutoCompact(bad)).toBeUndefined();
  });

  it('고르는 목록은 모델 창을 넘지 않는다', () => {
    expect(autoCompactWindowChoices(200_000)).toEqual(['auto', 200_000]);
    expect(autoCompactWindowChoices(1_000_000)).toHaveLength(7);
    expect(formatAutoCompactWindow(1_000_000)).toBe('1M');
    expect(formatAutoCompactWindow(367_000)).toBe('367K');
  });

  it('다른 설정과 다른 모델은 그대로 두고 그 모델의 창만 적는다', () => {
    const before = { hooks: { Stop: [] }, modelSettings: { [MODEL]: { effortLevel: 'high' }, other: { autoCompactWindow: 200_000 } } };
    const after = withAutoCompactWindow(before, `${MODEL}[1m]`, 700_000);
    expect(after).toEqual({
      hooks: { Stop: [] },
      modelSettings: { [MODEL]: { effortLevel: 'high', autoCompactWindow: 700_000 }, other: { autoCompactWindow: 200_000 } },
    });
    expect(before.modelSettings[MODEL]).toEqual({ effortLevel: 'high' });
  });

  it('날짜 꼬리로 적힌 항목은 새 키를 만들지 않고 그 자리를 고친다', () => {
    const dated = `${MODEL}-20261201`;
    expect(withAutoCompactWindow({ modelSettings: { [dated]: { autoCompactWindow: 200_000 } } }, MODEL, 'auto'))
      .toEqual({ modelSettings: { [dated]: { autoCompactWindow: 'auto' } } });
    expect(autoCompactModelKey(`${dated}[1m]`)).toBe(MODEL);
  });

  it('REST 로 온 이름 중 키가 될 수 없는 것은 거절한다', () => {
    expect(isAutoCompactModelName(MODEL)).toBe(true);
    expect(isAutoCompactModelName('opus[1m]')).toBe(true);
    for (const bad of ['', '__proto__', 'a b', '<synthetic>', 3, null, 'x'.repeat(200)]) expect(isAutoCompactModelName(bad)).toBe(false);
  });
});

describe('도는 CLI 에 묻기', () => {
  const answer = (response: unknown, over: Record<string, unknown> = {}): Record<string, unknown> => {
    const asked = JSON.parse(contextUsageRequestLine()) as { request_id: string };
    return { type: 'control_response', response: { subtype: 'success', request_id: asked.request_id, response, ...over } };
  };

  it('요약만 묻는다 — 전체를 물으면 토큰 계산 요청이 나간다', () => {
    const line = contextUsageRequestLine();
    expect(line.endsWith('\n')).toBe(true);
    expect(JSON.parse(line)).toMatchObject({ type: 'control_request', request: { subtype: 'get_context_usage', detail: 'summary' } });
  });

  it('요약을 모르는 판과 판을 모르는 CLI 에는 묻지 않는다', () => {
    expect(canAskContextUsage('2.1.354')).toBe(true);
    expect(canAskContextUsage('2.1.257')).toBe(true);
    expect(canAskContextUsage('2.1.256')).toBe(false);
    expect(canAskContextUsage(undefined)).toBe(false);
  });

  it('창·시작점·켬을 읽는다', () => {
    const got = answer({ maxTokens: 400_000, autoCompactThreshold: 367_000, isAutoCompactEnabled: true, model: MODEL, totalTokens: 12 });
    expect(isContextUsageResponse(got)).toBe(true);
    expect(readContextUsageResponse(got)).toEqual({ enabled: true, window: 400_000, startsAt: 367_000 });
  });

  it('꺼져 있으면 시작점을 적지 않고, 거절·모르는 모양은 null 이다', () => {
    expect(readContextUsageResponse(answer({ maxTokens: 200_000, autoCompactThreshold: 5, isAutoCompactEnabled: false })))
      .toEqual({ enabled: false, window: 200_000 });
    expect(readContextUsageResponse(answer({ maxTokens: 0, isAutoCompactEnabled: true }))).toBeNull();
    const refused = answer(undefined, { subtype: 'error', error: 'unknown' });
    expect(isContextUsageResponse(refused)).toBe(true);
    expect(readContextUsageResponse(refused)).toBeNull();
  });

  it('우리가 묻지 않은 제어 응답은 가로채지 않는다', () => {
    expect(isContextUsageResponse({ type: 'control_response', response: { request_id: 'someone-else', subtype: 'success' } })).toBe(false);
    expect(isContextUsageResponse({ type: 'result' })).toBe(false);
  });
});

describe('auto 가 얼마인지 CLI 에 묻기', () => {
  it('맞춘 창과 모델 창을 가르고, 설정·환경 변수가 정한 답과 모르는 글은 읽지 않는다', () => {
    expect(parseAutoWindowAnswer('Auto-compact window for Opus 5.6: auto (400k tokens)')).toEqual({ window: 400_000, tuned: true });
    expect(parseAutoWindowAnswer('Auto-compact window for Opus 5.6: 1m tokens (default for this model)\nmore')).toEqual({ window: 1_000_000, tuned: false });
    expect(parseAutoWindowAnswer('Auto-compact window for Opus 5.6: 500k tokens (from settings)')).toBeNull();
    expect(parseAutoWindowAnswer('Unknown command: /autocompact')).toBeNull();
  });

  /** 물을 때마다 다음 답을 내는 가짜 CLI. */
  function fakeCli(answers: string[]): { spawnFn: typeof import('node:child_process').spawn; writes: string[]; args: string[][] } {
    const writes: string[] = [];
    const args: string[][] = [];
    const spawnFn = ((_file: string, argv: string[]) => {
      args.push(argv);
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill: () => true, stdin: null as unknown });
      child.stdin = Object.assign(new EventEmitter(), {
        write: (line: string) => {
          writes.push(line);
          const result = answers[Math.min(writes.length, answers.length) - 1];
          setImmediate(() => child.stdout.emit('data', Buffer.from(`${JSON.stringify({ type: 'result', result })}\n`)));
          return true;
        },
        end: () => { setImmediate(() => child.emit('close', 0)); },
      });
      return child;
    }) as unknown as typeof import('node:child_process').spawn;
    return { spawnFn, writes, args };
  }

  it('서버 값이 오기 전의 답이면 다시 묻고, 모델을 부르는 글은 보내지 않는다', async () => {
    const cli = fakeCli(['Auto-compact window for Opus 5.6: 1m tokens (default for this model)', 'Auto-compact window for Opus 5.6: auto (400k tokens)']);
    await expect(realProbe.askCliAutoWindow('claude', MODEL, { spawnFn: cli.spawnFn, platform: 'linux', retryGapMs: 1 })).resolves.toEqual({ window: 400_000, tuned: true });
    expect(cli.writes).toHaveLength(2);
    expect(cli.writes.every((w) => (JSON.parse(w) as { message: { content: string } }).message.content === '/autocompact')).toBe(true);
    expect(cli.args[0]).toEqual(expect.arrayContaining(['--model', MODEL]));
  });

  it('기다려도 그대로면 그 답을 쓰고, 이 명령을 모르는 판에는 한 번만 묻는다', async () => {
    const settled = fakeCli(['Auto-compact window for Opus 4.6: 200k tokens (default for this model)']);
    await expect(realProbe.askCliAutoWindow('claude', MODEL, { spawnFn: settled.spawnFn, platform: 'darwin', settleMs: 0 })).resolves.toEqual({ window: 200_000, tuned: false });
    const unknown = fakeCli(['Unknown command']);
    await expect(realProbe.askCliAutoWindow('claude', MODEL, { spawnFn: unknown.spawnFn, platform: 'win32' })).resolves.toBeNull();
    expect(unknown.writes).toHaveLength(1);
  });
});

describe('설정 파일', () => {
  let tmp: string;
  let hostDir: string;
  let project: string;
  const hostFile = (): string => path.join(hostDir, 'settings.json');
  const readHost = (): Record<string, unknown> => JSON.parse(fs.readFileSync(hostFile(), 'utf-8')) as Record<string, unknown>;

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-autocompact-')));
    hostDir = path.join(tmp, 'home', '.claude');
    project = path.join(tmp, 'proj');
    fs.mkdirSync(hostDir, { recursive: true });
    fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
    paths.managed = path.join(tmp, 'managed-settings.json');
    paths.version = '2.1.354';
    for (const key of ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_AUTO_COMPACT_WINDOW', 'DISABLE_AUTO_COMPACT', 'DISABLE_COMPACT']) vi.stubEnv(key, undefined);
    accounts.__setClaudeAccountLayoutForTest({
      hostDir, rootDir: path.join(tmp, 'home', '.vibisual', 'claude-accounts'), hostConfigJson: path.join(tmp, 'home', '.claude.json'), platform: process.platform,
    });
    claudeAutoCompactService.invalidate();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    accounts.__setClaudeAccountLayoutForTest(null);
    claudeAutoCompactService.invalidate();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('저장하면 CLI 설정 파일에 적히고 나머지 설정은 남는다', async () => {
    fs.writeFileSync(hostFile(), JSON.stringify({ model: 'opus', hooks: { Stop: [] } }));
    expect(claudeAutoCompactService.write({ window: 500_000 })).toEqual({ ok: true });
    expect(readHost()).toEqual({ model: 'opus', hooks: { Stop: [] }, autoCompactWindow: 500_000 });
    expect(await claudeAutoCompactService.state(MODEL, null)).toMatchObject({
      commonWindow: 500_000, window: 500_000, windowFrom: 'user', effectiveWindow: 500_000, startsAt: 467_000, supported: true, cliVersion: '2.1.354',
    });
  });

  it('켬/끔은 창을 건드리지 않는다', () => {
    fs.writeFileSync(hostFile(), JSON.stringify({ modelSettings: { [MODEL]: { autoCompactWindow: 300_000 } } }));
    expect(claudeAutoCompactService.write({ enabled: false })).toEqual({ ok: true });
    expect(readHost()).toEqual({ autoCompactEnabled: false, modelSettings: { [MODEL]: { autoCompactWindow: 300_000 } } });
    expect(claudeAutoCompactService.resolve(MODEL, null)).toMatchObject({ enabled: false, window: 300_000 });
  });

  it('설정 파일이 없으면 새로 만든다', () => {
    expect(claudeAutoCompactService.write({ window: 'auto' })).toEqual({ ok: true });
    expect(readHost()).toEqual({});
  });

  it('auto 로 띄우는 자식에는 확정한 창을 숫자로 싣는다 — 작업 폴더를 모르면 싣지 않는다', () => {
    expect(claudeAutoCompactService.spawnPlan(MODEL, project)).toEqual({ pin: { autoCompactWindow: 400_000 }, window: 400_000, enabled: true, key: '|400000' });
    expect(claudeAutoCompactService.spawnPlan(MODEL, undefined).pin).toEqual({});
    // 맞춘 창이 없는 모델은 CLI 가 모델 창 끝에서 접게 둔다.
    expect(claudeAutoCompactService.spawnPlan('claude-opus-4-6', project).pin).toEqual({});
    // 설정 파일이 정한 창은 CLI 가 그 파일에서 읽는다.
    fs.writeFileSync(path.join(project, '.claude', 'settings.json'), JSON.stringify({ autoCompactWindow: 300_000 }));
    claudeAutoCompactService.invalidate();
    expect(claudeAutoCompactService.spawnPlan(MODEL, project)).toMatchObject({ pin: {}, window: 300_000 });
  });

  it('이 에이전트의 값은 공통이 무엇이든 실린다', () => {
    fs.writeFileSync(hostFile(), JSON.stringify({ autoCompactEnabled: false, autoCompactWindow: 200_000 }));
    expect(claudeAutoCompactService.spawnPlan(MODEL, project, 700_000)).toMatchObject({ pin: { autoCompactEnabled: true, autoCompactWindow: 700_000 }, enabled: true });
    expect(claudeAutoCompactService.spawnPlan(MODEL, undefined, 'auto').pin).toEqual({ autoCompactEnabled: true, autoCompactWindow: 400_000 });
    expect(claudeAutoCompactService.spawnPlan('claude-opus-4-6', project, 'auto').pin).toEqual({ autoCompactEnabled: true, autoCompactWindow: 1_000_000 });
    expect(claudeAutoCompactService.spawnPlan(MODEL, project, 'off')).toMatchObject({ pin: { autoCompactEnabled: false }, enabled: false });
  });

  it('CLI 가 답한 auto 가 짐작과 다르면 그 값으로 바꾸고 화면에 알린다', async () => {
    const changed = vi.fn();
    probe.answer = { window: 600_000, tuned: true };
    probe.asked.length = 0;
    claudeAutoCompactService.followCliAutoWindow(changed);
    expect(claudeAutoCompactService.autoWindow(MODEL)).toEqual({ window: 400_000, tuned: true });
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(claudeAutoCompactService.autoWindow(MODEL)).toEqual({ window: 600_000, tuned: true });
    expect(claudeAutoCompactService.spawnPlan(MODEL, project).pin).toEqual({ autoCompactWindow: 600_000 });
    expect((await claudeAutoCompactService.state(MODEL, null)).startsAt).toBe(567_000);
    expect(probe.asked).toEqual([MODEL]);
  });

  it('읽히지 않는 설정 파일에는 손대지 않는다', () => {
    fs.writeFileSync(hostFile(), '{ "hooks": ');
    expect(claudeAutoCompactService.write({ window: 500_000 })).toEqual({ ok: false, error: 'settings-unreadable' });
    expect(fs.readFileSync(hostFile(), 'utf-8')).toBe('{ "hooks": ');
  });

  it('프로젝트 설정은 읽기만 하고, 이기는 자리를 알린다', () => {
    const local = path.join(project, '.claude', 'settings.local.json');
    fs.writeFileSync(local, JSON.stringify({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '200000' } }));
    fs.writeFileSync(path.join(project, '.claude', 'settings.json'), JSON.stringify({ autoCompactWindow: 300_000 }));
    expect(claudeAutoCompactService.resolve(MODEL, project)).toMatchObject({ window: 200_000, windowFrom: 'env' });
    fs.rmSync(local);
    claudeAutoCompactService.invalidate();
    expect(claudeAutoCompactService.resolve(MODEL, project)).toMatchObject({ window: 300_000, windowFrom: 'project' });
    expect(claudeAutoCompactService.resolve(MODEL, null)).toMatchObject({ window: 'auto', windowFrom: 'default' });
  });

  it('모델별 창을 모르는 CLI 면 그렇다고 알린다', async () => {
    paths.version = '2.1.200';
    // 실행본 판은 mtime 이 같으면 다시 재지 않는다 — 새 모듈로 캐시 없이 묻는다.
    vi.resetModules();
    const fresh = await import('./claudeAutoCompactService.js');
    expect(await fresh.claudeAutoCompactService.state(MODEL, null)).toMatchObject({ supported: false, cliVersion: '2.1.200' });
  });
});
