import { describe, it, expect } from 'vitest';
import type { CompactWorkingSet } from '@vibisual/shared';
import {
  RECOVERY_BRIEF_LABELS_KO,
  buildFreshResurrectBlock,
  buildRecoveryBlock,
  diffAgainstSummary,
  emptyNotCarried,
  emptyWorkingSet,
  extractSummaryText,
  hasNotCarried,
  scanCompactChunk,
} from './compactDiff.js';

// §5.26 (D)(E) — 압축 전후 대조 + 복원 브리핑. 판정에 모델이 없어 이 시험이 지키는 것은 정확도가 아니라 정직함이다 —
// 요약이 바꿔 말했을 뿐인데 "안 실렸다"고 적으면 없는 손실을 복구하려 든다. 판정은 "실린 쪽"으로 기울어야 한다.

function ws(over: Partial<CompactWorkingSet> = {}): CompactWorkingSet {
  return { ...emptyWorkingSet(), ...over };
}

describe('§5.26 (D) diffAgainstSummary — 경로', () => {
  it('전체 경로가 그대로 나오면 실린 것', () => {
    const r = diffAgainstSummary(
      ws({ openFiles: ['C:/proj/src/a.ts'] }),
      'we edited C:/proj/src/a.ts today',
    );
    expect(r.notCarried.openFiles).toEqual([]);
    expect(r.carriedCount).toBe(1);
  });

  it('구분자가 달라도(윈도우 역슬래시) 같은 경로로 읽는다', () => {
    const r = diffAgainstSummary(
      ws({ openFiles: ['C:\\proj\\src\\a.ts'] }),
      'edited c:/proj/src/a.ts',
    );
    expect(r.notCarried.openFiles).toEqual([]);
  });

  it('`부모/파일` 조각만 나와도 실린 것으로 본다', () => {
    const r = diffAgainstSummary(
      ws({ openFiles: ['/srv/proj/src/parser.ts'] }),
      'refactored src/parser.ts',
    );
    expect(r.notCarried.openFiles).toEqual([]);
  });

  it('파일명만 나와도 실린 것으로 본다 — 안 실렸다고 잘못 말하는 쪽이 더 나쁘다', () => {
    const r = diffAgainstSummary(ws({ openFiles: ['/a/b/index.ts'] }), 'touched index.ts');
    expect(r.notCarried.openFiles).toEqual([]);
  });

  it('어디에도 안 나오면 notCarried', () => {
    const r = diffAgainstSummary(ws({ openFiles: ['/a/b/parser.ts'] }), 'we talked about tests');
    expect(r.notCarried.openFiles).toEqual(['/a/b/parser.ts']);
    expect(r.carriedCount).toBe(0);
  });
});

describe('§5.26 (D) diffAgainstSummary — 문장형 항목', () => {
  it('제목 앞머리만 맞아도 실린 것으로 본다', () => {
    const r = diffAgainstSummary(
      ws({ runningTasks: ['컨텍스트 보험 5단계 구현을 끝까지 밀어붙인다'] }),
      '진행: 컨텍스트 보험 5단계 구현을 이어감',
    );
    expect(r.notCarried.runningTasks).toEqual([]);
  });

  it('여덟 자 미만 앞머리는 앞머리 매칭을 쓰지 않는다 — 짧은 조각은 어디에나 있다', () => {
    const r = diffAgainstSummary(ws({ goalSteps: ['배선'] }), '이번 턴에는 배 를 그렸다');
    expect(r.notCarried.goalSteps).toEqual(['배선']);
  });

  it('목표가 요약에 없으면 goal 에 담긴다', () => {
    const r = diffAgainstSummary(ws({ goal: '컨텍스트 보험을 한 묶음으로 끝낸다' }), '무관한 요약');
    expect(r.notCarried.goal).toBe('컨텍스트 보험을 한 묶음으로 끝낸다');
  });
});

describe('§5.26 (D) 대조하지 않는 축', () => {
  it('queuedCommands·lastTool·lastAssistantTail 은 결과에 영향을 주지 않는다', () => {
    const r = diffAgainstSummary(
      ws({ queuedCommands: 7, lastTool: 'Bash', lastAssistantTail: '...꼬리...' }),
      '',
    );
    expect(hasNotCarried(r.notCarried)).toBe(false);
    expect(r.carriedCount).toBe(0);
  });
});

describe('§5.26 (D) extractSummaryText — 판본이 달라도 본문을 찾는다', () => {
  it('`summary` 키', () => {
    expect(extractSummaryText('{"type":"summary","summary":"압축된 요약"}')).toContain('압축된 요약');
  });

  it('`message.content[].text` 중첩', () => {
    const line = JSON.stringify({ message: { content: [{ type: 'text', text: '중첩 본문' }] } });
    expect(extractSummaryText(line)).toContain('중첩 본문');
  });

  it('잘린 마지막 줄은 건너뛴다 — 다음 스윕이 온전한 줄로 다시 본다', () => {
    const good = JSON.stringify({ summary: '온전한 줄' });
    expect(extractSummaryText(`${good}\n{"summary":"잘린`)).toBe('온전한 줄');
  });

  it('JSON 이 아닌 줄은 무시한다', () => {
    expect(extractSummaryText('not json\n')).toBe('');
  });
});

describe('§5.26 (E) buildRecoveryBlock — 한 턴짜리 브리핑', () => {
  it('실을 것이 없으면 빈 문자열 — 없는 손실을 알리지 않는다', () => {
    expect(buildRecoveryBlock(emptyNotCarried())).toBe('');
  });

  it('항목이 있으면 머리말·꼬리말과 함께 실린다', () => {
    const block = buildRecoveryBlock({
      ...emptyNotCarried(),
      openFiles: ['/a/b/parser.ts'],
      goal: '보험을 끝낸다',
    });
    expect(block).toContain(RECOVERY_BRIEF_LABELS_KO.goal);
    expect(block).toContain('/a/b/parser.ts');
    expect(block).toContain('이번 턴만');
  });

  it('상한을 넘으면 줄을 덜어내되 머리말·꼬리말은 남긴다', () => {
    const many = Array.from({ length: 40 }, (_, i) => `/very/long/path/segment/number/${i}/file-${i}.ts`);
    const block = buildRecoveryBlock({ ...emptyNotCarried(), openFiles: many, recentEdits: many, runningTasks: many }, 200);
    expect(block.length).toBeLessThanOrEqual(200);
    expect(block.length).toBeGreaterThan(0);
  });

  it('목록이 길면 개수로 접는다', () => {
    const items = Array.from({ length: 20 }, (_, i) => `task-${i}`);
    const block = buildRecoveryBlock({ ...emptyNotCarried(), runningTasks: items });
    expect(block).toContain(RECOVERY_BRIEF_LABELS_KO.more(14));
  });
});

describe('§5.26 (G) buildFreshResurrectBlock — fresh 부활 첫 턴 브리핑', () => {
  it('금고가 아무것도 모르면 빈 문자열 — 없는 대화를 지어내지 않는다', () => {
    expect(buildFreshResurrectBlock({})).toBe('');
  });

  it('압축이 없던 세션은 제목과 기록 위치만 싣는다', () => {
    const block = buildFreshResurrectBlock({ title: '파서 고치기', transcriptPath: '/p/.claude/s1.jsonl' });
    expect(block).toContain('파서 고치기');
    expect(block).toContain('/p/.claude/s1.jsonl');
    expect(block).not.toContain('마지막 압축 직전');
    expect(block).toContain('첫 턴만');
  });

  it('작업셋은 (E) 와 달리 전량이다 — 새 대화에는 실린 것이 하나도 없다', () => {
    const files = Array.from({ length: 10 }, (_, i) => `/src/f${i}.ts`);
    const block = buildFreshResurrectBlock({ workingSet: ws({ goal: '보험 끝내기', openFiles: files, lastAssistantTail: '다음은\n시험이다' }) });
    expect(block).toContain('보험 끝내기');
    for (const f of files) expect(block).toContain(f);
    expect(block).toContain('다음은 시험이다');
  });

  it('상한을 넘으면 목록을 덜되 기록 위치와 꼬리말은 남긴다', () => {
    const many = Array.from({ length: 40 }, (_, i) => `/very/long/path/segment/number/${i}/file-${i}.ts`);
    const block = buildFreshResurrectBlock({
      transcriptPath: '/keep/me.jsonl',
      workingSet: ws({ openFiles: many, recentEdits: many, runningTasks: many }),
    }, 600);
    expect(block.length).toBeLessThanOrEqual(600);
    expect(block).toContain('/keep/me.jsonl');
    expect(block).toContain('다음 턴부터 실리지 않는다');
  });
});

describe('§5.26 (P) scanCompactChunk — 요약 줄의 바이트 위치', () => {
  it('요약 줄이 조각 안에서 시작하는 바이트(여러 바이트 글자 포함)', () => {
    const before = `${JSON.stringify({ type: 'user', message: { content: '한글 앞 대화' } })}\n`;
    const boundary = `${JSON.stringify({ type: 'system', subtype: 'compact_boundary' })}\n`;
    const summary = `${JSON.stringify({ type: 'user', isCompactSummary: true, message: { content: '요약 본문' } })}\n`;
    const chunk = before + boundary + summary;
    const out = scanCompactChunk(chunk);
    expect(out.summaryText).toContain('요약 본문');
    expect(out.summaryLineOffset).toBe(Buffer.byteLength(before + boundary, 'utf8'));
    const buf = Buffer.from(chunk, 'utf8');
    expect(buf.subarray(out.summaryLineOffset!).toString('utf8').startsWith('{"type":"user","isCompactSummary"')).toBe(true);
  });

  it('요약을 못 보면 위치도 없다', () => {
    const out = scanCompactChunk(`${JSON.stringify({ type: 'system', subtype: 'compact_boundary' })}\n`);
    expect(out.summaryLineOffset).toBeUndefined();
  });
});

describe('§5.26 (K-e) buildFreshResurrectBlock — 장부 조각', () => {
  it('장부만 있어도 블록이 선다', () => {
    const block = buildFreshResurrectBlock({ ledgerBlock: '## 세션 장부 — 이전 대화의 지시·결정 원문\n- [지시] 테스트 고치지 말 것' });
    expect(block).toContain('테스트 고치지 말 것');
  });

  it('넘치면 작업셋 본문부터 덜고 장부는 남긴다', () => {
    const many = Array.from({ length: 40 }, (_, i) => `/very/long/path/segment/number/${i}/file-${i}.ts`);
    const block = buildFreshResurrectBlock({
      transcriptPath: '/keep/me.jsonl',
      ledgerBlock: '## 세션 장부\n- [금지] main 에 push 금지',
      workingSet: ws({ openFiles: many, recentEdits: many, runningTasks: many }),
    }, 900);
    expect(block.length).toBeLessThanOrEqual(900);
    expect(block).toContain('main 에 push 금지');
    expect(block).toContain('/keep/me.jsonl');
  });
});
