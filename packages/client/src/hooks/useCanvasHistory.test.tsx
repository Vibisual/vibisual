import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { Node, XYPosition } from '@xyflow/react';
import type { BubbleData } from '@vibisual/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { canvasViewKey, CanvasViewMemory } from '../components/BubbleMap/canvasViewMemory.js';
import { runBubbleDelete } from '../components/BubbleMap/bubbleDeleteAction.js';
import { canvasHistory } from '../stores/canvasHistory.js';
import { FakeCanvasServer } from '../stores/canvasHistoryFixture.js';
import { useGraphStore } from '../stores/graphStore.js';
import { notePressed } from './keySurface.js';
import { useCanvasHistory, type CanvasHistoryHost, type CanvasMoveRecorder } from './useCanvasHistory.js';
import { __resetCommandRegistry, runCommand } from './useCommand.js';

const { translate } = vi.hoisted(() => ({
  translate: (key: string, vars?: Record<string, unknown>): string => (vars ? `${key} ${JSON.stringify(vars)}` : key),
}));
vi.mock('react-i18next', async (load) => ({ ...await load<object>(), useTranslation: () => ({ t: translate }) }));

/** §5.4 #44 — 끌기·지우기·키가 기록·서버·화면을 끝까지 지나는가. */

class FakeElement {
  isContentEditable = false;
  isConnected = true;
  parentElement: FakeElement | null = null;
  constructor(readonly marks: readonly string[] = [], readonly tagName = 'DIV') {}
  closest(selector: string): object | null { return this.marks.some((m) => selector.includes(m)) ? {} : null; }
}
const body = new FakeElement();

const MAIN = canvasViewKey('P', null, null)!;
const FOLDER = canvasViewKey('P', 'folder', null)!;
let projectSerial = 0;
let project = '';
let server: FakeCanvasServer;
let screen: ReturnType<typeof makeScreen>;
let recorder: CanvasMoveRecorder;
let renderer: ReactTestRenderer;
let keydown: ((e: KeyboardEvent) => void) | null = null;
let pointerup: ((e: { isPrimary: boolean }) => void) | null = null;
const frames: (() => void)[] = [];

const node = (id: string, x: number, y: number): Node => ({ id, type: 'bubble', position: { x, y }, data: {} });

function makeScreen() {
  const toasts: string[] = [];
  const calls: string[] = [];
  const flowNodesRef = { current: [] as Node[] };
  const host: CanvasHistoryHost = {
    viewKey: MAIN,
    recordable: true,
    enabled: true,
    viewMemory: new CanvasViewMemory(new Map([[FOLDER, { viewport: { x: 0, y: 0, zoom: 1 }, positions: new Map([['inner', { x: 0, y: 0 }], ['innerFile', { x: 5, y: 0 }]]) }]])),
    flowNodesRef,
    positionsRef: { current: new Map<string, XYPosition>() },
    satInfosRef: { current: [{ parentId: 'a1', bubble: { id: 'file' } }, { parentId: 'inner', bubble: { id: 'innerFile' } }] },
    setFlowNodes: (next) => { flowNodesRef.current = typeof next === 'function' ? next(flowNodesRef.current) : next; },
    cancelTidy: () => { calls.push('cancelTidy'); },
    onSatelliteDrag: (id) => { calls.push(`hold ${id}`); },
    onSatelliteDragStop: (id, opts) => { calls.push(`release ${id} ${opts?.keepDistance === true}`); },
    wake: () => { calls.push('wake'); },
    onMoved: () => { calls.push('moved'); },
    onToast: (msg, kind) => { toasts.push(`${kind} ${msg}`); },
  };
  return { host, toasts, calls, flowNodesRef, at: (id: string) => flowNodesRef.current.find((n) => n.id === id)?.position };
}

/** 서버 스냅샷이 오는 것처럼 화면 사본을 맞춘다. */
function snapshot(): void {
  const nodeMap = Object.fromEntries([...server.agents].map(([id, trashed]) => [id, { id, label: id, bubbleType: 'agent', customCreated: true, trashed } as unknown as BubbleData]));
  useGraphStore.setState({ nodeMap, commentBoxes: [...server.boxes.values()], taskEdges: Object.fromEntries(server.edges) });
}

function render(host: Partial<CanvasHistoryHost> = {}): void {
  Object.assign(screen.host, host);
  const props = { ...screen.host };
  function Probe({ h }: { h: CanvasHistoryHost }): null { recorder = useCanvasHistory(h); return null; }
  act(() => { if (renderer) renderer.update(createElement(Probe, { h: props })); else renderer = create(createElement(Probe, { h: props })); });
}

/** 한 바퀴 — `setTimeout(0)` 은 Windows 에서 15ms 라 시험이 초 단위로 늘어진다. */
const tick = (): Promise<void> => new Promise((resolve) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); resolve(); };
  port2.postMessage(0);
});

/** 프레임·요청·스냅샷이 다 지나갈 때까지. */
async function settle(): Promise<void> {
  for (let i = 0; i < 30; i += 1) {
    await tick();
    for (const frame of frames.splice(0)) frame();
  }
}

/** 손으로 끈다 — 화면·서버가 함께 새 자리를 갖는다. */
function drag(id: string, to: XYPosition, mates: Record<string, XYPosition> = {}): void {
  recorder.dragStarted();
  const all = new Map([[id, to], ...Object.entries(mates)]);
  screen.flowNodesRef.current = screen.flowNodesRef.current.map((n) => ({ ...n, position: all.get(n.id) ?? n.position }));
  for (const [key, at] of all) if (server.bubbles.has(key)) server.bubbles.set(key, at);
  recorder.dragStopped({ id }, [{ id }, ...Object.keys(mates).map((mate) => ({ id: mate }))]);
}

const press = (mark: string | null, init: Partial<KeyboardEvent> = {}): boolean => {
  let prevented = false;
  keydown?.({
    type: 'keydown', code: 'KeyZ', key: 'z', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, repeat: false, isComposing: false, keyCode: 90,
    target: mark === null ? body : new FakeElement([mark], mark === 'TEXTAREA' ? 'TEXTAREA' : 'DIV'),
    preventDefault: () => { prevented = true; }, stopPropagation: () => {}, stopImmediatePropagation: () => {}, ...init,
  } as unknown as KeyboardEvent);
  return prevented;
};

beforeEach(() => {
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('document', { body, documentElement: new FakeElement() });
  const listen = (type: string, fn: never): void => { if (type === 'keydown') keydown = fn; else if (type === 'pointerup') pointerup = fn; };
  vi.stubGlobal('window', { addEventListener: listen, removeEventListener: () => {} });
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => frames.push(fn));
  server = new FakeCanvasServer();
  vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
    const res = await server.fetch(url, init);
    void tick().then(snapshot);
    return res;
  });
  project = `P${projectSerial += 1}`;
  useGraphStore.setState({ activeProject: project, nodeMap: {}, commentBoxes: [], taskEdges: {}, satellites: {}, selectedCommentBoxId: null, selectedTaskEdgeId: null, selectedNodeId: null });
  screen = makeScreen();
  screen.flowNodesRef.current = [node('a1', 0, 0), node('file', 30, 0), node('b', 100, 0)];
  for (const n of screen.flowNodesRef.current) server.bubbles.set(n.id, n.position);
  notePressed(body);
  render();
});

afterEach(() => {
  act(() => renderer.unmount());
  renderer = undefined as unknown as ReactTestRenderer;
  __resetCommandRegistry();
  frames.length = 0;
  vi.unstubAllGlobals();
});

describe('끌기', () => {
  it('한 번 끈 것이 기록 하나고, 취소하면 서버와 화면이 함께 돌아오며 위성이 따라온다', async () => {
    drag('a1', { x: 50, y: 40 }, { b: { x: 150, y: 40 } });
    screen.flowNodesRef.current = screen.flowNodesRef.current.map((n) => (n.id === 'file' ? { ...n, position: { x: 80, y: 40 } } : n));
    await settle();
    expect(canvasHistory.depth(project)).toEqual({ undo: 1, redo: 0 });

    expect(press(null)).toBe(true);
    await settle();
    expect([server.bubbles.get('a1'), server.bubbles.get('b')]).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    expect([screen.at('a1'), screen.at('b'), screen.at('file')]).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 30, y: 0 }]);
    expect(screen.host.positionsRef.current.get('a1')).toEqual({ x: 0, y: 0 });
    // 부모를 다 쥔 뒤에 놓아야 위성 궤도가 새 자리에서 잡힌다.
    const lastHold = screen.calls.map((c) => c.startsWith('hold')).lastIndexOf(true);
    expect(screen.calls.findIndex((c) => c.startsWith('release'))).toBeGreaterThan(lastHold);
    expect(screen.calls).toContain('release file true');
    expect(screen.calls.slice(-2)).toEqual(['wake', 'moved']);
    expect(screen.toasts).toEqual(['success canvas.history.undone {"what":"canvas.history.what.move"}']);

    press(null, { shiftKey: true });
    await settle();
    expect(server.bubbles.get('a1')).toEqual({ x: 50, y: 40 });
    expect(screen.at('file')).toEqual({ x: 80, y: 40 });
    expect(screen.toasts.at(-1)).toContain('canvas.history.redone');
  });

  it('제자리에 놓은 것과 휴지통·묶음 안에서 옮긴 것은 적지 않는다', async () => {
    drag('a1', { x: 0.2, y: 0 });
    render({ recordable: false });
    drag('b', { x: 500, y: 0 });
    recorder.tidied(new Map([['a1', { x: 0, y: 0 }]]), new Map([['a1', { x: 9, y: 9 }]]));
    await settle();
    expect(canvasHistory.depth(project).undo).toBe(0);
  });

  it('메모 상자를 옮긴 것도 되돌린다', async () => {
    const box = server.addBox({ projectName: project });
    snapshot();
    recorder.dragStarted();
    server.boxes.set(box.id, { ...box, x: 40, y: 40 });
    snapshot();
    recorder.dragStopped({ id: box.id }, undefined, undefined, new Map([[box.id, {}], ['b', {}]]));
    await settle();
    press(null);
    await settle();
    expect(server.boxes.get(box.id)).toMatchObject({ x: 0, y: 0 });
    expect(useGraphStore.getState().commentBoxes[0]).toMatchObject({ x: 0, y: 0 });
  });

  it('다른 화면에서 옮긴 것을 되돌리면 그 화면의 기억된 배치를 고친다', async () => {
    render({ viewKey: FOLDER });
    screen.flowNodesRef.current = [node('inner', 0, 0), node('innerFile', 5, 0)];
    server.bubbles.set('inner', { x: 0, y: 0 });
    drag('inner', { x: 60, y: 0 });
    await settle();
    screen.host.viewMemory.patchPositions(FOLDER, () => new Map([['inner', { x: 60, y: 0 }], ['innerFile', { x: 65, y: 0 }]]));
    render({ viewKey: MAIN });
    screen.flowNodesRef.current = [node('a1', 0, 0)];
    press(null);
    await settle();
    expect(server.bubbles.get('inner')).toEqual({ x: 0, y: 0 });
    expect((screen.host.viewMemory as CanvasViewMemory).read(FOLDER)?.positions).toEqual(new Map([['inner', { x: 0, y: 0 }], ['innerFile', { x: 5, y: 0 }]]));
    expect(screen.at('a1')).toEqual({ x: 0, y: 0 });
  });

  it('정리는 기록 하나로 적힌다', async () => {
    recorder.tidied(new Map([['a1', { x: 0, y: 0 }], ['b', { x: 100, y: 0 }]]), new Map([['a1', { x: 7, y: 7 }], ['b', { x: 70, y: 7 }]]));
    press(null);
    await settle();
    expect(screen.toasts).toEqual(['success canvas.history.undone {"what":"canvas.history.what.tidy"}']);
    expect(canvasHistory.depth(project)).toEqual({ undo: 0, redo: 1 });
  });

  it('끄는 중에 누른 키는 삼키고 아무것도 되돌리지 않는다', async () => {
    drag('a1', { x: 50, y: 0 });
    await settle();
    recorder.dragStarted();
    expect(press(null)).toBe(true);
    await settle();
    expect(server.bubbles.get('a1')).toEqual({ x: 50, y: 0 });
  });

  it('끌던 버블이 사라져 놓았다는 알림이 안 와도, 손을 떼면 키가 다시 듣는다', async () => {
    drag('a1', { x: 50, y: 0 });
    await settle();
    recorder.dragStarted();
    pointerup?.({ isPrimary: true });
    await settle();
    press(null);
    await settle();
    expect(server.bubbles.get('a1')).toEqual({ x: 0, y: 0 });
  });
});

describe('만들기와 지우기 — 스토어의 창구가 스스로 적는다', () => {
  it('메모 상자를 만들고 지운 것을 끝까지 되돌렸다가 다시 실행한다', async () => {
    const { createCommentBox, deleteCommentBox, updateCommentBox } = useGraphStore.getState();
    const box = (await createCommentBox({ projectName: project, x: 1, y: 2, width: 200, height: 100, text: '' } as never))!;
    await updateCommentBox(box.id, { text: '고친 글' });
    await deleteCommentBox(box.id);
    await settle();
    expect(canvasHistory.depth(project).undo).toBe(2);
    press(null);
    await settle();
    expect(useGraphStore.getState().commentBoxes).toMatchObject([{ text: '고친 글', x: 1, y: 2 }]);
    press(null);
    await settle();
    expect(server.boxes.size).toBe(0);
    press(null, { shiftKey: true });
    press(null, { shiftKey: true });
    await settle();
    expect(server.boxes.size).toBe(0);
    expect(screen.toasts.filter((m) => m.startsWith('error'))).toEqual([]);
  });

  it('태스크 엣지를 만들고 지운 것을 되돌린다', async () => {
    server.agents.set('a1', false);
    server.agents.set('b', false);
    snapshot();
    useGraphStore.getState().createTaskEdge('a1', 'b', '검토해줘', 'auto', null, { commandMode: 'shared' });
    await settle();
    const id = [...server.edges.keys()][0]!;
    useGraphStore.getState().deleteTaskEdge(id);
    await settle();
    expect(server.edges.size).toBe(0);
    press(null);
    await settle();
    expect([...server.edges.values()]).toMatchObject([{ command: '검토해줘', forwardMode: 'auto', commandMode: 'shared' }]);
    press(null);
    await settle();
    expect(server.edges.size).toBe(0);
  });

  it('서버가 거절한 지우기는 적히지 않는다', async () => {
    useGraphStore.getState().deleteTaskEdge('tedge-ghost');
    await useGraphStore.getState().deleteCommentBox('comment-ghost');
    await settle();
    expect(canvasHistory.depth(project).undo).toBe(0);
  });

  it('지운 에이전트를 되살리고, 이어서 그 에이전트에 걸린 엣지까지 되살린다', async () => {
    server.agents.set('a1', false);
    server.agents.set('b', false);
    const edge = server.addEdge({ sourceAgentId: 'a1', targetAgentId: 'b' });
    snapshot();
    useGraphStore.getState().deleteTaskEdge(edge.id);
    runBubbleDelete('a1', 'a1', { kind: 'trash', pinned: false }, { requestTrashPurge: () => {}, requestWorktreeDelete: () => {}, selectNode: () => {}, activeProject: project });
    await settle();
    expect(server.agents.get('a1')).toBe(true);
    press(null);
    press(null);
    await settle();
    expect(server.agents.get('a1')).toBe(false);
    expect(server.edges.size).toBe(1);
    // 돌아온 버블이 어느 상자 안인지 다시 센다.
    expect(screen.calls).toContain('moved');
  });
});

describe('알림', () => {
  it('없어진 것은 건너뛰었다고, 닿지 못하면 이유를, 빈 목록이면 없다고 말한다', async () => {
    press(null);
    expect(screen.toasts).toEqual(['success canvas.history.nothingToUndo']);
    drag('a1', { x: 50, y: 0 }, { b: { x: 150, y: 0 } });
    await settle();
    server.down = 0;
    press(null);
    await settle();
    expect(screen.toasts.at(-1)).toBe('error common.requestFailed.offline');
    server.down = null;
    screen.flowNodesRef.current = screen.flowNodesRef.current.filter((n) => n.id !== 'b');
    press(null);
    await settle();
    expect(screen.toasts.at(-1)).toBe('success canvas.history.undone {"what":"canvas.history.what.move"} · canvas.history.skipped {"count":1}');
    screen.flowNodesRef.current = [];
    press(null, { shiftKey: true });
    await settle();
    expect(screen.toasts.at(-1)).toBe('error canvas.history.gone {"what":"canvas.history.what.move"}');
  });
});

describe('키가 울리는 자리', () => {
  beforeEach(async () => {
    drag('a1', { x: 50, y: 0 });
    await settle();
  });

  it.each(['TEXTAREA', '[data-app-window]', '[data-ide-overlay]', '[data-shortcut-scope="dialog"]', '[role="dialog"]', '[data-capture-control="on"]'])('%s 안의 실행 취소는 건드리지 않는다', async (mark) => {
    expect(press(mark)).toBe(false);
    await settle();
    expect(canvasHistory.depth(project).undo).toBe(1);
  });

  it('초점이 없어도 앱 안 창이나 IDE 를 쓰던 중이면 넘긴다', async () => {
    for (const mark of ['[data-app-window]', '[data-ide-overlay]']) {
      notePressed(new FakeElement([mark]));
      expect(press(null)).toBe(false);
    }
    await settle();
    expect(canvasHistory.depth(project).undo).toBe(1);
  });

  it('캔버스가 창에 덮여 있으면 받지 않는다', () => {
    render({ enabled: false });
    expect(press(null)).toBe(false);
    expect(runCommand('canvas.undo')).toBe(false);
  });

  it('mac 의 Command 로도 울리고, 다시 실행은 두 가지 키를 받는다', async () => {
    expect(press(null, { ctrlKey: false, metaKey: true })).toBe(true);
    await settle();
    expect(canvasHistory.depth(project)).toEqual({ undo: 0, redo: 1 });
    expect(press(null, { code: 'KeyY', key: 'y' })).toBe(true);
    await settle();
    expect(canvasHistory.depth(project)).toEqual({ undo: 1, redo: 0 });
  });

  it('명령 찾기에서 이름으로 부르면 어디서 열었든 되돌린다', async () => {
    notePressed(new FakeElement(['[data-ide-overlay]']));
    expect(runCommand('canvas.undo')).toBe(true);
    await settle();
    expect(server.bubbles.get('a1')).toEqual({ x: 0, y: 0 });
  });
});
