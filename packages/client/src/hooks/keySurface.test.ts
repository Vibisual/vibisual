import { afterEach, describe, expect, it, vi } from 'vitest';
import { keySurface, notePressed, surfaceOf } from './keySurface.js';

/** 조상 표식만 흉내 낸 요소. */
const inside = (...marks: string[]) => ({ closest: (selector: string) => (marks.includes(selector) ? {} : null) });
const STUDIO = inside('[data-app-window]');
const IDE = inside('[data-ide-overlay]');
const CANVAS = inside();

afterEach(() => { notePressed(CANVAS); vi.unstubAllGlobals(); });

describe('키가 난 자리 (§5.4 #43 (I))', () => {
  it('앱 안 창·IDE·그 밖을 가른다 — 파일 창처럼 둘 다면 앱 안 창이다', () => {
    expect(surfaceOf(STUDIO)).toBe('app-window');
    expect(surfaceOf(IDE)).toBe('ide');
    expect(surfaceOf(inside('[data-app-window]', '[data-ide-overlay]'))).toBe('app-window');
    expect(surfaceOf(CANVAS)).toBe('page');
    expect(surfaceOf(null)).toBe('page');
  });

  it('초점이 문서 몸에 있으면 마지막으로 누른 자리가 정한다', () => {
    const body = inside();
    vi.stubGlobal('document', { body, documentElement: inside() });
    notePressed(STUDIO);
    expect(keySurface(body)).toBe('app-window');
    expect(keySurface(null)).toBe('app-window');
    // 초점이 있는 요소는 누른 자리와 무관하게 제 자리다.
    expect(keySurface(IDE)).toBe('ide');
    notePressed(CANVAS);
    expect(keySurface(body)).toBe('page');
  });
});
