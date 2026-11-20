/**
 * §5.5 #17-9 ⑲(d) — 입력창 위 상태 줄은 끝난 최신 턴에 셸이 실제로 있을 때만 「백그라운드 실행 중」을 적는다.
 * ⑰(c-1) 이 걷은 띠는 턴이 도는 중에도 "답은 이미 나왔다"고 단정했다 — 같은 실수를 고정해 막는다.
 */
import { describe, it, expect } from 'vitest';
import { statusRowBackgroundShells, type StatusRowBackgroundFacts } from './statusRowBackground.js';

const base: StatusRowBackgroundFacts = { executing: false, error: false, stopped: false, latest: true, shellCount: 2 };

describe('statusRowBackgroundShells', () => {
  it('끝난 최신 턴 + 셸이 있으면 그 수를 적는다', () => {
    expect(statusRowBackgroundShells(base)).toBe(2);
  });

  it('턴이 도는 중이면 끼지 않는다 — 판정하지 않은 "끝남"을 말하지 않는다', () => {
    expect(statusRowBackgroundShells({ ...base, executing: true })).toBe(0);
  });

  it('실패·중지 사유가 이긴다', () => {
    expect(statusRowBackgroundShells({ ...base, error: true })).toBe(0);
    expect(statusRowBackgroundShells({ ...base, stopped: true })).toBe(0);
  });

  it('지난 턴을 보는 동안은 그 턴의 결과를 그대로 둔다', () => {
    expect(statusRowBackgroundShells({ ...base, latest: false })).toBe(0);
  });

  it('셸이 없으면 종전 「✓ 완료」 그대로', () => {
    expect(statusRowBackgroundShells({ ...base, shellCount: 0 })).toBe(0);
  });
});
