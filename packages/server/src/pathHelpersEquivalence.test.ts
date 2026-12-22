/** §9 — 스냅샷마다 노드 수의 몇 배로 불리는 경로 함수의 빠른 길. 짧은 경로를 전부 만들어 느린 정의와 대조한다. */
import { describe, expect, it } from 'vitest';
import { fileBaseName, normalizePathShape } from '@vibisual/shared';

const slowBaseName = (p: string): string => p.split(/[/\\]/).filter((s) => s !== '').at(-1) ?? '';
function slowShape(p: string): string {
  const body = p.replace(/[\\/]+/g, '/');
  const collapsed = /^[\\/]{2}/.test(p) ? `/${body}` : body;
  if (collapsed === '/' || collapsed === '//' || /^[A-Za-z]:\/$/.test(collapsed)) return collapsed;
  return collapsed.replace(/(.)\/+$/, '$1');
}

/** 구분자·드라이브·점·글자를 여섯 자리까지 늘어놓은 모든 경로. */
function* everyPath(depth: number, head = ''): Generator<string> {
  yield head;
  if (depth === 0) return;
  for (const piece of ['/', '\\', 'a', 'C:', '.']) yield* everyPath(depth - 1, head + piece);
}

describe('경로 함수 — 빠른 길과 느린 정의의 답이 같다', () => {
  it('파일 이름', () => {
    const wrong = [...everyPath(6)].filter((p) => fileBaseName(p) !== slowBaseName(p));
    expect(wrong).toEqual([]);
  });
  it('경로 모양', () => {
    const wrong = [...everyPath(6)].filter((p) => normalizePathShape(p) !== slowShape(p));
    expect(wrong).toEqual([]);
  });
});
