import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUBBLE_SKINS, BUBBLE_STYLES, NODE_MIN_SIZE, type BubbleData, type BubbleType } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { BubbleNode } from './BubbleNode.js';

vi.mock('@xyflow/react', () => ({ Handle: () => null, Position: { Top: 'top' } }));
vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('./useCanvasNodeSelection.js', () => ({
  useCanvasNodeSelection: () => ({ replace: () => {}, toggle: () => {} }),
}));
vi.mock('./BubbleContextMenu.js', () => ({ BUBBLE_MENU_EVENT: 'bubble-menu' }));
vi.mock('../../plugins/host.js', () => ({ PluginBubbleBadgeSlot: () => null }));
vi.mock('../../apps/registry.js', () => ({
  getInternalApp: () => undefined,
  appOutputExtensions: () => [],
  workspaceOpenClaims: () => [],
}));
vi.mock('../../apps/appLinkedItems.js', () => ({ thumbnailAppFor: () => null }));

const initialState = useGraphStore.getState();
let renderer: ReactTestRenderer | undefined;

function render(bubbleType: BubbleType): void {
  const data: BubbleData = {
    id: `${bubbleType}-1`, bubbleType, label: 'b-544', path: '/project/.claude/worktrees/b-544',
    status: 'idle', activity: 0,
  };
  act(() => { renderer = create(<BubbleNode id={data.id} data={{ ...data }} />); });
}

/** 본체 가운데 아이콘 — 장식 svg(스킨 반사광)는 `absolute` 라 뺀다. */
function icon() {
  return renderer!.root.findAll((node) => node.type === 'svg' && !String(node.props.className).includes('absolute'))[0]!;
}

const outline = (): string => icon().findAll((node) => node.type === 'path' || node.type === 'rect')
  .map((node) => String(node.props.d ?? 'rect')).join('|');

beforeEach(() => {
  vi.useFakeTimers();
  useGraphStore.setState(initialState, true);
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = undefined;
  useGraphStore.setState(initialState, true);
  vi.useRealTimers();
});

describe('worktree bubble image', () => {
  it('draws its own outline instead of the folder glyph', () => {
    render('worktree');
    const worktree = outline();
    expect(icon().props['data-worktree-glyph']).toBeDefined();
    act(() => renderer!.unmount());
    render('internal_folder');
    expect(icon().props['data-worktree-glyph']).toBeUndefined();
    expect(outline()).not.toBe(worktree);
  });

  it('keeps the worktree color in every skin, even when the body is painted dark', () => {
    render('worktree');
    for (const { id } of BUBBLE_SKINS) {
      act(() => useGraphStore.setState({ bubbleAppearancePending: { bubbleSkin: id } }));
      expect(icon().props.stroke).toBe(BUBBLE_STYLES.worktree.glow);
    }
  });

  it('is drawn larger than the folder glyph and still fits the smallest bubble', () => {
    render('worktree');
    const worktreePx = Number(icon().props.width);
    act(() => renderer!.unmount());
    render('internal_folder');
    expect(worktreePx).toBeGreaterThan(Number(icon().props.width));
    expect(worktreePx).toBeLessThan(NODE_MIN_SIZE / 2);
  });
});
