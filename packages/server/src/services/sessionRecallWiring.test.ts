import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { SESSION_RECALL_ENDPOINT, buildSessionLedgerRule, buildSessionRecallLine } from '@vibisual/shared';
import type { SessionLedgerEntry } from '@vibisual/shared';
import { buildLedgerBrief } from './sessionLedgerBrief.js';
import { buildRolloverBlock } from './compactDiff.js';

/** §5.26 (L) ③ — 창구를 받는 세션(우리 헤드리스 Claude)만 창구를 안다. CMD·훅·코덱스는 기록 위치만 받는다. */
const source = readFileSync(new URL('../index.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

function fnBody(name: string): string {
  const start = source.indexOf(`function ${name}(`);
  expect(start, name).toBeGreaterThan(-1);
  return source.slice(start, source.indexOf('\n  }\n', start));
}

describe('§5.26 (L) 배선', () => {
  it('창구는 rulesInSystem 이고 CMD 가 아닌 세션에만, 안내 줄은 장부 주입원을 따른다', () => {
    const body = fnBody('assembleContextParts');
    expect(body).toMatch(/const recallAvailable = rulesInSystem && Boolean\(subAgentId\) && agentConfig\?\.executionMode !== 'interactive-terminal';/);
    expect(body).toMatch(/recallAvailable && isContextSourceOn\([\s\S]*?CONTEXT_SOURCE_IDS\.sessionLedger,\s*\) \? buildSessionRecallLine\(\) : undefined/);
    expect(body).toContain('{ recall: recallAvailable }');
    expect(body).toMatch(/buildSessionLedgerBlock\(ledgerAt\.projectName[\s\S]*?recallLine \? \{ recallLine \}/);
    expect(body).toMatch(/rolloverSource\(\{[\s\S]*?recallLine \? \{ recallLine \}/);
  });

  it('훅 경로의 장부 조각은 창구가 아니라 기록 파일 위치를 준다', () => {
    const hook = source.slice(source.indexOf('buildLedger: (marker) =>'), source.indexOf('buildLedger: (marker) =>') + 600);
    expect(hook).toContain('transcriptPath');
    expect(hook).not.toContain('recallLine');
  });

  it('라우트는 소유 가드 뒤에 평문으로 답한다', () => {
    expect(source).toMatch(/app\.post\(SESSION_RECALL_ENDPOINT, subAgentBodyOwnerGuard\(/);
    expect(source).toMatch(/type\('text\/plain; charset=utf-8'\)/);
  });
});

describe('§5.26 (L) ③ 안내 문구', () => {
  const long = { id: 'cmd:1', lineageId: 'l', kind: 'directive', text: 'x'.repeat(500), at: 1, origin: { at: 1, via: 'queue' } } as SessionLedgerEntry;

  it('규칙은 recall 일 때만 창구를 싣고, 안내 줄은 창구를 가리킨다', () => {
    expect(buildSessionLedgerRule('a', 's', 'posix', { recall: false })).not.toContain(SESSION_RECALL_ENDPOINT);
    expect(buildSessionLedgerRule('a', 's', 'posix', { recall: true })).toContain(SESSION_RECALL_ENDPOINT);
    expect(buildSessionRecallLine()).toContain(SESSION_RECALL_ENDPOINT);
  });

  it('carry 조각은 잘린 줄을 창구로 가리키되 안내 줄은 감싸는 교대 블록 한 번만', () => {
    const line = buildSessionRecallLine();
    const carry = buildLedgerBrief({ entries: [long], mode: 'carry', recallLine: line });
    expect(carry).toContain('directive:cmd:1');
    expect(carry).not.toContain(line);
    const block = buildRolloverBlock({ ledgerBlock: carry, transcripts: [], recallLine: line });
    expect(block.split(line).length - 1).toBe(1);
  });

  it('압축 뒤 조각은 안내 줄을 싣고, 없으면 창구를 가리키지 않는다', () => {
    expect(buildLedgerBrief({ entries: [long], recallLine: buildSessionRecallLine() })).toContain(SESSION_RECALL_ENDPOINT);
    const off = buildLedgerBrief({ entries: [long], transcriptPath: '/t/x.jsonl' });
    expect(off).not.toContain(SESSION_RECALL_ENDPOINT);
    expect(off).toContain('…(잘림)');
  });
});
