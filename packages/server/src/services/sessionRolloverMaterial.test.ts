/**
 * §5.26 (P) 조건 4-b·4-c — 교대를 걸기 전에 새 세션에 실을 요약이 실제로 읽히는지, 그 요약 뒤에 요약에 없는 대화가 있는지를
 * 그래프가 마커로 직접 잰다(턴 도중 자동 압축 뒤 교대하면 그 턴의 압축 뒤 작업·최종 답이 조용히 사라진다).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProjectGraph } from './projectGraph.js';

const TAB = '11111111-2222-4333-8444-555555555555';

let root: string;
beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-rollover-material-'))); });
afterEach(() => { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* 임시 폴더 정리 실패는 결과가 아니다 */ } });

const line = (o: unknown): string => `${JSON.stringify(o)}\n`;
const BOUNDARY = { type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto', preTokens: 500_000 } };
const SUMMARY = { type: 'user', isCompactSummary: true, message: { role: 'user', content: [{ type: 'text', text: '요약 본문' }] } };
const ATTACH = { type: 'attachment', attachment: { type: 'file', filename: 'a.ts' } };
const TOOL_USE = { type: 'assistant', message: { model: 'claude-x', content: [{ type: 'tool_use', name: 'Edit', input: { file_path: 'a.ts' } }] } };
const ANSWER = { type: 'assistant', message: { model: 'claude-x', content: [{ type: 'text', text: '다 고쳤습니다' }] } };

function setup(): { graph: ProjectGraph; file: string; markerId: string } {
  const graph = new ProjectGraph();
  const projectName = graph.registerProject(root).name;
  const agent = graph.createCustomAgent('worker', undefined, projectName);
  const bubbleKey = graph.findSessionByAgentId(agent.id)!;
  const file = path.join(root, `${TAB}.jsonl`);
  fs.writeFileSync(file, line({ type: 'user', message: { role: 'user', content: '압축 전 대화' } }));
  const marker = graph.recordCompactMarker({ sessionId: bubbleKey, claudeSessionId: TAB, transcriptPath: file, trigger: 'auto', cwd: root, subAgentId: 'sub-a' });
  if (!marker) throw new Error('마커를 못 세웠다 — 하네스가 틀렸다');
  fs.appendFileSync(file, line(BOUNDARY) + line(SUMMARY) + line(ATTACH));
  graph.sweepCompactOutcomes();
  return { graph, file, markerId: marker.id };
}

describe('§5.26 (P) 조건 4-b — 요약 원문이 지금 읽히는가', () => {
  it('원본 대화록의 그 자리에서 요약 한 줄을 읽는다', () => {
    const { graph, markerId } = setup();
    expect(graph.readRolloverSummary({ markerId })?.text).toContain('요약 본문');
  });

  it('원본이 사라지면 못 읽는다 — 미러로 대신하지 않는다(미러는 압축 직전까지라 요약 줄이 없다)', () => {
    const { graph, file, markerId } = setup();
    fs.rmSync(file);
    expect(graph.readRolloverSummary({ markerId })).toBeUndefined();
    const src = graph.rolloverSource({ from: { sessionId: TAB, markerId, transcriptPath: file }, lineage: [], lineageId: 'sub-a' });
    expect(src?.summaryText).toBeUndefined();
    expect(graph.rolloverTailAfterSummary({ markerId })).toBe('dirty');
  });

  it('모르는 마커는 못 읽는다', () => {
    const { graph } = setup();
    expect(graph.readRolloverSummary({ markerId: 'no-such-marker' })).toBeUndefined();
  });
});

describe('§5.26 (P) 조건 4-c — 요약 뒤에 요약에 없는 대화가 있는가', () => {
  it('턴 경계 압축(요약 뒤 첨부뿐)은 clean', () => {
    const { graph, markerId } = setup();
    expect(graph.rolloverTailAfterSummary({ markerId })).toBe('clean');
  });

  it('턴 도중 자동 압축 뒤 그 턴이 이어 한 작업·최종 답이 있으면 dirty', () => {
    const { graph, file, markerId } = setup();
    fs.appendFileSync(file, line(TOOL_USE) + line(ANSWER));
    expect(graph.rolloverTailAfterSummary({ markerId })).toBe('dirty');
  });
});
