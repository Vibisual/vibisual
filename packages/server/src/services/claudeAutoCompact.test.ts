import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  autoCompactModelKey, autoCompactStartsAt, autoCompactWindowChoices, effectiveAutoCompactWindow, formatAutoCompactWindow,
  isAutoCompactModelName, parseAutoCompactInput, resolveAutoCompactSettings, withAutoCompactWindow,
} from '@vibisual/shared';
import type { AutoCompactLayer } from '@vibisual/shared';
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

const accounts = await import('./claudeAccounts.js');
const { claudeAutoCompactService } = await import('./claudeAutoCompactService.js');

/** §4 상태바 자동 압축 칸 — Claude CLI 자신의 설정을 읽고 고친다. 우리 사본은 없다. */

const MODEL = 'claude-opus-5-6';
const user = (settings: Record<string, unknown> | null): AutoCompactLayer => ({ scope: 'user', settings });
const resolve = (layers: AutoCompactLayer[], env: Record<string, string | undefined> = {}): ReturnType<typeof resolveAutoCompactSettings> =>
  resolveAutoCompactSettings({ model: MODEL, layers, env });

describe('설정 우선순위', () => {
  it('아무 데도 없으면 CLI 기본(auto·켬)이다', () => {
    expect(resolve([user(null)])).toEqual({
      userWindow: 'auto', userEnabled: true, window: 'auto', windowFrom: 'default', enabled: true, enabledFrom: 'default',
    });
  });

  it('같은 파일 안에서는 모델별 창이 전체 창을 이긴다', () => {
    const settings = { autoCompactWindow: 200_000, modelSettings: { [MODEL]: { autoCompactWindow: 500_000 }, 'claude-sonnet-5-6': { autoCompactWindow: 300_000 } } };
    expect(resolve([user(settings)])).toMatchObject({ window: 500_000, windowFrom: 'user', userWindow: 500_000 });
    expect(resolve([user({ autoCompactWindow: 200_000 })])).toMatchObject({ window: 200_000 });
  });

  it('위 겹의 전체 창이 사용자 설정의 모델별 창을 이긴다', () => {
    const got = resolve([
      { scope: 'managed', settings: null },
      { scope: 'project', settings: { autoCompactWindow: 300_000 } },
      user({ modelSettings: { [MODEL]: { autoCompactWindow: 500_000 } } }),
    ]);
    expect(got).toMatchObject({ window: 300_000, windowFrom: 'project', userWindow: 500_000 });
  });

  it('환경 변수가 맨 앞이고, 하한 미만은 하한으로 올린다', () => {
    expect(resolve([user({ autoCompactWindow: 300_000 })], { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '500k' })).toMatchObject({ window: 500_000, windowFrom: 'env' });
    expect(resolve([user(null)], { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '5000' }).window).toBe(100_000);
    expect(resolve([user(null)], { CLAUDE_CODE_AUTO_COMPACT_WINDOW: 'x' }).windowFrom).toBe('default');
  });

  it('켬/끔 — 끄는 환경 변수는 설정보다 앞이고, 설정은 위 겹이 이긴다', () => {
    expect(resolve([user({ autoCompactEnabled: false })])).toMatchObject({ enabled: false, enabledFrom: 'user', userEnabled: false });
    expect(resolve([{ scope: 'local', settings: { autoCompactEnabled: true } }, user({ autoCompactEnabled: false })]))
      .toMatchObject({ enabled: true, enabledFrom: 'local', userEnabled: false });
    expect(resolve([user({ autoCompactEnabled: true })], { DISABLE_AUTO_COMPACT: '1' })).toMatchObject({ enabled: false, enabledFrom: 'env' });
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

  it('모델 창보다 큰 값은 모델 창에서 잘리고, auto 는 실측이 먼저다', () => {
    expect(effectiveAutoCompactWindow(500_000, 200_000)).toBe(200_000);
    expect(effectiveAutoCompactWindow('auto', 1_000_000)).toBe(400_000);
    expect(effectiveAutoCompactWindow('auto', 1_000_000, 1_000_000)).toBe(1_000_000);
    expect(effectiveAutoCompactWindow('auto', 200_000)).toBe(200_000);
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
    expect(readContextUsageResponse(got)).toEqual({ model: MODEL, contextUsed: 12, autoCompact: { enabled: true, window: 400_000, startsAt: 367_000 } });
  });

  it('꺼져 있으면 시작점을 적지 않고, 거절·모르는 모양은 null 이다', () => {
    expect(readContextUsageResponse(answer({ maxTokens: 200_000, autoCompactThreshold: 5, isAutoCompactEnabled: false }))?.autoCompact)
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
    expect(claudeAutoCompactService.write(MODEL, { window: 500_000 })).toEqual({ ok: true });
    expect(readHost()).toEqual({ model: 'opus', hooks: { Stop: [] }, modelSettings: { [MODEL]: { autoCompactWindow: 500_000 } } });
    expect(await claudeAutoCompactService.state(MODEL, null)).toMatchObject({
      userWindow: 500_000, window: 500_000, windowFrom: 'user', effectiveWindow: 500_000, startsAt: 467_000, supported: true, cliVersion: '2.1.354',
    });
  });

  it('켬/끔은 창을 건드리지 않는다', () => {
    fs.writeFileSync(hostFile(), JSON.stringify({ modelSettings: { [MODEL]: { autoCompactWindow: 300_000 } } }));
    expect(claudeAutoCompactService.write(MODEL, { enabled: false })).toEqual({ ok: true });
    expect(readHost()).toEqual({ autoCompactEnabled: false, modelSettings: { [MODEL]: { autoCompactWindow: 300_000 } } });
    expect(claudeAutoCompactService.resolve(MODEL, null)).toMatchObject({ enabled: false, window: 300_000 });
  });

  it('설정 파일이 없으면 새로 만든다', () => {
    expect(claudeAutoCompactService.write(MODEL, { window: 'auto' })).toEqual({ ok: true });
    expect(readHost()).toEqual({ modelSettings: { [MODEL]: { autoCompactWindow: 'auto' } } });
  });

  it('읽히지 않는 설정 파일에는 손대지 않는다', () => {
    fs.writeFileSync(hostFile(), '{ "hooks": ');
    expect(claudeAutoCompactService.write(MODEL, { window: 500_000 })).toEqual({ ok: false, error: 'settings-unreadable' });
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
