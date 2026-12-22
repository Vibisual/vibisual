import { describe, it, expect } from 'vitest';
import {
  DEFAULT_COMPACT_WATCH_THRESHOLDS,
  compactWatchRank,
  judgeAll,
  judgeCompactWatch,
  type CompactWatchInput,
} from './compactWatch.js';

// §5.26 (F) — 자동압축 미발동 감시. 모델 없이 숫자 비교 셋이 다 맞아야 말을 꺼낸다 — 시험이 지킬 것은 언제 입을 다무는가다(거짓 경보 한 번이면 이 칸을 안 본다).

const NOW = 1_700_000_000_000;
const T = DEFAULT_COMPACT_WATCH_THRESHOLDS;

function input(over: Partial<CompactWatchInput> = {}): CompactWatchInput {
  return {
    sessionId: 'sess-1',
    contextUsed: 96_000,
    contextMax: 100_000,
    lastCompactAt: NOW - T.overdueMs - 1,
    grownBytes: T.growthBytes + 1,
    canSendCompact: true,
    running: true,
    ...over,
  };
}

describe('§5.26 (F) judgeCompactWatch — 모르면 넘겨짚지 않는다', () => {
  it('창 크기를 모르면 ok — 비율을 지어내지 않는다', () => {
    expect(judgeCompactWatch(input({ contextMax: undefined }), NOW).level).toBe('ok');
    expect(judgeCompactWatch(input({ contextUsed: undefined }), NOW).level).toBe('ok');
    expect(judgeCompactWatch(input({ contextMax: 0 }), NOW).level).toBe('ok');
  });

  it('창 크기가 음수·NaN 이면 ok', () => {
    expect(judgeCompactWatch(input({ contextMax: -1 }), NOW).level).toBe('ok');
    expect(judgeCompactWatch(input({ contextMax: Number.NaN }), NOW).level).toBe('ok');
  });
});

describe('§5.26 (F) stalled — 모델 창이 거의 다 찼다', () => {
  it('비율이 stallRatio 이상이면 stalled', () => {
    const s = judgeCompactWatch(input({ contextUsed: 99_500 }), NOW);
    expect(s.level).toBe('stalled');
  });

  it('비율이 1 을 넘어도 1 로 눌러 적는다', () => {
    const s = judgeCompactWatch(input({ contextUsed: 200_000 }), NOW);
    expect(s.level).toBe('stalled');
    expect(s.ratio).toBeLessThanOrEqual(1);
  });
});

describe('§5.26 (F) overdue — 셋이 다 맞아야 한다', () => {
  it('셋이 다 맞으면 overdue', () => {
    expect(judgeCompactWatch(input(), NOW).level).toBe('overdue');
  });

  it('비율이 낮으면 ok', () => {
    expect(judgeCompactWatch(input({ contextUsed: 50_000 }), NOW).level).toBe('ok');
  });

  it('더 자라지 않으면 ok — 멈춘 세션을 재촉하지 않는다', () => {
    expect(judgeCompactWatch(input({ grownBytes: 0 }), NOW).level).toBe('ok');
  });

  it('방금 압축했으면 ok — 창이 아직 안 닫혔을 뿐이다', () => {
    expect(judgeCompactWatch(input({ lastCompactAt: NOW - 1000 }), NOW).level).toBe('ok');
  });

  it('돌고 있지 않으면 말하지 않는다', () => {
    expect(judgeCompactWatch(input({ running: false }), NOW).level).toBe('ok');
  });

  it('압축을 한 번도 안 했어도 (lastCompactAt 없음) 나머지가 맞으면 overdue', () => {
    expect(judgeCompactWatch(input({ lastCompactAt: undefined }), NOW).level).toBe('overdue');
  });
});

describe('§5.26 (F) judgeAll — ok 는 목록에 서지 않는다', () => {
  it('ok 인 세션은 걸러진다', () => {
    const list = judgeAll([
      input({ sessionId: 'quiet', contextUsed: 10_000 }),
      input({ sessionId: 'late' }),
    ], NOW);
    expect(list.map((s) => s.sessionId)).toEqual(['late']);
  });

  it('등급 순위는 stalled > overdue > ok', () => {
    expect(compactWatchRank('stalled')).toBeGreaterThan(compactWatchRank('overdue'));
    expect(compactWatchRank('overdue')).toBeGreaterThan(compactWatchRank('ok'));
  });

  it('보낼 수 있는지(canSendCompact)는 판정이 아니라 사실 그대로 실린다', () => {
    const [s] = judgeAll([input({ canSendCompact: false })], NOW);
    expect(s?.canSendCompact).toBe(false);
  });
});

// §5.26 (F)(a)(b)
// (a) `overdue` 의 분모는 CLI 가 접는 창이다. 네이티브 1M 모델은 400K 에서 접으므로 모델 창(1M)으로 재면 400K~950K 구간의 고장을 못 본다.
// (b) 보냈는데 안 온 압축은 예측이 아니라 이미 일어난 실패다(1M 창에 400k 를 건 세션에서 보낸 `/compact` 가 거절됐는데 로그만 남았다).

describe('§5.26 (F)(a) overdue 의 분모는 CLI 가 접는 창이다', () => {
  it('1M 모델이 400K 창 끝에서 안 접히고 계속 자라면 overdue — 비율도 그 창 기준으로 적는다', () => {
    const s = judgeCompactWatch(input({ contextUsed: 390_000, contextMax: 1_000_000 }), NOW);
    expect(s.level).toBe('overdue');
    expect(s.ratio).toBeCloseTo(390_000 / 400_000);
  });

  it('CLI 가 접기 전(약 367K)까지는 ok — 정상으로 접힐 세션을 고장으로 신고하지 않는다', () => {
    expect(judgeCompactWatch(input({ contextUsed: 300_000, contextMax: 1_000_000 }), NOW).level).toBe('ok');
    expect(judgeCompactWatch(input({ contextUsed: 367_000, contextMax: 1_000_000 }), NOW).level).toBe('ok');
  });

  it('시작 문맥이 큰 대화는 CLI 가 창을 올리므로 모델 창으로 잰다', () => {
    const big = { contextMax: 1_000_000, startupFloor: 200_000 };
    expect(judgeCompactWatch(input({ ...big, contextUsed: 390_000 }), NOW).level).toBe('ok');
    expect(judgeCompactWatch(input({ ...big, contextUsed: 960_000 }), NOW).level).toBe('overdue');
  });

  it('1M 이 아닌 모델은 모델 창 그대로다', () => {
    expect(judgeCompactWatch(input({ contextUsed: 150_000, contextMax: 200_000 }), NOW).level).toBe('ok');
    expect(judgeCompactWatch(input({ contextUsed: 192_000, contextMax: 200_000 }), NOW).level).toBe('overdue');
  });

  it('stalled 의 분모는 모델 창이다 — CLI 가 멈추는 자리', () => {
    const s = judgeCompactWatch(input({
      contextUsed: 995_000,
      contextMax: 1_000_000,
    }), NOW);
    expect(s.level).toBe('stalled');
  });
});

describe('§5.26 (F)(b) rejected — 보냈는데 PreCompact 가 안 왔다', () => {
  const sent = NOW - T.sendTimeoutMs - 1;

  it('보낸 뒤 도착이 없고 시간이 지났으면 rejected', () => {
    const s = judgeCompactWatch(input({
      contextUsed: 322_168, contextMax: 1_000_000,
      compactSentAt: sent, lastCompactAt: undefined,
    }), NOW);
    expect(s.level).toBe('rejected');
  });

  it('비율·성장·실행 여부를 묻지 않는다 — 예측이 아니라 이미 일어난 실패다', () => {
    const s = judgeCompactWatch(input({
      contextUsed: 10_000, contextMax: 1_000_000,
      compactSentAt: sent, lastCompactAt: undefined,
      grownBytes: 0, running: false,
    }), NOW);
    expect(s.level).toBe('rejected');
  });

  it('보낸 뒤 도착했으면 침묵한다 — 우리 명령이 실제로 돌았다', () => {
    const s = judgeCompactWatch(input({
      contextUsed: 10_000, contextMax: 1_000_000,
      compactSentAt: sent, lastCompactAt: sent + 1_000,
    }), NOW);
    expect(s.level).toBe('ok');
  });

  it('아직 기다리는 중이면 overdue 도 안 띄운다 — 우리 명령을 우리가 고장으로 신고하지 않게', () => {
    // 기다리는 중이 아니었다면 overdue 였을 수치(창 대비 96% · 계속 자람 · 오래전 압축).
    const s = judgeCompactWatch(input({
      contextUsed: 960_000, contextMax: 1_000_000,
      compactSentAt: NOW - 1_000, lastCompactAt: NOW - T.overdueMs - 1,
    }), NOW);
    expect(s.level).toBe('ok');
    expect(s.sinceSentMs).toBe(1_000);
    // 같은 수치에서 보낸 것이 없으면 overdue 다 — 위의 ok 가 "기다림" 덕분이라는 대조.
    expect(judgeCompactWatch(input({
      contextUsed: 960_000, contextMax: 1_000_000, lastCompactAt: NOW - T.overdueMs - 1,
    }), NOW).level).toBe('overdue');
  });

  it('stalled 가 rejected 를 이긴다 — 창이 찬 것이 가장 급하다', () => {
    const s = judgeCompactWatch(input({
      contextUsed: 995_000, contextMax: 1_000_000,
      compactSentAt: sent, lastCompactAt: undefined,
    }), NOW);
    expect(s.level).toBe('stalled');
  });

  it('서열은 stalled > rejected > overdue > ok', () => {
    expect(compactWatchRank('stalled')).toBeGreaterThan(compactWatchRank('rejected'));
    expect(compactWatchRank('rejected')).toBeGreaterThan(compactWatchRank('overdue'));
    expect(compactWatchRank('overdue')).toBeGreaterThan(compactWatchRank('ok'));
  });

  it('judgeAll 은 rejected 도 전선에 싣는다', () => {
    const out = judgeAll([input({
      contextUsed: 10_000, contextMax: 1_000_000,
      compactSentAt: sent, lastCompactAt: undefined,
    })], NOW);
    expect(out).toHaveLength(1);
    expect(out[0]!.level).toBe('rejected');
  });
});

describe('§5.26 (F)(a) overdue 의 분모 — CLI 가 말한 창이 먼저다', () => {
  const big = { contextMax: 1_000_000, contextUsed: 390_000 };

  it('창을 1M 로 넓힌 세션은 390K 에서 늦은 것이 아니다', () => {
    expect(judgeCompactWatch(input(big), NOW).level).toBe('overdue');
    expect(judgeCompactWatch(input({ ...big, autoCompactWindow: 1_000_000 }), NOW).level).toBe('ok');
  });

  it('창을 200K 로 좁힌 세션은 195K 에서 이미 늦었다', () => {
    expect(judgeCompactWatch(input({ ...big, contextUsed: 195_000 }), NOW).level).toBe('ok');
    expect(judgeCompactWatch(input({ ...big, contextUsed: 195_000, autoCompactWindow: 200_000 }), NOW).level).toBe('overdue');
  });

  it('자동 압축을 끈 세션에는 "안 돌았다"고 하지 않는다', () => {
    expect(judgeCompactWatch(input({ ...big, autoCompactOff: true }), NOW).level).toBe('ok');
  });
});
