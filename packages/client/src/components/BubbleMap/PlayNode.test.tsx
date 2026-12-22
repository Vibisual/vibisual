/** §5.14 — 이미 떠 있던 서버에 연결만 한 버튼은 끄기가 서버를 끄지 않는다는 것을 알린다. */
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PlayNode, type PlayNodeData } from './PlayNode.js';

vi.mock('@xyflow/react', () => ({ useReactFlow: () => ({}), useStoreApi: () => ({ getState: () => ({}) }) }));
vi.mock('./useCanvasNodeSelection.js', () => ({ useCanvasNodeSelection: () => ({ replace: vi.fn(), toggle: vi.fn() }) }));
vi.mock('./BubbleContextMenu.js', () => ({ openGroupMenuIfGrouped: () => false }));
vi.mock('./CanvasNodeMenu.js', () => ({ CanvasNodeMenu: () => null, CanvasNodeMenuItem: () => null, CanvasNodeMenuSeparator: () => null }));
vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}));

let renderer: ReactTestRenderer | undefined;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

function render(over: Partial<PlayNodeData>): { text: string; button: Record<string, unknown> } {
  const data: PlayNodeData = {
    playBubbleId: 'play-1',
    projectName: 'app',
    width: 156,
    height: 100,
    recipe: { kind: 'command', command: 'pnpm dev', port: 5173, source: 'user' },
    status: 'running',
    url: 'http://127.0.0.1:5173/',
    ...over,
  };
  act(() => {
    renderer = create(createElement(PlayNode, { id: 'play-1', data } as unknown as Parameters<typeof PlayNode>[0]));
  });
  return { text: JSON.stringify(renderer!.toJSON()), button: renderer!.root.findByType('button').props as Record<string, unknown> };
}

describe('PlayNode — 연결만 한 서버', () => {
  it('연결만 했으면 그 사실과 "프리뷰만 닫는다"를 보인다', () => {
    const { text, button } = render({ attached: true });
    expect(text).toContain('canvas.play.attached');
    expect(button['title']).toBe('canvas.play.detach');
    expect(button['aria-label']).toBe('canvas.play.detach');
  });

  it('우리가 띄운 서버면 주소를 보인다', () => {
    const { text, button } = render({});
    expect(text).not.toContain('canvas.play.attached');
    expect(text).toContain('127.0.0.1:5173/');
    expect(button['aria-label']).toBe('canvas.play.title');
  });

  it('꺼진 버튼에는 남은 연결 표시를 보이지 않는다', () => {
    const { text, button } = render({ status: 'idle', attached: true, url: undefined });
    expect(text).not.toContain('canvas.play.attached');
    expect(button['aria-label']).toBe('canvas.play.title');
  });
});
