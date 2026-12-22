import type { ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STREAM_ITEM_RETRY_MAX_MS, STREAM_ITEM_RETRY_MIN_MS, StreamItemBoundary } from './StreamItemBoundary.js';
import { STREAM_ITEM_RAW_MAX, streamItemRaw } from './streamItemRaw.js';

vi.mock('../../hooks/useScrollReveal.js', () => ({ useScrollReveal: () => ({}) }));

interface Item { readonly id: string; readonly content: string; readonly broken?: boolean }
let view: ReactTestRenderer;
let attempts: number;

beforeEach(() => {
  attempts = 0;
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  act(() => view?.unmount());
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function Line({ item }: { item: Item }): ReactElement {
  if (item.broken) {
    attempts += 1;
    throw new Error('item failed');
  }
  return <p data-line={item.id}>{item.content}</p>;
}
const row = (item: Item): ReactElement => (
  <div key={item.id} data-stream-item-id={item.id}>
    <StreamItemBoundary itemId={item.id} data={item}><Line item={item} /></StreamItemBoundary>
  </div>
);
const list = (items: readonly Item[]): ReactElement => <>{items.map(row)}</>;
const mount = (items: readonly Item[]): void => { act(() => { view = create(list(items)); }); };
const update = (items: readonly Item[]): void => { act(() => { view.update(list(items)); }); };
const lines = (): string[] => view.root.findAllByType('p').map((n) => n.props['data-line'] as string);
const failures = (): number => view.root.findAllByProps({ 'data-stream-item-error': '' }).length;

describe('StreamItemBoundary', () => {
  it('항목 하나가 던져도 앞뒤 항목은 그대로 읽히고 항목 래퍼도 제자리에 남는다', () => {
    mount([{ id: 'a', content: 'A' }, { id: 'b', content: 'B', broken: true }, { id: 'c', content: 'C' }]);
    expect(lines()).toEqual(['a', 'c']);
    expect(failures()).toBe(1);
    expect(view.root.findAll((n) => n.type === 'div' && n.props['data-stream-item-id'] !== undefined).map((n) => n.props['data-stream-item-id'])).toEqual(['a', 'b', 'c']);
  });

  it('[원문 보기]로 데이터의 본문을 펼치고 다시 접는다', () => {
    mount([{ id: 'raw-toggle', content: '원문 <b>그대로</b>', broken: true }]);
    expect(view.root.findAllByType('pre')).toHaveLength(0);
    const press = (): void => { act(() => { (view.root.findByType('button').props.onClick as (e: object) => void)({ stopPropagation: () => undefined, currentTarget: null }); }); };
    press();
    expect(view.root.findByType('pre').children).toEqual(['원문 <b>그대로</b>']);
    press();
    expect(view.root.findAllByType('pre')).toHaveLength(0);
  });

  it('그 항목의 데이터가 바뀌면 스스로 다시 그려 본다', () => {
    mount([{ id: 'a', content: 'half', broken: true }]);
    update([{ id: 'a', content: 'whole' }]);
    act(() => { vi.advanceTimersByTime(STREAM_ITEM_RETRY_MIN_MS); });
    expect(lines()).toEqual(['a']);
    expect(failures()).toBe(0);
  });

  it('같은 데이터로 목록만 다시 그려지면 다시 던지지 않는다', () => {
    const item: Item = { id: 'a', content: 'A', broken: true };
    mount([item]);
    const before = attempts;
    update([item]);
    act(() => { vi.advanceTimersByTime(STREAM_ITEM_RETRY_MAX_MS); });
    expect(attempts).toBe(before);
  });

  it('데이터가 쏟아져도 정해진 간격으로만 다시 그려 보고, 마지막 데이터는 놓치지 않는다', () => {
    mount([{ id: 'a', content: '0', broken: true }]);
    const before = attempts;
    for (let i = 1; i <= 200; i++) {
      update([{ id: 'a', content: String(i), broken: true }]);
      act(() => { vi.advanceTimersByTime(20); });
    }
    // 4초 동안 1초·2초 뒤 두 번. React 는 실패한 렌더를 한 번 더 해 보므로 시도마다 둘까지 센다.
    expect(attempts - before).toBeLessThanOrEqual(4);
    update([{ id: 'a', content: 'done' }]);
    act(() => { vi.advanceTimersByTime(STREAM_ITEM_RETRY_MAX_MS); });
    expect(lines()).toEqual(['a']);
  });

  it('멀쩡한 항목은 DOM 을 더하지 않는다', () => {
    mount([{ id: 'a', content: 'A' }]);
    expect(view.toJSON()).toMatchObject({ type: 'div', children: [{ type: 'p' }] });
  });
});

describe('streamItemRaw', () => {
  it('본문 칸이 있으면 그것을, 없으면 데이터 전체를 적는다', () => {
    expect(streamItemRaw({ content: 'body', id: 'x' })).toBe('body');
    expect(streamItemRaw({ text: 'body' })).toBe('body');
    expect(JSON.parse(streamItemRaw({ id: 'x', n: 1 }))).toEqual({ id: 'x', n: 1 });
  });

  it('순환 참조·빈 값에도 던지지 않고 아주 긴 본문은 자른다', () => {
    const loop: Record<string, unknown> = { id: 'x' };
    loop['self'] = loop;
    expect(streamItemRaw(loop)).toContain('id: x');
    expect(streamItemRaw(undefined)).toBe('undefined');
    expect(streamItemRaw(null)).toBe('null');
    expect(streamItemRaw('x'.repeat(STREAM_ITEM_RAW_MAX + 5))).toHaveLength(STREAM_ITEM_RAW_MAX + 1);
  });
});
