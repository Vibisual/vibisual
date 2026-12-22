import { describe, expect, it } from 'vitest';
import { pointOnMemoLink, visibleMemoLinkAnchor } from './memoLinkGeometry.js';

const viewport = { left: 20, right: 220, top: 100, bottom: 180 };

describe('visibleMemoLinkAnchor', () => {
  it('첫 줄을 위로 스크롤해도 화면에 남은 다음 줄에 상자를 붙인다', () => {
    expect(visibleMemoLinkAnchor([
      { left: 30, right: 120, top: 60, bottom: 80 },
      { left: 30, right: 200, top: 110, bottom: 130 },
      { left: 30, right: 100, top: 130, bottom: 150 },
    ], viewport)).toEqual({ left: 30, top: 110, bottom: 130 });
  });

  it('일부만 보이는 줄은 입력칸의 보이는 부분에 붙인다', () => {
    expect(visibleMemoLinkAnchor([
      { left: 10, right: 100, top: 90, bottom: 110 },
    ], viewport)).toEqual({ left: 20, top: 100, bottom: 110 });
  });

  it('경계에만 닿거나 전부 가려진 줄에는 상자를 띄우지 않는다', () => {
    expect(visibleMemoLinkAnchor([
      { left: 30, right: 120, top: 80, bottom: 100 },
      { left: 30, right: 120, top: 180, bottom: 200 },
      { left: 220, right: 250, top: 120, bottom: 140 },
    ], viewport)).toBeNull();
    expect(visibleMemoLinkAnchor([], viewport)).toBeNull();
  });
});

describe('pointOnMemoLink', () => {
  // 두 줄 링크: 글자 상자 높이 16, 줄 높이 22 — 줄 사이 틈이 6px 다.
  const lines = [
    { left: 30, right: 200, top: 103, bottom: 119 },
    { left: 10, right: 80, top: 125, bottom: 141 },
  ];

  it('링크 글자 위를 누른 것만 링크로 본다', () => {
    expect(pointOnMemoLink(lines, 40, 110, 22)).toBe(true);
    expect(pointOnMemoLink(lines, 70, 133, 22)).toBe(true);
  });

  it('줄 사이 틈은 위아래로 편 줄 높이 안이면 그 줄이다', () => {
    expect(pointOnMemoLink(lines, 40, 121, 22)).toBe(true);
    expect(pointOnMemoLink(lines, 40, 121, 0)).toBe(false);
  });

  it('줄 끝 오른쪽·글 끝 뒤 빈 곳은 캐럿이 링크 끝에 서도 링크가 아니다', () => {
    expect(pointOnMemoLink(lines, 150, 133, 22)).toBe(false);
    expect(pointOnMemoLink(lines, 40, 160, 22)).toBe(false);
    expect(pointOnMemoLink(lines, 5, 110, 22)).toBe(false);
  });

  it('폭 없는 조각(줄바꿈 자리)은 건너뛴다', () => {
    expect(pointOnMemoLink([{ left: 30, right: 30, top: 100, bottom: 116 }], 30, 108, 22)).toBe(false);
    expect(pointOnMemoLink([], 30, 108, 22)).toBe(false);
  });
});
