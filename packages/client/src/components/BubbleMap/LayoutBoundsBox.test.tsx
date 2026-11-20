import type { ReactNode } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LayoutBoundsBox } from './LayoutBoundsBox.js';

const graph = vi.hoisted(() => ({
  activeProject: 'Project',
  layoutBoundsByProject: { Project: { hw: 600, hh: 500 }, Other: { hw: 900, hh: 700 } },
  setLayoutBoundsSize: vi.fn(),
  flushLayoutBoundsSize: vi.fn(),
}));

vi.mock('../../stores/graphStore.js', () => ({
  useGraphStore: Object.assign((select: (state: typeof graph) => unknown) => select(graph), { getState: () => graph }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@xyflow/react', () => ({
  ViewportPortal: ({ children }: { children: ReactNode }) => <>{children}</>,
  useReactFlow: () => ({ screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x: x / 2, y: y / 2 }) }),
}));

let view: ReactTestRenderer | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  graph.activeProject = 'Project';
  vi.stubGlobal('window', new EventTarget());
});
afterEach(() => {
  act(() => view?.unmount());
  view = undefined;
  vi.unstubAllGlobals();
});

function mountBox(resizable: boolean): ReactTestRenderer {
  act(() => { view = create(<LayoutBoundsBox resizable={resizable} />); });
  return view!;
}

function resizeHandles(box: ReactTestRenderer): ReactTestInstance[] {
  return box.root.findAllByType('div').filter(({ props }) => typeof props.onPointerDown === 'function');
}

function pressHandle(handle: ReactTestInstance, pointerType: 'touch' | 'mouse', pointerId: number, button = 0) {
  const event = {
    pointerType,
    pointerId,
    button,
    clientX: 100,
    clientY: 100,
    stopPropagation: vi.fn(),
    preventDefault: vi.fn(),
    currentTarget: { setPointerCapture: vi.fn() },
  };
  act(() => handle.props.onPointerDown(event));
  return event;
}

function dispatchPointer(
  type: 'pointermove' | 'pointerup' | 'pointercancel' | 'lostpointercapture',
  pointerId: number,
  clientX = 140,
  clientY = 160,
  buttons = type === 'pointermove' ? 1 : 0,
): void {
  act(() => { window.dispatchEvent(Object.assign(new Event(type), { pointerId, clientX, clientY, buttons, button: 0 })); });
}

describe('canvas bounds resize', () => {
  it('shows the saved boundary on mobile with no controls intercepting canvas gestures', () => {
    const box = mountBox(false);
    const boundary = box.root.findAllByType('div')[0]!;
    expect(boundary.props.className).toContain('pointer-events-none');
    expect(boundary.props.style).toMatchObject({ width: 1200, height: 1000 });
    expect(box.root.findAllByType('span').map((label) => label.children.join(''))).toEqual([
      'canvas.bounds.label', '1200 × 1000',
    ]);
    expect(resizeHandles(box)).toHaveLength(0);

    dispatchPointer('pointermove', 1);
    dispatchPointer('pointerup', 1);
    expect(graph.setLayoutBoundsSize).not.toHaveBeenCalled();
    expect(graph.flushLayoutBoundsSize).not.toHaveBeenCalled();
  });

  it('lets touch gestures pass through a desktop resize handle', () => {
    const box = mountBox(true);
    const touch = pressHandle(resizeHandles(box)[0]!, 'touch', 1);
    dispatchPointer('pointermove', 1);
    dispatchPointer('pointerup', 1);

    expect(touch.stopPropagation).not.toHaveBeenCalled();
    expect(touch.preventDefault).not.toHaveBeenCalled();
    expect(touch.currentTarget.setPointerCapture).not.toHaveBeenCalled();
    expect(graph.setLayoutBoundsSize).not.toHaveBeenCalled();
    expect(graph.flushLayoutBoundsSize).not.toHaveBeenCalled();
  });

  it('resizes both axes from a desktop corner and saves on release of the original pointer', () => {
    const box = mountBox(true);
    const handles = resizeHandles(box);
    expect(handles).toHaveLength(8);
    const mouse = pressHandle(handles.at(-1)!, 'mouse', 1);
    expect(mouse.currentTarget.setPointerCapture).toHaveBeenCalledWith(1);

    dispatchPointer('pointermove', 2);
    dispatchPointer('pointerup', 2);
    expect(graph.setLayoutBoundsSize).not.toHaveBeenCalled();
    expect(graph.flushLayoutBoundsSize).not.toHaveBeenCalled();

    dispatchPointer('pointermove', 1);
    expect(graph.setLayoutBoundsSize).toHaveBeenCalledWith('Project', 620, 530);
    expect(graph.flushLayoutBoundsSize).not.toHaveBeenCalled();
    dispatchPointer('pointerup', 1, 160, 140);
    expect(graph.setLayoutBoundsSize).toHaveBeenLastCalledWith('Project', 630, 520);
    expect(graph.flushLayoutBoundsSize).toHaveBeenCalledTimes(1);
    expect(graph.flushLayoutBoundsSize).toHaveBeenCalledWith('Project');
  });

  it('leaves secondary mouse buttons available without starting a resize', () => {
    const box = mountBox(true);
    const rightClick = pressHandle(resizeHandles(box)[0]!, 'mouse', 1, 2);
    dispatchPointer('pointermove', 1, 140, 160, 2);
    dispatchPointer('pointerup', 1);

    expect(rightClick.preventDefault).not.toHaveBeenCalled();
    expect(rightClick.currentTarget.setPointerCapture).not.toHaveBeenCalled();
    expect(graph.setLayoutBoundsSize).not.toHaveBeenCalled();
    expect(graph.flushLayoutBoundsSize).not.toHaveBeenCalled();
  });

  it('stops resizing when the primary button was released outside the window', () => {
    const box = mountBox(true);
    pressHandle(resizeHandles(box).at(-1)!, 'mouse', 1);
    dispatchPointer('pointermove', 1);

    dispatchPointer('pointermove', 1, 220, 200, 0);
    dispatchPointer('pointerup', 1, 220, 200);

    expect(graph.setLayoutBoundsSize).toHaveBeenCalledTimes(1);
    expect(graph.flushLayoutBoundsSize).toHaveBeenCalledTimes(1);
    expect(graph.flushLayoutBoundsSize).toHaveBeenCalledWith('Project');
  });

  it.each(['blur', 'lostpointercapture', 'pointercancel'] as const)(
    'keeps the last applied size when a resize ends on %s',
    (end) => {
      const box = mountBox(true);
      pressHandle(resizeHandles(box).at(-1)!, 'mouse', 1);
      dispatchPointer('pointermove', 1);

      if (end === 'blur') act(() => { window.dispatchEvent(new Event('blur')); });
      else dispatchPointer(end, 1, 220, 200);
      dispatchPointer('pointermove', 1, 260, 260);

      expect(graph.setLayoutBoundsSize).toHaveBeenCalledTimes(1);
      expect(graph.flushLayoutBoundsSize).toHaveBeenCalledExactlyOnceWith('Project');
    },
  );

  it('ends a resize on the original project when the selected tab changes', () => {
    const box = mountBox(true);
    pressHandle(resizeHandles(box).at(-1)!, 'mouse', 1);
    dispatchPointer('pointermove', 1);

    graph.activeProject = 'Other';
    act(() => box.update(<LayoutBoundsBox resizable />));
    dispatchPointer('pointermove', 1, 220, 200);
    dispatchPointer('pointerup', 1, 220, 200);

    expect(graph.setLayoutBoundsSize).toHaveBeenCalledExactlyOnceWith('Project', 620, 530);
    expect(graph.flushLayoutBoundsSize).toHaveBeenCalledExactlyOnceWith('Project');
  });

  it('ends a desktop drag when the viewport switches to mobile', () => {
    const box = mountBox(true);
    pressHandle(resizeHandles(box)[0]!, 'mouse', 1);
    dispatchPointer('pointermove', 1);
    act(() => box.update(<LayoutBoundsBox resizable={false} />));

    dispatchPointer('pointermove', 1);
    dispatchPointer('pointerup', 1);
    expect(resizeHandles(box)).toHaveLength(0);
    expect(graph.setLayoutBoundsSize).toHaveBeenCalledTimes(1);
    expect(graph.flushLayoutBoundsSize).toHaveBeenCalledTimes(1);

    act(() => box.update(<LayoutBoundsBox resizable />));
    expect(resizeHandles(box)).toHaveLength(8);
  });
});
