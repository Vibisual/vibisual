/** §5.5 #17-20 — 프로젝트별 중단점. */
import { commitBreakpoints } from './storeRequests.js';
import type { DebugBreakpoint } from '@vibisual/shared';
import type { SetGraph, GetGraph } from './graphState.js';

export interface BreakpointSlice {
  /** §5.5 #17-20 ⑩ — 프로젝트별 중단점(서버 스냅샷이 진실). 세션이 없어도 존재해 편집창 gutter 는 이 값만 본다. */
  debugBreakpoints: Record<string, DebugBreakpoint[]>;
  /** 스냅샷에서 받은 중단점을 반영(별도 액션 — loadSnapshot 위치 인자 ❌). */
  applyDebugBreakpoints: (record: Record<string, DebugBreakpoint[]>) => void;
  /** 한 줄을 켜고 끈다. 화면에 먼저 반영하고 서버에 저장을 보낸다(스냅샷이 곧 덮어쓴다). */
  toggleBreakpoint: (projectName: string, file: string, line: number) => void;
  /** §5.5 #17-27 ⑨ — 한 파일에 찍힌 중단점을 모두 지운다(편집창 줄 번호 우클릭). */
  clearBreakpointsInFile: (projectName: string, file: string) => void;
}

export const createBreakpointSlice = (set: SetGraph, get: GetGraph): BreakpointSlice => ({
  // §5.5 #17-20 ⑩ 공통 디버그 층 — 중단점

  applyDebugBreakpoints: (record) => set((s) => {
    // 참조가 같으면 리렌더를 일으키지 않는다(대부분의 스냅샷에서 이 값은 안 바뀐다).
    const prev = s.debugBreakpoints;
    const prevKeys = Object.keys(prev);
    const nextKeys = Object.keys(record);
    if (prevKeys.length === nextKeys.length && prevKeys.every((k) => {
      const a = prev[k];
      const b = record[k];
      return !!a && !!b && a.length === b.length
        && a.every((bp, i) => bp.file === b[i]!.file && bp.line === b[i]!.line
          && bp.enabled === b[i]!.enabled && bp.verified === b[i]!.verified);
    })) {
      return s;
    }
    return { debugBreakpoints: record };
  }),

  toggleBreakpoint: (projectName, file, line) => {
    const current = get().debugBreakpoints[projectName] ?? [];
    const at = current.findIndex((bp) => bp.file === file && bp.line === line);
    const next = at >= 0
      ? current.filter((_, i) => i !== at)
      : [...current, { file, line, enabled: true }];
    commitBreakpoints(set, get, projectName, next);
  },

  // §5.5 #17-27 ⑨ — 편집창 줄 번호 우클릭의 "이 파일 중단점 모두 제거".
  // 저장·세션 주입은 toggleBreakpoint 와 **같은 함수**를 쓴다(경로가 둘이면 한쪽이 뒤처진다).
  clearBreakpointsInFile: (projectName, file) => {
    const current = get().debugBreakpoints[projectName] ?? [];
    const next = current.filter((bp) => bp.file !== file);
    if (next.length === current.length) return;
    commitBreakpoints(set, get, projectName, next);
  },
  debugBreakpoints: {},
});
