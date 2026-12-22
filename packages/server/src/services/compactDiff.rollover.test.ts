import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildRolloverBlock, classifyRolloverTail, readSummaryLine, readSummaryLineAt, scanRolloverTail } from './compactDiff.js';

// §5.26 (P) ② — 교대 블록의 재료(요약 줄 다시 읽기)와 조립(순서·상한·중략).

const dirs: string[] = [];
function transcript(lines: unknown[]): { file: string; offsets: number[] } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollover-summary-'));
  dirs.push(dir);
  const file = path.join(dir, 'a.jsonl');
  const offsets: number[] = [];
  let body = '';
  for (const l of lines) {
    offsets.push(Buffer.byteLength(body, 'utf8'));
    body += `${JSON.stringify(l)}\n`;
  }
  fs.writeFileSync(file, body);
  return { file, offsets };
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const SUMMARY = { type: 'user', isCompactSummary: true, message: { role: 'user', content: '요약: 파서 고치는 중 — 남은 일은 테스트' } };

describe('readSummaryLineAt', () => {
  it('그 바이트 위치의 요약 줄을 읽는다(한글 앞줄이 있어도 바이트로 맞는다)', () => {
    const { file, offsets } = transcript([{ type: 'assistant', message: { content: '앞 대화 한글' } }, SUMMARY, { type: 'assistant', message: { content: '뒤' } }]);
    expect(readSummaryLineAt(file, offsets[1]!)).toContain('파서 고치는 중');
  });

  it('금고 미러는 압축 직전까지의 사본이라 그 압축의 요약 줄이 없다 — 미러로는 요약을 읽을 수 없다', () => {
    const { file, offsets } = transcript([{ type: 'assistant', message: { content: 'x' } }, SUMMARY]);
    const mirror = `${file}.mirror`;
    // 마커의 transcriptBytes = PreCompact 순간 크기 = 요약 줄 앞(insuranceVault.mirrorTranscript 의 upToBytes).
    fs.writeFileSync(mirror, fs.readFileSync(file).subarray(0, offsets[1]!));
    expect(readSummaryLineAt(mirror, offsets[1]!)).toBeUndefined();
  });

  it('줄 가운데를 가리키면 싣지 않는다 — 엉뚱한 글을 요약이라 하지 않는다', () => {
    const { file, offsets } = transcript([{ type: 'assistant', message: { content: 'x' } }, SUMMARY]);
    expect(readSummaryLineAt(file, offsets[1]! + 3)).toBeUndefined();
    expect(readSummaryLineAt(file, 1_000_000)).toBeUndefined();
    expect(readSummaryLineAt(path.join(os.tmpdir(), 'no-such-summary.jsonl'), 0)).toBeUndefined();
    expect(readSummaryLineAt(file, -1)).toBeUndefined();
  });

  it('요약도 사용자 줄도 아닌 줄은 읽지 않는다', () => {
    const { file, offsets } = transcript([{ type: 'assistant', message: { content: 'not a summary' } }]);
    expect(readSummaryLineAt(file, offsets[0]!)).toBeUndefined();
  });
});

describe('readSummaryLine — 요약 줄 끝 위치', () => {
  it('다음 줄 머리(파일 절대 바이트)를 준다', () => {
    const { file, offsets } = transcript([{ type: 'assistant', message: { content: '한글 앞줄' } }, SUMMARY, { type: 'system', subtype: 'x' }]);
    expect(readSummaryLine(file, offsets[1]!)).toEqual({ text: expect.stringContaining('파서'), endOffset: offsets[2]! });
  });
});

const BOUNDARY = { type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'manual' } };
const ATTACH = { type: 'attachment', attachment: { type: 'file', content: '{"type":"assistant"} 안의 글자는 이스케이프된다' } };
const STDOUT = { type: 'user', isMeta: true, message: { role: 'user', content: '<local-command-stdout>Compacted</local-command-stdout>' } };
const REPLY = { type: 'assistant', message: { model: 'claude-x', content: [{ type: 'text', text: '최종 답' }] } };
const TOOL_USE = { type: 'assistant', message: { model: 'claude-x', content: [{ type: 'tool_use', name: 'Edit', input: {} }] } };
const TOOL_RESULT = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } };
const SYNTHETIC = { type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] } };

describe('classifyRolloverTail · scanRolloverTail — §5.26 (P) 조건 4-c', () => {
  const tailOf = (lines: unknown[]): string => lines.map((l) => `${JSON.stringify(l)}\n`).join('');

  it('턴 경계 압축의 꼬리(첨부·명령 출력·합성 줄)는 clean', () => {
    expect(classifyRolloverTail(tailOf([ATTACH, STDOUT, SYNTHETIC]))).toBe('clean');
    expect(classifyRolloverTail('')).toBe('clean');
  });

  it('턴 도중 자동 압축 뒤 이어진 작업·최종 답이 있으면 dirty', () => {
    expect(classifyRolloverTail(tailOf([ATTACH, TOOL_USE]))).toBe('dirty');
    expect(classifyRolloverTail(tailOf([TOOL_RESULT]))).toBe('dirty');
    expect(classifyRolloverTail(tailOf([ATTACH, REPLY]))).toBe('dirty');
  });

  it('깨진 마지막 줄은 재료가 아니다', () => {
    expect(classifyRolloverTail(`${JSON.stringify(ATTACH)}\n{"type":"assistant","message":{"mo`)).toBe('clean');
  });

  it('파일에서는 요약 줄 다음부터 끝까지를 보고, 상한을 넘는 꼬리는 읽지 않고 dirty', () => {
    const clean = transcript([REPLY, BOUNDARY, SUMMARY, ATTACH, STDOUT]);
    const end = readSummaryLine(clean.file, clean.offsets[2]!)!.endOffset;
    // 요약 앞의 응답(REPLY)은 요약에 담긴 대화라 판정에 끼지 않는다.
    expect(scanRolloverTail(clean.file, end)).toBe('clean');
    const dirty = transcript([BOUNDARY, SUMMARY, ATTACH, TOOL_USE, TOOL_RESULT, REPLY]);
    expect(scanRolloverTail(dirty.file, readSummaryLine(dirty.file, dirty.offsets[1]!)!.endOffset)).toBe('dirty');
    expect(scanRolloverTail(clean.file, end, 10)).toBe('dirty');
    expect(scanRolloverTail(path.join(os.tmpdir(), 'no-such-tail.jsonl'), 0)).toBe('clean');
  });
});

describe('buildRolloverBlock', () => {
  const base = {
    summaryText: '요약 본문',
    summaryAt: { path: '/p/old.jsonl', offset: 42 },
    ledgerBlock: '## 장부\n- 지시 A',
    directivesAfter: ['첫 지시', '둘째 지시'],
    transcripts: [
      { sessionId: 'aaaaaaaa-1', path: '/p/old.jsonl', bytes: 3 * 1024 * 1024 },
      { sessionId: 'bbbbbbbb-2', path: '/vault/bbbb.jsonl', mirrored: true },
      { sessionId: 'cccccccc-3' },
    ],
  };

  it('요약 → 장부 → 요약 뒤 지시 → 이전 기록 순서, 마지막은 한 번만 싣는다는 안내', () => {
    const t = buildRolloverBlock(base);
    const order = ['마지막 압축 요약', '요약 본문', '## 장부', '요약 뒤에 받은 지시', '첫 지시', '둘째 지시', '이전 대화 기록', '/p/old.jsonl (세션 aaaaaaaa · 3.0MB)', '/vault/bbbb.jsonl (세션 bbbbbbbb · 금고 사본)', '세션 cccccccc: 기록 없음', '다음 턴부터 실리지 않는다'];
    let at = -1;
    for (const piece of order) {
      const i = t.indexOf(piece, at + 1);
      expect(i, piece).toBeGreaterThan(at);
      at = i;
    }
  });

  it('요약이 넘치면 가운데를 접고 원문 위치를 적는다', () => {
    const t = buildRolloverBlock({ ...base, summaryText: `앞${'가'.repeat(5000)}뒤` }, 100_000, 400);
    expect(t).toContain('…(중략');
    expect(t).toContain('/p/old.jsonl 의 42 바이트 줄');
    expect(t).toContain('앞');
    expect(t).toContain('뒤');
  });

  it('요약을 못 읽었으면 그렇다고 적고 원문 위치를 준다', () => {
    const t = buildRolloverBlock({ ...base, summaryText: undefined });
    expect(t).toContain('요약 원문을 읽지 못했다 — 원문 위치: /p/old.jsonl 의 42 바이트 줄');
  });

  it('상한을 넘으면 오래된 지시부터 덜고 덜어낸 수를 적는다 — 장부와 기록 위치는 남는다', () => {
    const many = Array.from({ length: 40 }, (_, i) => `지시 ${i} ${'x'.repeat(80)}`);
    const full = buildRolloverBlock({ ...base, directivesAfter: many }, 1_000_000);
    const cap = Math.floor(full.length * 0.7);
    const t = buildRolloverBlock({ ...base, directivesAfter: many }, cap);
    expect(t.length).toBeLessThanOrEqual(cap);
    expect(t).toContain('지시 39');
    expect(t).not.toContain('지시 0 ');
    expect(t).toMatch(/앞선 지시 \d+건 더/);
    expect(t).toContain('## 장부');
    expect(t).toContain('/vault/bbbb.jsonl');
  });

  it('어떤 입력이어도 상한을 넘지 않는다', () => {
    const t = buildRolloverBlock({ ...base, summaryText: 'y'.repeat(50_000), ledgerBlock: 'z'.repeat(50_000) }, 2000, 1000);
    expect(t.length).toBeLessThanOrEqual(2000);
  });
});
