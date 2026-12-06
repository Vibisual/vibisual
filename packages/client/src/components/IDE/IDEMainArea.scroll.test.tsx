import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Virtuoso, type StateSnapshot } from 'react-virtuoso';
import type { QueuedCommand } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { IDEMainArea } from './IDEMainArea.js';
import { IDESplitCellContext } from './splitCellContext.js';

// Layout and native scroll delivery are controlled independently, as on a compositor-backed scroller.
vi.mock('react-virtuoso', async () => {
  const { forwardRef, useImperativeHandle } = await import('react');
  return { Virtuoso: forwardRef(function List(
    { scrollerRef, restoreStateFrom }: { scrollerRef: React.Ref<HTMLDivElement>; restoreStateFrom?: StateSnapshot }, ref,
  ) {
    useImperativeHandle(ref, () => ({ getState: (cb: (s: StateSnapshot) => void) => cb({ ranges: [], scrollTop: box.scrollTop }) }));
    return <div data-test-scroller="" data-entry-top={restoreStateFrom?.scrollTop} ref={scrollerRef} />;
  }) };
});
vi.mock('./IDETerminalPanes.js', () => ({ IDETerminalPanes: () => null }));
vi.mock('./ImageAnnotator.js', () => ({ ImageLightboxView: () => null }));
vi.mock('./UnseenCardPills.js', () => ({ UnseenCardPills: () => null }));
vi.mock('react-i18next', async (original) => ({
  ...await original<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));

class ScrollBox extends EventTarget {
  clientHeight = 300;
  scrollHeight = 1500;
  scrollTop = 1200;
  querySelectorAll(): never[] { return []; }
  querySelector(): null { return null; }
  getBoundingClientRect(): { top: number; bottom: number } { return { top: 0, bottom: this.clientHeight }; }
}

const agentId = 'agent-scroll';
const sessionId = 'session-scroll';
const saved = useGraphStore.getState();
let view: ReactTestRenderer | undefined;
let box: ScrollBox;
let frameId = 0;
const frames = new Map<number, FrameRequestCallback>();

beforeEach(() => {
  box = new ScrollBox();
  vi.stubGlobal('HTMLElement', ScrollBox);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout, requestAnimationFrame, cancelAnimationFrame }));
  useGraphStore.setState({
    agents: [{ id: agentId, label: 'Scroll', path: 'custom-scroll', bubbleType: 'agent', status: 'idle', activity: 0, customCreated: true }],
    completedCommands: {}, queuedCommands: {}, subAgentStreams: {},
    ensureClaudeVersionChecked: async () => {}, acknowledgeUsageLimit: vi.fn(),
  });
});

afterEach(() => {
  act(() => view?.unmount());
  view = undefined;
  frames.clear();
  useGraphStore.setState(saved, true);
  vi.unstubAllGlobals();
});

function nextFrame(): void {
  act(() => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(performance.now());
  });
}

function pane(session: string): React.JSX.Element {
  return <IDESplitCellContext.Provider value={{ cellId: 'one', sessionId: session, focused: false }}>
    <IDEMainArea agentId={agentId} isCustom={false} />
  </IDESplitCellContext.Provider>;
}

function mount(): void {
  act(() => {
    view = create(pane(sessionId), { createNodeMock: (element) => {
      if (element.props['data-test-scroller'] !== '') return null;
      box = new ScrollBox();
      box.scrollTop = element.props['data-entry-top'] ?? box.scrollTop;
      return box;
    } });
  });
}

function setCommands(count: number, session = sessionId): void {
  const commands: QueuedCommand[] = Array.from({ length: count }, (_, i) => ({
    id: session + i, text: 'Read the output', timestamp: i + 1, status: 'completed', subAgentId: session,
  }));
  act(() => {
    const others = useGraphStore.getState().completedCommands[agentId]?.filter((cmd) => cmd.subAgentId !== session) ?? [];
    useGraphStore.setState({ completedCommands: { [agentId]: [...others, ...commands] } });
  });
}

function wheel(deltaY: number): void {
  box.dispatchEvent(Object.assign(new Event('wheel'), { deltaY }));
}

async function send(session: string): Promise<void> {
  const receipt = { id: 'sent-command', subAgentId: session };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ command: receipt })));
  await act(async () => {
    expect(await useGraphStore.getState().addCommand(agentId, 'Continue', session)).toEqual(receipt);
  });
}

describe('activity stream manual scrolling', () => {
  it('yields during entry when an empty session first receives content', () => {
    mount();
    expect(view!.root.findAllByType(Virtuoso)).toHaveLength(0);
    setCommands(1);
    expect(view!.root.findAllByType(Virtuoso)).toHaveLength(1);
    wheel(-72);
    box.scrollTop -= 72;
    nextFrame();
    expect(box.scrollTop).toBe(1128);
  });

  it('ignores a stale bottom notification after upward input and follows again on reaching bottom', () => {
    setCommands(1);
    mount();
    for (let i = 0; i < 8; i++) nextFrame();
    wheel(-150);
    box.scrollTop = 1050;
    act(() => {
      box.dispatchEvent(new Event('scroll'));
      view!.root.findByType(Virtuoso).props.atBottomStateChange?.(true);
    });
    nextFrame();
    expect(box.scrollTop).toBe(1050);

    wheel(180);
    act(() => { box.scrollTop = 1200; box.dispatchEvent(new Event('scroll')); });
    box.scrollHeight += 100;
    nextFrame();
    expect(box.scrollTop).toBe(1300);
  });

  it('follows a local send in this session once, then gives the next upward gesture priority', async () => {
    setCommands(1);
    mount();
    for (let i = 0; i < 8; i++) nextFrame();
    wheel(-400);
    act(() => { box.scrollTop = 800; box.dispatchEvent(new Event('scroll')); });
    await send(sessionId);
    nextFrame();
    expect(box.scrollTop).toBe(1200);
    wheel(-240);
    act(() => { box.scrollTop = 960; box.dispatchEvent(new Event('scroll')); });
    nextFrame();
    nextFrame();
    expect(box.scrollTop).toBe(960);
  });

  it('keeps the current position when another session sends and the current history fills in', async () => {
    setCommands(1);
    mount();
    for (let i = 0; i < 8; i++) nextFrame();
    wheel(-400);
    act(() => { box.scrollTop = 800; box.dispatchEvent(new Event('scroll')); });
    await send('other');
    nextFrame();
    expect(box.scrollTop).toBe(800);
    setCommands(2);
    nextFrame();
    expect(box.scrollTop).toBe(800);
  });

  it('restores the reading position when returning from a session with fewer commands', () => {
    setCommands(2);
    setCommands(1, 'other');
    mount();
    for (let i = 0; i < 8; i++) nextFrame();
    wheel(-400);
    act(() => { box.scrollTop = 800; box.dispatchEvent(new Event('scroll')); });
    nextFrame();
    act(() => view!.update(pane('other')));
    for (let i = 0; i < 8; i++) nextFrame();
    expect(box.scrollTop).toBe(1200);
    act(() => view!.update(pane(sessionId)));
    for (let i = 0; i < 8; i++) nextFrame();
    expect(box.scrollTop).toBe(800);
  });
});
