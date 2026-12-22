import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { XYPosition } from '@xyflow/react';

import { isTypingKeyEvent } from '../components/BubbleMap/canvasBareKey.js';
import { isAgentAlive, showCanvasOp, type CanvasScreen } from '../components/BubbleMap/canvasHistoryScreen.js';
import { draggedIds, moveOrigin, movesBetween, movesSince, type MoveOrigin } from '../components/BubbleMap/canvasMoveHistory.js';
import { canvasHistory, type HistoryDirection, type StepResult } from '../stores/canvasHistory.js';
import { performOp, type CanvasWorld } from '../stores/canvasHistoryOps.js';
import { useGraphStore } from '../stores/graphStore.js';
import { requestJson } from '../utils/apiRequest.js';
import { keySurface } from './keySurface.js';
import { isInvokedByName, useCommand } from './useCommand.js';

/** §5.4 #44 — 캔버스 실행 취소의 키·기록·알림. 목록은 `canvasHistory`, 반대 요청은 `canvasHistoryOps`, 화면은 `canvasHistoryScreen`. */

export interface CanvasHistoryHost extends CanvasScreen {
  /** 자리를 적어도 되는 화면인가 — 휴지통·묶음 안은 임시 나열이다. */
  readonly recordable: boolean;
  /** 캔버스가 창에 덮여 있으면 끈다 — 안 보이는 곳을 되돌리지 않는다. */
  readonly enabled: boolean;
  readonly onToast: (msg: string, kind: 'success' | 'error') => void;
}

export interface CanvasMoveRecorder {
  readonly dragStarted: () => void;
  readonly dragStopped: (node: { id: string }, dragged: readonly { id: string }[] | undefined, ...groups: (ReadonlyMap<string, unknown> | undefined)[]) => void;
  readonly tidied: (from: ReadonlyMap<string, XYPosition>, to: ReadonlyMap<string, XYPosition>) => void;
}

/** 한 걸음의 결과를 한 줄로 — 무엇을 되돌렸는지 늘 이름을 대고, 건너뛴 것이 있으면 덧붙인다. */
export function historyMessage(result: StepResult, t: TFunction): { msg: string; kind: 'success' | 'error' } {
  const what = t(`canvas.history.what.${result.kind}`);
  if (result.reason) return { msg: t(`common.requestFailed.${result.reason}`), kind: 'error' };
  if (result.done.length === 0) return { msg: t('canvas.history.gone', { what }), kind: 'error' };
  const done = t(result.direction === 'undo' ? 'canvas.history.undone' : 'canvas.history.redone', { what });
  return { msg: result.gone > 0 ? `${done} · ${t('canvas.history.skipped', { count: result.gone })}` : done, kind: 'success' };
}

/** 이 키가 캔버스의 것인가 — 글 쓰는 자리·앱 안 창·IDE·열린 대화 상자는 제 실행 취소를 쓴다. 이름으로 부른 것은 가리지 않는다. */
export function isCanvasHistoryKey(e: KeyboardEvent): boolean {
  if (isInvokedByName(e)) return true;
  if (isTypingKeyEvent(e) || keySurface(e.target) !== 'page') return false;
  return !(e.target as { closest?: (selector: string) => unknown } | null)?.closest?.('[role="dialog"]');
}

export function useCanvasHistory(host: CanvasHistoryHost): CanvasMoveRecorder {
  const { t } = useTranslation();
  // 요청이 다녀오는 사이 화면(폴더·탭)이 바뀔 수 있다 — 답이 왔을 때의 화면에 놓는다.
  const latest = useRef(host);
  latest.current = host;
  const origin = useRef<MoveOrigin | null>(null);
  const running = useRef(0);

  // 끌던 버블이 도중에 사라지면 놓았다는 알림이 오지 않는다 — 손을 뗀 다음 프레임에 풀지 않으면 실행 취소 키가 계속 먹힌다.
  useEffect(() => {
    const release = (e: PointerEvent): void => { if (e.isPrimary) requestAnimationFrame(() => { origin.current = null; }); };
    window.addEventListener('pointerup', release, true);
    return () => window.removeEventListener('pointerup', release, true);
  }, []);

  const world = useMemo<CanvasWorld>(() => ({
    box: (id) => useGraphStore.getState().commentBoxes.find((b) => b.id === id),
    edge: (id) => useGraphStore.getState().taskEdges[id],
    agentAlive: isAgentAlive,
    bubbleAlive: (id, view) => (view === latest.current.viewKey
      ? latest.current.flowNodesRef.current.some((n) => n.id === id)
      : useGraphStore.getState().nodeMap[id]?.trashed !== true),
    request: requestJson,
  }), []);

  const step = useCallback((direction: HistoryDirection, e: KeyboardEvent): boolean => {
    if (!isCanvasHistoryKey(e)) return false;
    const project = useGraphStore.getState().activeProject;
    if (!project) return false;
    // 끄는 중에 자리를 바꾸면 손과 어긋난다. 누르고 있는 자동 반복은 앞 걸음이 끝난 뒤의 것만 받는다.
    if (origin.current || (e.repeat && running.current > 0)) return true;
    const { onToast } = latest.current;
    if (canvasHistory.depth(project)[direction] === 0) {
      if (!e.repeat) onToast(t(direction === 'undo' ? 'canvas.history.nothingToUndo' : 'canvas.history.nothingToRedo'), 'success');
      return true;
    }
    running.current += 1;
    void canvasHistory.step(project, direction, async (op) => {
      const outcome = await performOp(op, world);
      if (outcome.done) await showCanvasOp(outcome.done, latest);
      return outcome;
    }).then((result) => {
      if (!result) return;
      const { msg, kind } = historyMessage(result, t);
      latest.current.onToast(msg, kind);
    }).finally(() => { running.current -= 1; });
    return true;
  }, [t, world]);

  useCommand('canvas.undo', (e) => step('undo', e), { enabled: host.enabled });
  useCommand('canvas.redo', (e) => step('redo', e), { enabled: host.enabled });
  useCommand('canvas.redoAlt', (e) => step('redo', e), { enabled: host.enabled });

  return useMemo<CanvasMoveRecorder>(() => ({
    dragStarted: () => {
      const { viewKey, recordable, flowNodesRef } = latest.current;
      const { activeProject, commentBoxes } = useGraphStore.getState();
      origin.current = recordable && viewKey && activeProject ? moveOrigin(activeProject, viewKey, flowNodesRef.current, commentBoxes) : null;
    },
    dragStopped: (node, dragged, ...groups) => {
      const start = origin.current;
      origin.current = null;
      if (!start) return;
      const ids = draggedIds(node, dragged, ...groups);
      // 놓는 순간의 바운드 클램프·동반 이동까지 화면에 들어간 다음 프레임의 자리를 적는다.
      requestAnimationFrame(() => {
        const moves = movesSince(start, ids, latest.current.flowNodesRef.current, useGraphStore.getState().commentBoxes);
        canvasHistory.record(start.project, 'move', [{ kind: 'move', view: start.view, moves }]);
      });
    },
    tidied: (from, to) => {
      const { viewKey, recordable } = latest.current;
      if (!recordable || !viewKey) return;
      canvasHistory.record(useGraphStore.getState().activeProject, 'tidy', [{ kind: 'move', view: viewKey, moves: movesBetween(from, to) }]);
    },
  }), []);
}
