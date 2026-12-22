import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGraphStore } from '../../stores/graphStore.js';
import { useOnboardingGateStore } from '../../stores/onboardingGates.js';
import { CanvasStartGuide } from './CanvasStartGuide.js';
import { CANVAS_CHROME_SELECTOR } from './canvasSurface.js';

const pointer = vi.hoisted(() => ({ coarse: false }));
vi.mock('react-i18next', async (original) => ({
  ...await original<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../../hooks/useIsMobile.js', () => ({ useCoarsePointer: () => pointer.coarse }));

const initialState = useGraphStore.getState();
const onCreate = vi.fn();
let view: ReactTestRenderer | undefined;

function show(patch: Partial<React.ComponentProps<typeof CanvasStartGuide>> = {}): void {
  act(() => {
    view = create(<CanvasStartGuide dataReady agentCount={0} hasPlacedNodes={false} menuOpen={false} onCreate={onCreate} {...patch} />);
  });
}
const root = (): ReactTestInstance => view!.root.findByProps({ 'data-canvas-start-guide': '' });
const texts = (): string[] => view!.root.findAll((n) => typeof n.type === 'string')
  .flatMap((n) => n.children.filter((c): c is string => typeof c === 'string'));

beforeEach(() => {
  pointer.coarse = false;
  onCreate.mockClear();
  useGraphStore.setState({ activeProject: 'demo', currentFolderId: null, interiorView: null, heatmapMode: false });
});
afterEach(() => {
  act(() => view?.unmount());
  view = undefined;
  useOnboardingGateStore.setState({ openGates: [] });
  useGraphStore.setState(initialState, true);
});

describe('첫 사용 안내', () => {
  it('이름이 있는 진짜 버튼으로 만들기 메뉴를 연다', () => {
    show();
    const button = view!.root.findByType('button');
    expect(button.props.type).toBe('button');
    expect(texts()).toContain('canvas.controls.createAgent');
    act(() => button.props.onClick());
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it('글은 포인터를 받지 않고 버튼만 받는다 — 안내 위에서도 캔버스를 끌고 확대한다', () => {
    show();
    expect(root().props.className).toContain('pointer-events-none');
    const interactive = view!.root.findAll((n) => typeof n.type === 'string' && /\bpointer-events-auto\b/.test(String(n.props.className ?? '')));
    expect(interactive.map((n) => n.type)).toEqual(['button']);
  });

  it('버튼만 캔버스 밖 표식을 달아, 오래 눌러도 뒤 캔버스의 길게 누르기로 번지지 않는다', () => {
    show();
    const marked = view!.root.findAll((n) => typeof n.type === 'string' && n.props['data-canvas-start-button'] !== undefined);
    expect(marked.map((n) => n.type)).toEqual(['button']);
    expect(CANVAS_CHROME_SELECTOR).toContain('[data-canvas-start-button]');
  });

  it('다른 길은 손에 맞게 말한다 — 마우스는 우클릭, 손가락은 길게 누르기', () => {
    show();
    expect(texts()).toContain('canvas.startGuide.hintMouse');
    act(() => view!.unmount());
    pointer.coarse = true;
    show();
    expect(texts()).toContain('canvas.startGuide.hintTouch');
    expect(texts()).not.toContain('canvas.startGuide.hintMouse');
    expect(view!.root.findAllByType('kbd')).toHaveLength(0);
  });

  it('에이전트가 생기거나 온보딩 창이 뜨면 걷힌다', () => {
    show({ agentCount: 1 });
    expect(view!.toJSON()).toBeNull();
    act(() => view!.unmount());
    show();
    expect(view!.toJSON()).not.toBeNull();
    act(() => useOnboardingGateStore.getState().setGateOpen('login', true));
    expect(view!.toJSON()).toBeNull();
  });

  it('메뉴가 떠 있는 동안은 비켜서되 버튼은 남는다 — 메뉴를 닫으면 포커스가 돌아올 자리다', () => {
    show({ menuOpen: true });
    expect(root().props.className).toContain('opacity-0');
    expect(view!.root.findByType('button').props.className).not.toContain('pointer-events-auto');
  });
});
