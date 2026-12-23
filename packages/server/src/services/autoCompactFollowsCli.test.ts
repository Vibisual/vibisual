import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CLI_AUTO_COMPACT_RAISE_FLOOR,
  CLI_AUTO_COMPACT_WINDOW_1M,
  cliAutoCompactWindow,
  dropRetiredAgentConfigFields,
} from '@vibisual/shared';
import { readServerSource } from '../serverSource.testHelpers.js';

/**
 * §4 (CLI 사양 추종) (5) — 접는 일은 CLI 가 하고, 옛 `autoCompact` 칸은 되살아나지 않는다.
 * 지킬 것 셋: 옛 저장값이 읽는 자리에서 걷힌다 · 턴 끝에는 에이전트의 요청만 압축을 예약한다 · 관측용 창이 CLI 기본과 맞는다.
 */

// 전역 설정은 홈 폴더 파일이라 임시 홈으로 돌린다 — 실제 사용자 설정을 읽으면 결과가 PC 마다 다르다.
let fakeHome: string;
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, default: { ...actual, homedir: () => process.env.__VIBI_FAKE_HOME__ ?? actual.homedir() } };
});

beforeAll(() => {
  fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-autocompact-'));
  process.env.__VIBI_FAKE_HOME__ = fakeHome;
});
afterAll(() => {
  delete process.env.__VIBI_FAKE_HOME__;
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

describe('cliAutoCompactWindow — CLI 가 접을 창', () => {
  it('1M 모델은 400K 창이다', () => {
    expect(cliAutoCompactWindow(1_000_000)).toBe(CLI_AUTO_COMPACT_WINDOW_1M);
    expect(cliAutoCompactWindow(1_000_000, 71_000)).toBe(CLI_AUTO_COMPACT_WINDOW_1M);
  });

  it('시작 문맥이 큰 1M 대화는 CLI 가 창을 올리므로 모델 창이다', () => {
    expect(cliAutoCompactWindow(1_000_000, CLI_AUTO_COMPACT_RAISE_FLOOR)).toBe(CLI_AUTO_COMPACT_WINDOW_1M);
    expect(cliAutoCompactWindow(1_000_000, CLI_AUTO_COMPACT_RAISE_FLOOR + 1)).toBe(1_000_000);
  });

  it('1M 이 아닌 모델은 모델 창 그대로다', () => {
    expect(cliAutoCompactWindow(200_000)).toBe(200_000);
  });

  it('모델 창을 모르면 null — 지어내지 않는다', () => {
    for (const v of [undefined, null, 0, -1, Number.NaN]) expect(cliAutoCompactWindow(v)).toBeNull();
  });
});

describe('dropRetiredAgentConfigFields — 옛 저장값 걷기', () => {
  it('두 칸만 빼고 나머지는 그대로 둔다', () => {
    const stale = { model: 'opus', autoCompact: '400000', autoCompactPct: 60, agentCanCompact: true };
    expect(dropRetiredAgentConfigFields(stale)).toEqual({ model: 'opus', agentCanCompact: true });
  });

  it('걷을 것이 없으면 받은 참조 그대로다', () => {
    const clean = { model: 'opus' };
    expect(dropRetiredAgentConfigFields(clean)).toBe(clean);
  });

  it('전역 설정 파일의 세 자리(활성·엔진별·프로젝트별)에서 걷히고, 코덱스 자기 설정은 남는다', async () => {
    const provider = { kind: 'codex-cli', autoCompactTokenLimit: 300_000 };
    fs.mkdirSync(path.join(fakeHome, '.vibisual'), { recursive: true });
    const file = path.join(fakeHome, '.vibisual', 'user-defaults.json');
    const stored = JSON.stringify({
      updatedAt: 7,
      agentConfig: { effort: 'high', autoCompact: '400000', agentCanCompact: true },
      engineConfigs: { claude: { effort: 'high', autoCompact: '400000' }, codex: { provider } },
      projectEngineConfigs: { 'C:/work/app': { claude: { autoCompactPct: 60, effort: 'low' } } },
    });
    fs.writeFileSync(file, stored, 'utf8');
    vi.resetModules();
    const { userDefaultsService } = await import('./userDefaultsService.js');
    const loaded = userDefaultsService.get();
    expect(loaded.agentConfig).toMatchObject({ effort: 'high', agentCanCompact: true });
    expect(loaded.agentConfig).not.toHaveProperty('autoCompact');
    expect(loaded.engineConfigs?.claude).toEqual({ effort: 'high' });
    expect(loaded.engineConfigs?.codex).toEqual({ provider });
    expect(loaded.projectEngineConfigs?.['C:/work/app']?.claude).toEqual({ effort: 'low' });
    expect(loaded.updatedAt).toBe(7);
    // 여는 것만으로 사용자 파일을 고치지 않는다.
    expect(fs.readFileSync(file, 'utf8')).toBe(stored);
  });
});

/* 판정이 index.ts 클로저 안이라 배선을 소스로 고정한다. */
describe('턴이 끝난 자리 — 에이전트의 요청만 압축을 예약한다', () => {
  const source = readServerSource();
  const start = source.indexOf('  function maybeCompactAfterTurn(');
  const body = source.slice(start, source.indexOf('\n  }\n', start));

  it('요청이 없으면 예약보다 먼저 돌아선다', () => {
    expect(start).toBeGreaterThan(0);
    const gate = body.indexOf('if (!compactRequestedSubs.delete(subAgentId)) return false;');
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(body.indexOf('pendingPreCompact.add(subAgentId)'));
  });

  it('문맥 크기·턴 수를 재지 않는다', () => {
    expect(body).not.toMatch(/contextUsed|readContextInfo|turnsSince/);
  });
});
