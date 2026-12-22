import { useEffect, useLayoutEffect, type ReactElement } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as persistence from '../../utils/persistFlush.js';
import { AppErrorBoundary } from './AppErrorBoundary.js';
import { AreaErrorBoundary, type AreaFailure } from './AreaErrorBoundary.js';
import { AREA_REPEAT_WINDOW_MS, markAreaFailure, resetAreaFailures } from './areaFailure.js';

const ready = vi.hoisted(() => vi.fn());
vi.mock('../../utils/mainWindowReadyNotify.js', () => ({ sendMainWindowReady: ready }));
vi.mock('./LayerRoot.js', () => ({ LayerRoot: ({ children }: { children: ReactElement }) => <div data-layer-root="">{children}</div> }));

let view: ReactTestRenderer;
/** 던질 구역들. 비우면 다음 렌더부터 멀쩡하다. */
let broken: Set<string>;

beforeEach(() => {
  broken = new Set();
  resetAreaFailures();
  ready.mockReset();
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  act(() => view?.unmount());
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function Area({ name }: { name: string }): ReactElement {
  if (broken.has(name)) throw new Error(`${name} failed`);
  return <section data-area={name} />;
}
const mount = (node: ReactElement): void => { act(() => { view = create(<AppErrorBoundary>{node}</AppErrorBoundary>); }); };
const update = (node: ReactElement): void => { act(() => { view.update(<AppErrorBoundary>{node}</AppErrorBoundary>); }); };
const alive = (name: string): boolean => view.root.findAllByProps({ 'data-area': name }).length > 0;
const alerts = (): ReactTestInstance[] => view.root.findAllByProps({ role: 'alert' });
const actions = (): string[] => view.root.findAll((n) => typeof n.type === 'string' && n.props['data-area-action'] !== undefined).map((n) => n.props['data-area-action'] as string);
const press = (action: string): void => { act(() => { (view.root.findByProps({ 'data-area-action': action }).props.onClick as () => void)(); }); };
const reports = (): unknown[] => vi.mocked(console.error).mock.calls.map(([message]) => message).filter((m) => typeof m === 'string' && m.startsWith('[AreaErrorBoundary]'));

describe('AreaErrorBoundary', () => {
  it('한 구역이 던져도 이웃 구역과 창 전체는 그대로 남는다', () => {
    broken.add('left');
    mount(<>
      <AreaErrorBoundary area="left"><Area name="left" /></AreaErrorBoundary>
      <AreaErrorBoundary area="right"><Area name="right" /></AreaErrorBoundary>
    </>);
    expect(alive('left')).toBe(false);
    expect(alive('right')).toBe(true);
    expect(alerts()).toHaveLength(1);
    expect(reports()).toEqual(['[AreaErrorBoundary] left rendering failed']);
  });

  it('멀쩡할 때는 DOM 을 더하지 않는다', () => {
    mount(<AreaErrorBoundary area="a"><Area name="a" /></AreaErrorBoundary>);
    expect(view.toJSON()).toMatchObject({ type: 'section' });
  });

  it('닫을 수 없는 구역은 [다시 시도]만 내고, 누르면 다시 선다', () => {
    broken.add('a');
    mount(<AreaErrorBoundary area="a"><Area name="a" /></AreaErrorBoundary>);
    expect(actions()).toEqual(['retry']);
    broken.clear();
    press('retry');
    expect(alive('a')).toBe(true);
    expect(alerts()).toHaveLength(0);
  });

  it('[닫기]는 넘겨받은 닫기를 그대로 부른다', () => {
    broken.add('a');
    const close = vi.fn();
    mount(<AreaErrorBoundary area="a" onClose={close}><Area name="a" /></AreaErrorBoundary>);
    expect(actions()).toEqual(['retry', 'close']);
    press('close');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('10초 안에 또 죽으면 [닫기]가 앞에 서고, 그 뒤면 처음으로 본다', () => {
    broken.add('a');
    mount(<AreaErrorBoundary area="a" onClose={() => undefined}><Area name="a" /></AreaErrorBoundary>);
    act(() => { vi.advanceTimersByTime(AREA_REPEAT_WINDOW_MS - 1); });
    press('retry');
    expect(actions()).toEqual(['close', 'retry']);
    act(() => { vi.advanceTimersByTime(AREA_REPEAT_WINDOW_MS); });
    press('retry');
    expect(actions()).toEqual(['retry', 'close']);
  });

  it('닫을 수 없는 구역은 되풀이돼도 [다시 시도]만 낸다', () => {
    broken.add('a');
    mount(<AreaErrorBoundary area="a"><Area name="a" /></AreaErrorBoundary>);
    press('retry');
    expect(actions()).toEqual(['retry']);
  });

  it('창을 닫았다 곧바로 다시 열어도 되풀이로 본다', () => {
    broken.add('a');
    const pane = (key: number): ReactElement => <AreaErrorBoundary key={key} area="a" onClose={() => undefined}><Area name="a" /></AreaErrorBoundary>;
    mount(pane(1));
    expect(actions()).toEqual(['retry', 'close']);
    update(pane(2));
    expect(actions()).toEqual(['close', 'retry']);
  });

  it('한 번 죽을 때 오류가 여럿 올라와도 한 번으로 센다', () => {
    function TwoBrokenEffects(): null {
      useLayoutEffect(() => { throw new Error('first'); }, []);
      useLayoutEffect(() => { throw new Error('second'); }, []);
      return null;
    }
    mount(<AreaErrorBoundary area="a" onClose={() => undefined}><TwoBrokenEffects /></AreaErrorBoundary>);
    expect(actions()).toEqual(['retry', 'close']);
  });

  it('효과에서 던진 오류도 그 구역이 받는다', () => {
    function BrokenEffect(): null {
      useEffect(() => { throw new Error('effect'); }, []);
      return null;
    }
    mount(<>
      <AreaErrorBoundary area="a"><BrokenEffect /></AreaErrorBoundary>
      <Area name="neighbour" />
    </>);
    expect(alive('neighbour')).toBe(true);
    expect(alerts()).toHaveLength(1);
  });

  it('보는 대상이 바뀌면 스스로 다시 그리고, 그대로면 기다린다', () => {
    broken.add('a');
    const area = (target: string): ReactElement => <AreaErrorBoundary area="a" resetKeys={[target]}><Area name="a" /></AreaErrorBoundary>;
    mount(area('first'));
    broken.clear();
    update(area('first'));
    expect(alive('a')).toBe(false);
    update(area('second'));
    expect(alive('a')).toBe(true);
  });

  it('대상이 바뀌는 바로 그 렌더에서 던져도 이웃은 남고 되풀이 재시도에 빠지지 않는다', () => {
    const tree = (target: string): ReactElement => (
      <>
        <AreaErrorBoundary area="a" resetKeys={[target]}><Area name="a" /></AreaErrorBoundary>
        <Area name="neighbour" />
      </>
    );
    mount(tree('first'));
    broken.add('a');
    update(tree('second'));
    expect(alive('neighbour')).toBe(true);
    expect(reports()).toHaveLength(1);
    update(tree('third'));
    expect(alive('neighbour')).toBe(true);
    expect(alerts()).toHaveLength(1);
    expect(reports()).toHaveLength(2);
  });

  it('복구 화면까지 던지면 창 전체 경계가 받는다', () => {
    broken.add('a');
    const fallback = (_failure: AreaFailure): ReactElement => { throw new Error('fallback'); };
    mount(<AreaErrorBoundary area="a" fallback={fallback}><Area name="a" /></AreaErrorBoundary>);
    expect(vi.mocked(console.error).mock.calls.some(([m]) => m === '[AppErrorBoundary] UI rendering failed')).toBe(true);
    expect(alerts()).toHaveLength(1);
  });

  it('밀린 초안을 앉히고, 켜는 중이면 첫 화면이 섰다고 알린다', () => {
    const flush = vi.fn();
    const off = persistence.registerPersistFlush(flush);
    broken.add('a');
    mount(<AreaErrorBoundary area="a"><Area name="a" /></AreaErrorBoundary>);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(ready).toHaveBeenCalled();
    off();
  });

  it('기록과 저장이 모두 막혀도 복구 화면은 선다', () => {
    vi.spyOn(persistence, 'flushAllPersisted').mockImplementation(() => { throw new Error('storage'); });
    vi.mocked(console.error).mockImplementation((message: unknown) => {
      if (typeof message === 'string' && message.startsWith('[AreaErrorBoundary]')) throw new Error('sink');
    });
    broken.add('a');
    mount(<AreaErrorBoundary area="a"><Area name="a" /></AreaErrorBoundary>);
    expect(actions()).toEqual(['retry']);
  });
});

describe('markAreaFailure', () => {
  it('구역마다 따로 세고 10초를 경계로 가른다', () => {
    expect(markAreaFailure('a', 1_000)).toBe(false);
    expect(markAreaFailure('b', 1_500)).toBe(false);
    expect(markAreaFailure('a', 1_000 + AREA_REPEAT_WINDOW_MS - 1)).toBe(true);
    expect(markAreaFailure('b', 1_500 + AREA_REPEAT_WINDOW_MS)).toBe(false);
  });
});
