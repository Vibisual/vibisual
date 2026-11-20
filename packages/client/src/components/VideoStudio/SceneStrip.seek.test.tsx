import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SceneStrip, type SceneStripProps } from './SceneStrip.js';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string): string => key }) }));

let view: ReactTestRenderer | undefined;
const node = {
  getBoundingClientRect: () => ({ left: 100, width: 1000 }),
  setPointerCapture: vi.fn(), hasPointerCapture: () => true, releasePointerCapture: vi.fn(),
};
afterEach(() => { act(() => view?.unmount()); view = undefined; vi.clearAllMocks(); });

function mount(overrides: Partial<SceneStripProps> = {}): SceneStripProps {
  const props: SceneStripProps = {
    duration: 100, playhead: 0, chapters: [], selectedChapterId: null, glow: new Set(), workingChapterId: null,
    markers: [], noteDots: [], beats: [], disabled: false, canDerive: true,
    onSeek: vi.fn(), onScrub: vi.fn(), onSelectChapter: vi.fn(), onReorder: vi.fn(), onChapterMenu: vi.fn(),
    onSeam: vi.fn(), onSeamMove: vi.fn(), onMarker: vi.fn(), onNoteDot: vi.fn(), onDerive: vi.fn(), ...overrides,
  };
  act(() => { view = create(createElement(SceneStrip, props), { createNodeMock: () => node }); });
  return props;
}
function track() { return view!.root.findAllByType('div').find(part => part.props.onLostPointerCapture)!; }
function pointer(clientX: number, extra: Record<string, unknown> = {}) {
  return { clientX, button: 0, buttons: 1, pointerId: 1, isPrimary: true, ctrlKey: false, metaKey: false, altKey: false,
    currentTarget: node, target: { closest: () => null }, preventDefault: vi.fn(), ...extra };
}

describe('scene strip playhead seeking', () => {
  it('seeks on press over the empty hint, scrubs without committing, and commits the release outside the strip', () => {
    const props = mount();
    const down = pointer(600);
    act(() => track().props.onPointerDown(down));
    expect(down.preventDefault).toHaveBeenCalledOnce();
    expect(node.setPointerCapture).toHaveBeenCalledWith(1);
    expect(props.onSeek).toHaveBeenCalledExactlyOnceWith(50);
    act(() => track().props.onPointerMove(pointer(850)));
    expect(props.onScrub).toHaveBeenCalledExactlyOnceWith(75);
    expect(props.onSeek).toHaveBeenCalledOnce();
    act(() => track().props.onPointerUp(pointer(1200)));
    expect(props.onSeek).toHaveBeenLastCalledWith(100);
    expect(node.releasePointerCapture).toHaveBeenCalledWith(1);
    act(() => track().props.onLostPointerCapture(pointer(0)));
    expect(props.onSeek).toHaveBeenCalledTimes(2);
  });

  it.each(['onPointerCancel', 'onLostPointerCapture'])('commits the last dragged position on %s and ignores later moves', name => {
    const props = mount();
    act(() => track().props.onPointerDown(pointer(600)));
    act(() => track().props.onPointerMove(pointer(800)));
    act(() => track().props[name](pointer(0)));
    expect(props.onSeek).toHaveBeenLastCalledWith(70);
    act(() => track().props.onPointerMove(pointer(900)));
    act(() => track().props.onPointerUp(pointer(900)));
    expect(props.onScrub).toHaveBeenCalledOnce();
    expect(props.onSeek).toHaveBeenCalledTimes(2);
  });

  it('leaves child buttons to chapter editing and deriving instead of seeking through them', () => {
    const props = mount();
    act(() => track().props.onPointerDown(pointer(600, { target: { closest: () => ({ tagName: 'BUTTON' }) } })));
    expect(props.onSeek).not.toHaveBeenCalled();
    act(() => view!.root.findByType('button').props.onClick());
    expect(props.onDerive).toHaveBeenCalledOnce();
  });

  it.each([{ button: 2 }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { isPrimary: false }])('ignores secondary and modified presses: %j', extra => {
    const props = mount();
    act(() => track().props.onPointerDown(pointer(600, extra)));
    expect(props.onSeek).not.toHaveBeenCalled();
    expect(node.setPointerCapture).not.toHaveBeenCalled();
  });

  it('ignores hovering and other pointers, and clamps dragging before the first frame', () => {
    const props = mount();
    act(() => track().props.onPointerMove(pointer(600)));
    expect(props.onScrub).not.toHaveBeenCalled();
    act(() => track().props.onPointerDown(pointer(600)));
    act(() => track().props.onPointerMove(pointer(850, { pointerId: 2 })));
    act(() => track().props.onPointerUp(pointer(850, { pointerId: 2 })));
    expect(props.onScrub).not.toHaveBeenCalled();
    act(() => track().props.onPointerMove(pointer(-100)));
    expect(props.onScrub).toHaveBeenCalledExactlyOnceWith(0);
  });
});
