/**
 * §3.6 — 전송 경로·엔트리 옵션 시험: ① 판·`allowedHttpHookUrls` 중 하나라도 어긋나면 command ② `args` exec 형식(공백 경로도 셸 파서 ❌)
 * ③ `if` — 기억 카드 주입은 `Edit`/`Write` 만(없으면 도구마다 Node) ④ `SessionEnd` 짧은 상한
 * ⑤ 「왕복 한 번」 — http 면 승인 게이트·프롬프트 주입도 HTTP(`Stop` 만 handler.mjs), command 는 종전 그대로.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let fakeHome: string;

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, default: { ...actual, homedir: () => process.env.__VIBI_FAKE_HOME__ ?? actual.homedir() } };
});

const {
  ensureClaudeHooksInstalled,
  buildVibisualBlocks,
  resolveTransport,
  versionAtLeast,
  httpHookUrlAllowed,
  hookEventUrl,
  HOOK_EVENTS,
  HANDLER_EVENTS,
  HTTP_HOOK_MIN_CLI_VERSION,
} = await import('./hookInstaller.js');

const PORT = 51360;
const TOKEN = 'test-token';
/** 공백이 든 경로 — 셸을 타면 여기서 깨진다(mac 의 Application Support 가 실제 사례). */
const HANDLER = 'C:/Program Files/Vibisual/out/hooks/handler.mjs';

interface Entry {
  type: string;
  command?: string;
  args?: string[];
  url?: string;
  headers?: Record<string, string>;
  allowedEnvVars?: string[];
  if?: string;
  timeout?: number;
  async?: boolean;
}

function entriesOf(event: (typeof HOOK_EVENTS)[number], transport: 'http' | 'command'): Entry[] {
  const blocks = buildVibisualBlocks(event, PORT, HANDLER, TOKEN, transport);
  return blocks.flatMap((b) => b.hooks) as unknown as Entry[];
}

// ─────────────────────────────────────────────────────────────
describe('§3.6 — 판올림 비교', () => {
  it('같거나 높으면 통과, 낮으면 막는다', () => {
    expect(versionAtLeast('2.1.251', '2.1.251')).toBe(true);
    expect(versionAtLeast('2.1.252', '2.1.251')).toBe(true);
    expect(versionAtLeast('2.2.0', '2.1.251')).toBe(true);
    expect(versionAtLeast('3.0.0', '2.1.251')).toBe(true);
    expect(versionAtLeast('2.1.250', '2.1.251')).toBe(false);
    expect(versionAtLeast('2.0.999', '2.1.251')).toBe(false);
  });

  it('모르는 값은 승격하지 않는다(추측 금지)', () => {
    expect(versionAtLeast(null, '2.1.251')).toBe(false);
    expect(versionAtLeast(undefined, '2.1.251')).toBe(false);
    expect(versionAtLeast('', '2.1.251')).toBe(false);
    expect(versionAtLeast('unknown', '2.1.251')).toBe(false);
    expect(versionAtLeast('2', '2.1.251')).toBe(false);
  });

  it('프리릴리스 꼬리표는 떼고 본다', () => {
    expect(versionAtLeast('2.1.251-nightly.3', '2.1.251')).toBe(true);
    expect(versionAtLeast('2.1.250-nightly.3', '2.1.251')).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────
describe('§3.6 — allowedHttpHookUrls 허용목록', () => {
  const url = hookEventUrl(PORT);

  it('목록 자체가 없으면 CLI 기본(제한 없음)을 따른다', () => {
    expect(httpHookUrlAllowed(undefined, url)).toBe(true);
    expect(httpHookUrlAllowed(null, url)).toBe(true);
  });

  it('와일드카드만 살리고 정규식 메타는 글자 그대로 본다', () => {
    expect(httpHookUrlAllowed(['http://127.0.0.1:*/api/hook-event'], url)).toBe(true);
    expect(httpHookUrlAllowed(['http://127.0.0.1:51360/api/hook-event'], url)).toBe(true);
    expect(httpHookUrlAllowed(['http://127.0.0.1:*'], url)).toBe(true);
    // 점(.)이 아무 글자로 새면 안 된다 — 남의 호스트가 통과한다.
    expect(httpHookUrlAllowed(['http://127x0y0z1:51360/api/hook-event'], url)).toBe(false);
  });

  it('우리 주소가 없는 목록은 막는다', () => {
    expect(httpHookUrlAllowed(['https://example.com/*'], url)).toBe(false);
    expect(httpHookUrlAllowed([], url)).toBe(false);
  });

  it('형식이 이상하면 CLI 가 판단하게 둔다', () => {
    expect(httpHookUrlAllowed('nonsense', url)).toBe(true);
    expect(httpHookUrlAllowed(42, url)).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────
describe('§3.6 — 전송 경로 판정', () => {
  const url = hookEventUrl(PORT);

  it('command 를 원하면 판올림을 보지도 않는다', () => {
    expect(resolveTransport('command', { cliVersion: '9.9.9', url })).toEqual({ transport: 'command' });
  });

  it('판올림을 모르면 승격하지 않고 사유를 남긴다', () => {
    const r = resolveTransport('http', { cliVersion: null, url });
    expect(r.transport).toBe('command');
    expect(r.reason).toContain('unknown');
  });

  it('판올림이 낮으면 떨어진다', () => {
    const r = resolveTransport('http', { cliVersion: '2.1.100', url });
    expect(r.transport).toBe('command');
    expect(r.reason).toContain(HTTP_HOOK_MIN_CLI_VERSION);
  });

  it('허용목록이 우리 주소를 막으면 떨어진다', () => {
    const r = resolveTransport('http', {
      cliVersion: HTTP_HOOK_MIN_CLI_VERSION,
      allowedHttpHookUrls: ['https://example.com/*'],
      url,
    });
    expect(r.transport).toBe('command');
    expect(r.reason).toContain('allowedHttpHookUrls');
  });

  it('둘 다 통과하면 http', () => {
    const r = resolveTransport('http', {
      cliVersion: HTTP_HOOK_MIN_CLI_VERSION,
      allowedHttpHookUrls: ['http://127.0.0.1:*'],
      url,
    });
    expect(r).toEqual({ transport: 'http' });
  });
});

// ─────────────────────────────────────────────────────────────
describe('§3.6 — 훅 엔트리 모양', () => {
  it('handler 엔트리는 exec 형식(args)이라 공백 든 경로가 안전하다', () => {
    for (const [ev, t] of [['PreToolUse', 'command'], ['Stop', 'http']] as const) {
      const [entry] = entriesOf(ev, t);
      expect(entry?.type, `${ev}/${t}`).toBe('command');
      expect(entry?.args?.[0], `${ev}/${t}`).toBe(HANDLER);
      expect(entry?.args, `${ev}/${t}`).toEqual([HANDLER, '--server', `http://127.0.0.1:${PORT}`, '--token', TOKEN]);
      // 경로가 command 문자열에 이어 붙으면 셸 파서를 타게 된다 — 그 회귀를 막는다.
      expect(entry?.command, `${ev}/${t}`).not.toContain(HANDLER);
    }
  });

  it('command 전송에서 동기 판정 셋은 자식 프로세스이고 턴을 붙잡는다(async 없음)', () => {
    for (const ev of ['PreToolUse', 'UserPromptSubmit', 'Stop'] as const) {
      const [entry] = entriesOf(ev, 'command');
      expect(entry?.type, ev).toBe('command');
      expect(entry?.async, ev).toBeUndefined();
    }
  });

  it('http 전송에서 handler.mjs 로 남는 것은 HANDLER_EVENTS(Stop) 뿐이다', () => {
    expect([...HANDLER_EVENTS]).toEqual(['Stop']);
    for (const ev of HOOK_EVENTS) {
      const usesHandler = entriesOf(ev, 'http').some((e) => e.type === 'command');
      expect(usesHandler, ev).toBe(HANDLER_EVENTS.has(ev));
    }
    expect(entriesOf('Stop', 'http')[0]?.async).toBeUndefined();
  });

  it('PreToolUse 승인 게이트만 command 경로에서 사용자에게 상태 문구를 보여 준다', () => {
    const raw = buildVibisualBlocks('PreToolUse', PORT, HANDLER, TOKEN, 'command');
    expect(JSON.stringify(raw)).toContain('waiting for your approval');
  });

  it('http 전송에서 HANDLER_EVENTS 밖 이벤트는 프로세스를 아예 띄우지 않는다', () => {
    for (const ev of HOOK_EVENTS) {
      if (HANDLER_EVENTS.has(ev)) continue;
      const entries = entriesOf(ev, 'http');
      expect(entries, `${ev}`).toHaveLength(1);
      expect(entries[0]?.type, `${ev}`).toBe('http');
      expect(entries[0]?.url, `${ev}`).toBe(hookEventUrl(PORT));
    }
  });

  it('http 엔트리는 토큰을 헤더로, 귀속 정보를 env 치환으로 싣는다', () => {
    const [entry] = entriesOf('FileChanged', 'http');
    expect(entry?.headers?.['x-vibisual-hook-token']).toBe(TOKEN);
    expect(entry?.headers?.['x-vibisual-owner-agent-id']).toBe('$VIBISUAL_OWNER_AGENT_ID');
    expect(entry?.allowedEnvVars).toEqual(
      expect.arrayContaining(['VIBISUAL_OWNER_AGENT_ID', 'VIBISUAL_OWNER_TERM_ID', 'VIBISUAL_USAGE_PROBE']),
    );
  });

  // §5.1 #1-1 (D) — 그 일을 한 sub 도 같은 길로 싣는다(앱 작업 귀속의 명시 상관 id). 허용 목록에 없으면 빈 값으로 치환된다.
  it('http 엔트리는 이 이벤트를 낸 우리 sub 를 x-vibisual-subagent-id 로 싣는다', () => {
    const [entry] = entriesOf('PostToolUse', 'http');
    expect(entry?.headers?.['x-vibisual-subagent-id']).toBe('$VIBISUAL_SUBAGENT_ID');
    expect(entry?.allowedEnvVars).toEqual(expect.arrayContaining(['VIBISUAL_SUBAGENT_ID']));
  });

  it('command 폴백에서는 순수 전달 훅이 async 로 붙어 턴을 붙잡지 않는다', () => {
    const [entry] = entriesOf('MessageDisplay', 'command');
    expect(entry?.type).toBe('command');
    expect(entry?.async).toBe(true);
  });

  it('SessionEnd 는 종료 예산(1.5초)에 맞춰 상한이 짧다', () => {
    for (const t of ['http', 'command'] as const) {
      const [entry] = entriesOf('SessionEnd', t);
      expect(entry?.timeout, t).toBe(2);
    }
    // 다른 전달 훅은 종전 상한 그대로.
    expect(entriesOf('FileChanged', 'http')[0]?.timeout).toBe(10);
  });
});

// ─────────────────────────────────────────────────────────────
describe('§3.6 / §5.10 — PostToolUse 는 전송 한 장', () => {
  it('http 경로: 갈래 없이 HTTP 한 장 — 편집마다 뜨던 전용 프로세스가 없다', () => {
    const entries = entriesOf('PostToolUse', 'http');
    const commands = entries.filter((e) => e.type === 'command');
    const https = entries.filter((e) => e.type === 'http');

    // §5.10 — 기억 카드 갈래가 폐기돼 `PostToolUse` 는 전송 한 장으로 돌아왔다.
    //   편집할 때마다 뜨던 전용 Node 프로세스가 사라졌다는 뜻이라, 그 없음을 여기서 고정한다.
    expect(commands).toHaveLength(0);
    expect(https).toHaveLength(1);
    expect(https[0]?.if).toBeUndefined();
  });

  it('command 폴백에서는 종전대로 한 장이 두 일을 겸한다(필터 없음)', () => {
    const entries = entriesOf('PostToolUse', 'command');
    expect(entries).toHaveLength(1);
    expect(entries[0]?.type).toBe('command');
    expect(entries[0]?.if).toBeUndefined();
    expect(entries[0]?.args).not.toContain('--brain-notes-only');
  });
});

// ─────────────────────────────────────────────────────────────
describe('§3.6 「왕복 한 번」 — 승인 게이트·프롬프트 주입도 HTTP 로', () => {
  const commonHeaders = {
    'x-vibisual-hook-token': TOKEN,
    'x-vibisual-owner-agent-id': '$VIBISUAL_OWNER_AGENT_ID',
    'x-vibisual-owner-term-id': '$VIBISUAL_OWNER_TERM_ID',
    'x-vibisual-usage-probe': '$VIBISUAL_USAGE_PROBE',
    'x-vibisual-subagent-id': '$VIBISUAL_SUBAGENT_ID',
    'x-vibisual-parent-agent-id': '$VIBISUAL_PARENT_AGENT_ID',
  };
  const allowedEnvVars = [
    'VIBISUAL_OWNER_AGENT_ID', 'VIBISUAL_OWNER_TERM_ID', 'VIBISUAL_USAGE_PROBE', 'VIBISUAL_SUBAGENT_ID', 'VIBISUAL_PARENT_AGENT_ID',
  ];

  it('http: PreToolUse 는 /api/hook-event 한 장 — 게이트 표시 헤더, 제한 70초, 승인 대기 문구, 도구 필터·async 없음', () => {
    expect(entriesOf('PreToolUse', 'http')).toStrictEqual([{
      type: 'http',
      url: hookEventUrl(PORT),
      timeout: 70,
      headers: { ...commonHeaders, 'x-vibisual-hook-gate': 'pre-tool-use' },
      allowedEnvVars,
      // command 경로와 같은 문구 — 전송 경로가 바뀌어도 기다리는 동안 보이는 말은 같다.
      statusMessage: 'Vibisual — waiting for your approval',
    }]);
    // 모든 도구가 게이트를 거쳐야 한다 — 블록에도 matcher 가 없다.
    expect(buildVibisualBlocks('PreToolUse', PORT, HANDLER, TOKEN, 'http')[0]?.matcher).toBeUndefined();
  });

  it('http: UserPromptSubmit 는 한 장 — 제한 5초, 게이트 표시 없음', () => {
    expect(entriesOf('UserPromptSubmit', 'http')).toStrictEqual([{
      type: 'http',
      url: hookEventUrl(PORT),
      timeout: 5,
      headers: commonHeaders,
      allowedEnvVars,
    }]);
  });

  it('모든 http 엔트리가 부모 버블 id 를 싣고, 게이트 표시는 PreToolUse 에만 붙는다', () => {
    for (const ev of HOOK_EVENTS) {
      for (const e of entriesOf(ev, 'http')) {
        if (e.type !== 'http') continue;
        expect(e.headers?.['x-vibisual-parent-agent-id'], ev).toBe('$VIBISUAL_PARENT_AGENT_ID');
        expect(e.allowedEnvVars, ev).toContain('VIBISUAL_PARENT_AGENT_ID');
        expect(e.headers?.['x-vibisual-hook-gate'], ev).toBe(ev === 'PreToolUse' ? 'pre-tool-use' : undefined);
      }
    }
  });

  it('command 전송은 종전 모양 그대로 — 동기 셋은 handler.mjs 자식이고 http 엔트리는 하나도 없다', () => {
    const args = [HANDLER, '--server', `http://127.0.0.1:${PORT}`, '--token', TOKEN];
    expect(entriesOf('PreToolUse', 'command')).toStrictEqual([
      { type: 'command', command: expect.any(String), args, timeout: 70, statusMessage: 'Vibisual — waiting for your approval' },
    ]);
    expect(entriesOf('UserPromptSubmit', 'command')).toStrictEqual([
      { type: 'command', command: expect.any(String), args, timeout: 5 },
    ]);
    expect(entriesOf('Stop', 'command')).toStrictEqual([
      { type: 'command', command: expect.any(String), args, timeout: 20 },
    ]);
    for (const ev of HOOK_EVENTS) {
      expect(entriesOf(ev, 'command').every((e) => e.type === 'command' && e.headers === undefined), ev).toBe(true);
    }
  });
});

// ─────────────────────────────────────────────────────────────
describe('§3.6 — 설치 결과(승격·폴백)', () => {
  beforeEach(() => {
    fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-hooktrans-'));
    process.env.__VIBI_FAKE_HOME__ = fakeHome;
  });
  afterEach(() => {
    delete process.env.__VIBI_FAKE_HOME__;
    try { fs.rmSync(fakeHome, { recursive: true, force: true }); } catch { /* best effort */ }
  });

  function readHooks(): Record<string, { hooks: Entry[] }[]> {
    const parsed = JSON.parse(
      fs.readFileSync(path.join(fakeHome, '.claude', 'settings.json'), 'utf-8'),
    ) as { hooks: Record<string, { hooks: Entry[] }[]> };
    return parsed.hooks;
  }

  function settingsFile(): string {
    return path.join(fakeHome, '.claude', 'settings.json');
  }

  function writeSettingsJson(obj: unknown): void {
    fs.mkdirSync(path.join(fakeHome, '.claude'), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(obj, null, 2), 'utf-8');
  }

  function backupsOf(): string[] {
    return fs.readdirSync(path.join(fakeHome, '.claude')).filter((f) => f.includes('.bak-vibisual-')).sort();
  }

  it('옵션이 없으면 부팅 최초 설치답게 command 로 깔린다', () => {
    const r = ensureClaudeHooksInstalled(PORT, HANDLER, TOKEN);
    expect(r.transport).toBe('command');
    expect(readHooks()['FileChanged']?.[0]?.hooks[0]?.type).toBe('command');
  });

  it('판올림을 확인한 뒤 같은 인자로 다시 부르면 http 로 승격된다', () => {
    ensureClaudeHooksInstalled(PORT, HANDLER, TOKEN);
    const r = ensureClaudeHooksInstalled(PORT, HANDLER, TOKEN, {
      transport: 'http',
      cliVersion: HTTP_HOOK_MIN_CLI_VERSION,
    });

    expect(r.transport).toBe('http');
    expect(r.installed).toBe(true);
    expect(r.transportFallbackReason).toBeUndefined();
    expect(readHooks()['FileChanged']?.[0]?.hooks[0]?.type).toBe('http');
    // 승인 게이트·프롬프트 주입도 함께 오르고 Stop 만 자식 프로세스로 남는다.
    expect(readHooks()['PreToolUse']?.[0]?.hooks[0]?.type).toBe('http');
    expect(readHooks()['UserPromptSubmit']?.[0]?.hooks[0]?.type).toBe('http');
    expect(readHooks()['Stop']?.[0]?.hooks[0]?.type).toBe('command');
  });

  it('판올림이 하한 미만이면 승인 게이트·프롬프트 주입도 종전 command 그대로 — 처음 설치와 한 글자도 다르지 않다', () => {
    ensureClaudeHooksInstalled(PORT, HANDLER, TOKEN);
    const asCommand = fs.readFileSync(settingsFile(), 'utf-8');

    const r = ensureClaudeHooksInstalled(PORT, HANDLER, TOKEN, { transport: 'http', cliVersion: '2.1.250' });

    expect(r).toMatchObject({ transport: 'command', installed: false, alreadyPresent: true });
    expect(r.transportFallbackReason).toContain(HTTP_HOOK_MIN_CLI_VERSION);
    expect(fs.readFileSync(settingsFile(), 'utf-8')).toBe(asCommand);
    expect(readHooks()['PreToolUse']?.[0]?.hooks[0]?.type).toBe('command');
    expect(readHooks()['UserPromptSubmit']?.[0]?.hooks[0]?.type).toBe('command');
  });

  it('사용자가 허용목록으로 막아 두면 조용히 command 로 깔린다', () => {
    fs.mkdirSync(path.join(fakeHome, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(fakeHome, '.claude', 'settings.json'),
      JSON.stringify({ allowedHttpHookUrls: ['https://example.com/*'] }, null, 2),
      'utf-8',
    );

    const r = ensureClaudeHooksInstalled(PORT, HANDLER, TOKEN, {
      transport: 'http',
      cliVersion: HTTP_HOOK_MIN_CLI_VERSION,
    });

    expect(r.transport).toBe('command');
    expect(r.transportFallbackReason).toContain('allowedHttpHookUrls');
    expect(r.error).toBeUndefined();
    // 승인 게이트도 막힌 주소로 올리지 않는다 — 못 도는 HTTP 게이트는 승인 팝업이 아예 안 뜬다.
    expect(readHooks()['PreToolUse']?.[0]?.hooks[0]?.type).toBe('command');
    expect(readHooks()['UserPromptSubmit']?.[0]?.hooks[0]?.type).toBe('command');
    // 사용자 설정은 그대로 남아야 한다.
    const parsed = JSON.parse(
      fs.readFileSync(path.join(fakeHome, '.claude', 'settings.json'), 'utf-8'),
    ) as { allowedHttpHookUrls: string[] };
    expect(parsed.allowedHttpHookUrls).toEqual(['https://example.com/*']);
  });

  it('같은 전송 경로로 두 번 부르면 두 번째는 손대지 않는다', () => {
    const opts = { transport: 'http' as const, cliVersion: HTTP_HOOK_MIN_CLI_VERSION };
    ensureClaudeHooksInstalled(PORT, HANDLER, TOKEN, opts);
    const second = ensureClaudeHooksInstalled(PORT, HANDLER, TOKEN, opts);
    expect(second.alreadyPresent).toBe(true);
    expect(second.installed).toBe(false);
  });

  it('http 승격 상태에서 같은 입력으로 다시 부르면 파일도 백업도 쓰지 않는다', () => {
    writeSettingsJson({ theme: 'dark', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'python C:/tools/guard.py' }] }] } });
    const opts = { transport: 'http' as const, cliVersion: HTTP_HOOK_MIN_CLI_VERSION };
    expect(ensureClaudeHooksInstalled(PORT, HANDLER, TOKEN, opts).installed).toBe(true);
    const text = fs.readFileSync(settingsFile(), 'utf-8');
    const mtime = fs.statSync(settingsFile()).mtimeMs;
    const backups = backupsOf();

    const again = ensureClaudeHooksInstalled(PORT, HANDLER, TOKEN, opts);

    expect(again).toMatchObject({ installed: false, alreadyPresent: true, transport: 'http', prunedLegacy: 0 });
    expect(again.backupPath).toBeUndefined();
    expect(fs.readFileSync(settingsFile(), 'utf-8')).toBe(text);
    expect(fs.statSync(settingsFile()).mtimeMs).toBe(mtime);
    expect(backupsOf()).toEqual(backups);
  });

  it('승격했다가 되돌려도 블록이 겹쳐 쌓이지 않는다', () => {
    ensureClaudeHooksInstalled(PORT, HANDLER, TOKEN, { transport: 'http', cliVersion: HTTP_HOOK_MIN_CLI_VERSION });
    ensureClaudeHooksInstalled(PORT, HANDLER, TOKEN);

    for (const ev of HOOK_EVENTS) {
      expect(readHooks()[ev], ev).toHaveLength(1);
    }
  });

  it('command → http → command 전환은 우리 블록만 제자리에서 바꾼다 — 겹치지 않고 사용자 훅은 그대로', () => {
    const userBefore = { matcher: 'Bash', hooks: [{ type: 'command', command: 'python C:/tools/guard.py' }] };
    const userAfter = { hooks: [{ type: 'http', url: 'http://127.0.0.1:9000/audit', headers: { authorization: 'Bearer user' } }] };
    // 우리 블록이 사용자 훅 사이에 있다 — 전환 뒤에도 그 자리에 있어야 한다.
    const stale = { _vibisualManaged: true, hooks: [{ type: 'command', command: 'old' }] };
    writeSettingsJson({
      hooks: { PreToolUse: [userBefore, stale, userAfter], UserPromptSubmit: [userBefore, stale, userAfter] },
    });
    const http = { transport: 'http' as const, cliVersion: HTTP_HOOK_MIN_CLI_VERSION };

    ensureClaudeHooksInstalled(PORT, HANDLER, TOKEN);
    const asCommand = fs.readFileSync(settingsFile(), 'utf-8');

    const up = ensureClaudeHooksInstalled(PORT, HANDLER, TOKEN, http);
    expect(up).toMatchObject({ transport: 'http', installed: true, prunedLegacy: 0 });
    for (const ev of ['PreToolUse', 'UserPromptSubmit'] as const) {
      const blocks = readHooks()[ev] ?? [];
      expect(blocks, ev).toHaveLength(3);
      expect(blocks[0], ev).toEqual(userBefore);
      expect(blocks[1]?.hooks.map((h) => h.type), ev).toEqual(['http']);
      expect(blocks[2], ev).toEqual(userAfter);
    }

    const down = ensureClaudeHooksInstalled(PORT, HANDLER, TOKEN);
    expect(down).toMatchObject({ transport: 'command', installed: true, prunedLegacy: 0 });
    // 되돌린 결과는 처음 command 설치와 바이트까지 같다.
    expect(fs.readFileSync(settingsFile(), 'utf-8')).toBe(asCommand);
  });
});
