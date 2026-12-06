// §5.5 — 상태바가 세션마다 다른 숫자를 그리는 근거: `readContextInfo` 누적 == `readSessionTokenData` 턴 합산(다르면 명령이 끝날 때 숫자가 튄다) ·
// `contextUsed` 는 마지막 턴 입력 크기 · 세션이 다르면 수도 다르다.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readContextInfo, readSessionTokenData } from './sessionDiscovery.js';

/** 세션 JSONL 은 `~/.claude/projects/<cwd-slug>/<sessionId>.jsonl` 에 산다. */
function sessionPath(sessionId: string, cwd: string): string {
  const slug = cwd.replace(/[/\\:.]/g, '-');
  return path.join(os.homedir(), '.claude', 'projects', slug, `${sessionId}.jsonl`);
}

function assistantLine(
  model: string,
  input: number,
  output: number,
  opts: { cacheRead?: number; cacheCreate?: number } = {},
): string {
  return JSON.stringify({
    type: 'assistant',
    timestamp: '2026-09-02T00:00:00.000Z',
    message: {
      model,
      content: [],
      usage: {
        input_tokens: input,
        output_tokens: output,
        cache_read_input_tokens: opts.cacheRead ?? 0,
        cache_creation_input_tokens: opts.cacheCreate ?? 0,
      },
    },
  });
}

function userLine(text: string): string {
  return JSON.stringify({ type: 'user', message: { content: text } });
}

/** `subAgentManager` 가 명령 종료 시 쓰는 그 공식 — 여기 한 벌만 두고 대조한다. */
function managerTotals(cwd: string, sessionId: string): { totalIn: number; totalOut: number } {
  const data = readSessionTokenData(cwd, sessionId);
  let totalIn = 0;
  let totalOut = 0;
  for (const t of data?.turns ?? []) {
    totalIn += t.inputTokens + t.cacheReadTokens + t.cacheCreateTokens;
    totalOut += t.outputTokens;
  }
  return { totalIn, totalOut };
}

describe('readContextInfo — 세션별 누적 토큰이 명령 종료 경로와 같은 수를 낸다', () => {
  const cwd = path.join(os.tmpdir(), 'vibisual-session-context-tokens-test');
  const created: string[] = [];

  const write = (sessionId: string, body: string): string => {
    const p = sessionPath(sessionId, cwd);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
    created.push(p);
    return p;
  };

  beforeEach(() => {
    for (const p of created.splice(0)) { try { fs.rmSync(p); } catch { /* 이미 없음 */ } }
  });

  afterEach(() => {
    for (const p of created.splice(0)) { try { fs.rmSync(p); } catch { /* 이미 없음 */ } }
  });

  it('누적 입출력이 subAgentManager 의 턴 합산과 정확히 같다', () => {
    const sid = 'ctxtok-a000-0000-0000-000000000001';
    write(sid, [
      userLine('첫 질문'),
      assistantLine('claude-opus-5', 100, 10),
      userLine('두 번째'),
      assistantLine('claude-opus-5', 250, 20, { cacheRead: 1_000, cacheCreate: 40 }),
      assistantLine('claude-opus-5', 300, 30, { cacheRead: 2_000 }),
    ].join('\n') + '\n');

    const info = readContextInfo(cwd, sid);
    const { totalIn, totalOut } = managerTotals(cwd, sid);

    expect(info).not.toBeNull();
    expect(info?.cumulativeInputTokens).toBe(totalIn);
    expect(info?.cumulativeOutputTokens).toBe(totalOut);
    // 손으로도 한 번 — 공식이 양쪽에서 동시에 바뀌어도 잡히도록.
    expect(totalIn).toBe(100 + (250 + 1_000 + 40) + (300 + 2_000));
    expect(totalOut).toBe(10 + 20 + 30);
  });

  it('contextUsed 는 누적이 아니라 마지막 턴 하나의 입력 크기다', () => {
    const sid = 'ctxtok-b000-0000-0000-000000000002';
    write(sid, [
      assistantLine('claude-opus-5', 100, 10),
      assistantLine('claude-opus-5', 157_000, 30, { cacheRead: 0 }),
    ].join('\n') + '\n');

    const info = readContextInfo(cwd, sid);
    expect(info?.contextUsed).toBe(157_000);
    expect(info?.cumulativeInputTokens).toBe(100 + 157_000);
    expect(info?.modelName).toBe('claude-opus-5');
  });

  it('세션이 다르면 수도 다르다 — 상태바가 탭을 넘길 때 실제로 변한다', () => {
    const a = 'ctxtok-c000-0000-0000-000000000003';
    const b = 'ctxtok-d000-0000-0000-000000000004';
    write(a, assistantLine('claude-opus-5', 9_733_989, 63_663) + '\n');
    write(b, assistantLine('claude-opus-5', 132_800_977, 551_820) + '\n');

    expect(readContextInfo(cwd, a)?.cumulativeInputTokens).toBe(9_733_989);
    expect(readContextInfo(cwd, b)?.cumulativeInputTokens).toBe(132_800_977);
    expect(readContextInfo(cwd, a)?.cumulativeOutputTokens).toBe(63_663);
    expect(readContextInfo(cwd, b)?.cumulativeOutputTokens).toBe(551_820);
  });

  it('한도로 끊긴 마지막 `<synthetic>` 줄은 모델·문맥이 아니다 — 직전 실제 모델과 문맥이 남는다', () => {
    const sid = 'ctxtok-f000-0000-0000-000000000006';
    write(sid, [
      assistantLine('claude-opus-5', 157_000, 30),
      assistantLine('<synthetic>', 0, 0),
    ].join('\n') + '\n');

    const info = readContextInfo(cwd, sid);
    expect(info?.modelName).toBe('claude-opus-5');
    expect(info?.contextUsed).toBe(157_000);
    const turns = readSessionTokenData(cwd, sid)?.turns ?? [];
    expect(turns.map((t) => t.model)).toEqual(['claude-opus-5', undefined]);
  });

  it('`<synthetic>` 줄만 있는 세션은 모델을 모른다(null) — 칸은 설정 모델로 떨어진다', () => {
    const sid = 'ctxtok-g000-0000-0000-000000000007';
    write(sid, assistantLine('<synthetic>', 0, 0) + '\n');
    expect(readContextInfo(cwd, sid)).toBeNull();
  });

  it('한 턴도 안 돈 세션은 null — 상태바는 0 으로 그리고 버블 합계를 빌려오지 않는다', () => {
    const sid = 'ctxtok-e000-0000-0000-000000000005';
    write(sid, userLine('아직 답이 없다') + '\n');
    expect(readContextInfo(cwd, sid)).toBeNull();
  });
});
