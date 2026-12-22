import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CLAUDE_ACCOUNT_DEFAULT_ID, CLAUDE_ACCOUNT_SHARED_FILES, CLAUDE_ACCOUNT_SPAWN_ENV } from '@vibisual/shared';

// 고른 슬롯은 `~/.vibisual/app-state.json` 에 적힌다 — 실제 파일을 건드리지 않게 메모리로 바꾼다.
let storedAccount: string | undefined;
vi.mock('./appState.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./appState.js')>();
  return {
    ...actual,
    appStateGetClaudeAccount: () => storedAccount ?? CLAUDE_ACCOUNT_DEFAULT_ID,
    appStateSetClaudeAccount: (id: string) => { storedAccount = id === CLAUDE_ACCOUNT_DEFAULT_ID ? undefined : id; },
  };
});

const accounts = await import('./claudeAccounts.js');
const { claudeSpawnEnv } = await import('./claudeBin.js');

/** §4 Claude 계정 여러 개 — 슬롯 = `CLAUDE_CONFIG_DIR`. 공유 항목은 호스트로 잇고, 지울 때 링크를 따라 들어가지 않는다. */

let tmp: string;
let hostDir: string;
let rootDir: string;
let hostConfigJson: string;

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-accounts-')));
  hostDir = path.join(tmp, 'home', '.claude');
  rootDir = path.join(tmp, 'home', '.vibisual', 'claude-accounts');
  hostConfigJson = path.join(tmp, 'home', '.claude.json');
  fs.mkdirSync(path.join(hostDir, 'projects', 'proj-a'), { recursive: true });
  fs.writeFileSync(path.join(hostDir, 'projects', 'proj-a', 'session.jsonl'), '{"type":"user"}\n');
  fs.mkdirSync(path.join(hostDir, 'skills'), { recursive: true });
  fs.writeFileSync(path.join(hostDir, 'settings.json'), '{"hooks":{}}');
  fs.writeFileSync(path.join(hostDir, '.credentials.json'), '{"claudeAiOauth":{}}');
  fs.writeFileSync(hostConfigJson, JSON.stringify({
    hasCompletedOnboarding: true,
    theme: 'dark',
    oauthAccount: { emailAddress: 'host@example.invalid' },
    mcpServers: { a: { command: 'x' } },
  }));
  storedAccount = undefined;
  // 슬롯으로 띄운 세션 안에서 시험이 돌면 이 값이 실려 있다 — 스폰 환경 판정이 그 값에 끌려가지 않게 비운다.
  vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
  accounts.__setClaudeAccountLayoutForTest({ hostDir, rootDir, hostConfigJson, platform: process.platform });
});

afterEach(() => {
  vi.unstubAllEnvs();
  accounts.__setClaudeAccountLayoutForTest(null);
  fs.rmSync(tmp, { recursive: true, force: true });
});

function createSlot(): { id: string; dir: string } {
  const created = accounts.createClaudeAccountSlot(1_700_000_000_000);
  if (!created.ok) throw new Error(created.error);
  return created;
}

describe('slot creation', () => {
  it('links shared folders to the host so chat history lands in one place', () => {
    const { dir } = createSlot();
    expect(fs.lstatSync(path.join(dir, 'projects')).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'projects', 'proj-a', 'session.jsonl'), 'utf-8')).toContain('user');
    // 필수 폴더는 호스트에 없어도 만들어 잇는다.
    expect(fs.existsSync(path.join(hostDir, 'sessions'))).toBe(true);
    expect(fs.lstatSync(path.join(dir, 'sessions')).isSymbolicLink()).toBe(true);
    // 호스트에 없는 선택 폴더는 잇지 않는다.
    expect(fs.existsSync(path.join(dir, 'agents'))).toBe(false);
  });

  it('never links or copies credentials, and seeds only first-run keys', () => {
    const { dir } = createSlot();
    expect(fs.existsSync(path.join(dir, '.credentials.json'))).toBe(false);
    const seeded = JSON.parse(fs.readFileSync(path.join(dir, '.claude.json'), 'utf-8')) as Record<string, unknown>;
    expect(seeded).toEqual({ hasCompletedOnboarding: true, theme: 'dark', mcpServers: { a: { command: 'x' } } });
  });

  it('shares settings.json as a link or, when links are refused, as a mirrored copy', () => {
    const { dir } = createSlot();
    const slotSettings = path.join(dir, 'settings.json');
    expect(fs.readFileSync(slotSettings, 'utf-8')).toBe('{"hooks":{}}');
    // 호스트를 고치면(설치기의 tmp+rename 처럼 inode 가 바뀌어도) 스윕 뒤 같아진다.
    const next = path.join(hostDir, 'settings.json.tmp');
    fs.writeFileSync(next, '{"hooks":{"Stop":[]}}');
    fs.renameSync(next, path.join(hostDir, 'settings.json'));
    accounts.syncAllClaudeAccountSlots();
    expect(fs.readFileSync(slotSettings, 'utf-8')).toBe('{"hooks":{"Stop":[]}}');
  });

  it('lists slots from the folder and ignores names that are not slot ids', () => {
    const a = createSlot();
    fs.mkdirSync(path.join(rootDir, '..evil'), { recursive: true });
    fs.mkdirSync(path.join(rootDir, 'Upper'), { recursive: true });
    expect(accounts.listClaudeAccountSlotIds()).toEqual([a.id]);
  });
});

describe('mirrored copies', () => {
  it('copies host → slot one way and leaves links alone', () => {
    const { dir } = createSlot();
    const slotSettings = path.join(dir, 'settings.json');
    // 링크를 못 건 상황을 흉내 낸다 — 실제 파일로 바꿔 둔다.
    fs.rmSync(slotSettings);
    fs.writeFileSync(slotSettings, 'stale');
    expect(accounts.syncClaudeAccountMirrors(dir)).toBe(1);
    expect(fs.readFileSync(slotSettings, 'utf-8')).toBe('{"hooks":{}}');
    // 바뀐 것이 없으면 다시 쓰지 않는다.
    expect(accounts.syncClaudeAccountMirrors(dir)).toBe(0);
    const state = accounts.buildClaudeAccountsState(() => undefined);
    expect(state.slots.find((s) => !s.isDefault)?.mirrored).toBe(true);
    expect(CLAUDE_ACCOUNT_SHARED_FILES).toContain('settings.json');
  });

  // §4 상태바 자동 압축 칸 (E) — 슬롯으로 도는 CLI 의 `/autocompact` 는 사본에 적힌다.
  it('lifts only the auto-compact window a slot session wrote, then mirrors the host again', () => {
    const { dir } = createSlot();
    const slotSettings = path.join(dir, 'settings.json');
    const hostSettings = path.join(hostDir, 'settings.json');
    fs.rmSync(slotSettings);
    fs.writeFileSync(slotSettings, 'stale');
    accounts.syncClaudeAccountMirrors(dir);

    fs.writeFileSync(slotSettings, JSON.stringify({ theme: 'slot-only', modelSettings: { 'claude-opus-5-6': { autoCompactWindow: 500_000, effortLevel: 'low' } } }));
    accounts.syncClaudeAccountMirrors(dir);
    const lifted = { hooks: {}, modelSettings: { 'claude-opus-5-6': { autoCompactWindow: 500_000 } } };
    expect(JSON.parse(fs.readFileSync(hostSettings, 'utf-8'))).toEqual(lifted);
    expect(JSON.parse(fs.readFileSync(slotSettings, 'utf-8'))).toEqual(lifted);
  });

  it('does not lift from a slot copy it has never seen — an old copy must not undo the host', () => {
    const { dir } = createSlot();
    const slotSettings = path.join(dir, 'settings.json');
    fs.rmSync(slotSettings);
    fs.writeFileSync(slotSettings, JSON.stringify({ modelSettings: { 'claude-opus-5-6': { autoCompactWindow: 200_000 } } }));
    accounts.syncClaudeAccountMirrors(dir);
    expect(fs.readFileSync(path.join(hostDir, 'settings.json'), 'utf-8')).toBe('{"hooks":{}}');
    expect(fs.readFileSync(slotSettings, 'utf-8')).toBe('{"hooks":{}}');
  });
});

describe('selection', () => {
  it('puts the chosen slot into every claude spawn, and nothing for the default slot', () => {
    const { id, dir } = createSlot();
    const base = { PATH: 'x' } as NodeJS.ProcessEnv;
    expect(claudeSpawnEnv(base, 'claude')).toBe(base);
    expect(accounts.selectClaudeAccount(id)).toBe(true);
    expect(accounts.getActiveClaudeAccountId()).toBe(id);
    expect(claudeSpawnEnv(base, 'claude')).toEqual({ PATH: 'x', CLAUDE_CONFIG_DIR: dir, [CLAUDE_ACCOUNT_SPAWN_ENV]: id });
    expect(accounts.activeClaudeConfigDir()).toBe(dir);
    // 특정 슬롯을 재는 자리는 고른 것과 무관하게 그 슬롯으로.
    expect(claudeSpawnEnv(base, 'claude', CLAUDE_ACCOUNT_DEFAULT_ID)).toBe(base);
  });

  it('spawn key changes on a switch and on a re-login in the same slot, and only for that slot', () => {
    const { id } = createSlot();
    const onDefault = accounts.claudeAccountSpawnKey();
    accounts.selectClaudeAccount(id);
    const onSlot = accounts.claudeAccountSpawnKey();
    expect(onSlot).not.toBe(onDefault);
    accounts.noteClaudeAccountRelogin(id);
    expect(accounts.claudeAccountSpawnKey()).not.toBe(onSlot);
    accounts.selectClaudeAccount(CLAUDE_ACCOUNT_DEFAULT_ID);
    expect(accounts.claudeAccountSpawnKey()).toBe(onDefault);
  });

  it('does not override a caller that set its own CLAUDE_CONFIG_DIR', () => {
    const { id } = createSlot();
    accounts.selectClaudeAccount(id);
    const isolated = { PATH: 'x', CLAUDE_CONFIG_DIR: path.join(tmp, 'isolated') } as NodeJS.ProcessEnv;
    expect(claudeSpawnEnv(isolated, 'claude')).toBe(isolated);
  });

  it('falls back to the default slot when the chosen folder is gone, and refuses unknown slots', () => {
    const { id, dir } = createSlot();
    accounts.selectClaudeAccount(id);
    fs.rmSync(dir, { recursive: true, force: true });
    expect(accounts.getActiveClaudeAccountId()).toBe(CLAUDE_ACCOUNT_DEFAULT_ID);
    expect(accounts.claudeAccountEnv()).toEqual({});
    expect(accounts.selectClaudeAccount('acct-missing')).toBe(false);
  });
});

describe('usage reports belong to the chosen account', () => {
  it('reads a reporter config dir as its slot, and anything else as the default slot', () => {
    const { id, dir } = createSlot();
    expect(accounts.claudeAccountIdOfConfigDir(dir)).toBe(id);
    expect(accounts.claudeAccountIdOfConfigDir(`${dir}${path.sep}`)).toBe(id);
    expect(accounts.claudeAccountIdOfConfigDir(undefined)).toBe(CLAUDE_ACCOUNT_DEFAULT_ID);
    expect(accounts.claudeAccountIdOfConfigDir('  ')).toBe(CLAUDE_ACCOUNT_DEFAULT_ID);
    expect(accounts.claudeAccountIdOfConfigDir(hostDir)).toBe(CLAUDE_ACCOUNT_DEFAULT_ID);
    // 이름은 슬롯 꼴이어도 우리 슬롯 폴더 밖이면 기본 슬롯이다.
    expect(accounts.claudeAccountIdOfConfigDir(path.join(tmp, 'elsewhere', id))).toBe(CLAUDE_ACCOUNT_DEFAULT_ID);
  });

  it('drops reports from sessions that run under another account', () => {
    const { id, dir } = createSlot();
    // 기본 슬롯을 고른 동안 — 슬롯으로 띄운 세션의 보고는 받지 않는다.
    expect(accounts.isUsageReportFromActiveClaudeAccount({})).toBe(true);
    expect(accounts.isUsageReportFromActiveClaudeAccount({ accountId: '' })).toBe(true);
    expect(accounts.isUsageReportFromActiveClaudeAccount({ configDir: dir })).toBe(false);
    expect(accounts.isUsageReportFromActiveClaudeAccount({ accountId: id })).toBe(false);

    // 슬롯을 고르면 뒤집힌다 — 고르기 전에 기본 계정으로 띄운 세션·앱 밖 터미널이 헤더 값을 덮지 못한다.
    accounts.selectClaudeAccount(id);
    expect(accounts.isUsageReportFromActiveClaudeAccount({ configDir: dir })).toBe(true);
    expect(accounts.isUsageReportFromActiveClaudeAccount({ accountId: id })).toBe(true);
    expect(accounts.isUsageReportFromActiveClaudeAccount({})).toBe(false);
    expect(accounts.isUsageReportFromActiveClaudeAccount({ accountId: '' })).toBe(false);
    expect(accounts.isUsageReportFromActiveClaudeAccount({ configDir: hostDir })).toBe(false);

    const other = accounts.createClaudeAccountSlot(1_700_000_100_000);
    if (!other.ok) throw new Error(other.error);
    expect(accounts.isUsageReportFromActiveClaudeAccount({ configDir: other.dir })).toBe(false);
    expect(accounts.isUsageReportFromActiveClaudeAccount({ accountId: other.id })).toBe(false);
  });
});

describe('removal', () => {
  it('unlinks shared folders without following them into the host', () => {
    const { id, dir } = createSlot();
    fs.writeFileSync(path.join(dir, '.credentials.json'), '{}');
    accounts.selectClaudeAccount(id);
    expect(accounts.deleteClaudeAccountSlot(id)).toEqual({ ok: true });
    expect(fs.existsSync(dir)).toBe(false);
    // 호스트의 대화 기록·설정·자격증명은 그대로다.
    expect(fs.readFileSync(path.join(hostDir, 'projects', 'proj-a', 'session.jsonl'), 'utf-8')).toContain('user');
    expect(fs.existsSync(path.join(hostDir, 'settings.json'))).toBe(true);
    expect(fs.existsSync(path.join(hostDir, '.credentials.json'))).toBe(true);
    // 고른 슬롯을 지우면 기본으로 돌아간다.
    expect(accounts.getActiveClaudeAccountId()).toBe(CLAUDE_ACCOUNT_DEFAULT_ID);
  });

  it('cannot remove the default slot', () => {
    expect(accounts.deleteClaudeAccountSlot(CLAUDE_ACCOUNT_DEFAULT_ID)).toEqual({ ok: false, error: 'not-found' });
  });
});

describe('snapshot', () => {
  it('always lists the default slot first with the host folder', () => {
    const { id } = createSlot();
    const state = accounts.buildClaudeAccountsState((slotId) =>
      slotId === id ? { loggedIn: true, email: 'b@example.invalid', checkedAt: 1 } : undefined);
    expect(state.activeId).toBe(CLAUDE_ACCOUNT_DEFAULT_ID);
    expect(state.slots[0]).toMatchObject({ id: CLAUDE_ACCOUNT_DEFAULT_ID, isDefault: true, configDir: hostDir });
    expect(state.slots[1]).toMatchObject({ id, isDefault: false, status: { email: 'b@example.invalid' } });
  });
});
