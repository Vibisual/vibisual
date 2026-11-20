import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoShell } from '@vibisual/memo/client';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
let view: ReactTestRenderer | undefined;
const Reader = (_props: { text: string }): null => null;
// richEdit 호스트: 열린 블록이 원문 입력 칸이 아니라 서식 그대로 고치는 칸이다(§5.13 MEMO M13 (H)).
// DOM 이 없는 시험이라 글자 입력은 볼 수 없다 — 도구·단축키가 원문에 거는 변환과 블록 여닫기만 본다(입력은 richText 시험과 실기가 맡는다).
const host = {
  Scroll: ({ children }: { children: ReactNode }) => createElement('div', null, children),
  Markdown: Reader, richEdit: true, useLifecycle: vi.fn(), openContext: vi.fn(), contexts: () => [], useAIEnabled: () => true,
};
const fetcher = vi.fn(async (): Promise<Response> => new Response(JSON.stringify({ notes: [], settings: { aiEnabled: true } })));
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('fetch', fetcher); vi.stubGlobal('document', { activeElement: null }); });
afterEach(() => { act(() => view?.unmount()); view = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });
async function mount(): Promise<void> {
  await act(async () => { view = create(createElement(MemoShell, { params: { projectId: '/project' }, host })); });
}
const boxes = (): ReactTestInstance[] => view!.root.findAll(node => node.type === 'div' && node.props.role === 'textbox');
/** 열린 블록의 원문 — 서식 칸은 같은 렌더러로 그린 숨은 블록을 복사해 쓴다. */
const open = (): string[] => view!.root.findAll(node => node.props['data-block'] === 'rich').flatMap(holder => holder.findAllByType(Reader).map(node => node.props.text as string));
const rendered = (): string[] => view!.root.findAll(node => typeof node.props['data-block'] === 'string' && node.props['data-block'] !== 'rich')
  .flatMap(holder => holder.findAllByType(Reader).map(node => node.props.text as string));
const tool = (name: string): ReactTestInstance => view!.root.findAll(node => node.type === 'button' && String(node.props['aria-label']).endsWith(`format.${name}`))[0]!;
function press(key: string, extra: Record<string, unknown> = {}): ReturnType<typeof vi.fn> {
  const preventDefault = vi.fn();
  act(() => boxes()[0]!.props.onKeyDown({ key, code: '', nativeEvent: {}, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, preventDefault, stopPropagation: vi.fn(), ...extra }));
  return preventDefault;
}

describe('memo rich block shell', () => {
  it('opens an empty memo as a formatted block, not a Markdown source input', async () => {
    await mount();
    expect(boxes()).toHaveLength(1); expect(boxes()[0]!.props.contentEditable).toBe(true);
    expect(view!.root.findAll(node => node.type === 'textarea' && node.props['aria-label'] === 'memo.body')).toHaveLength(0);
  });
  it('applies toolbar blocks to the open block and draws an empty task as a checkbox item', async () => {
    await mount();
    act(() => { tool('todo').props.onClick(); });
    expect(open()).toEqual([`- [ ] ${String.fromCharCode(0x200b)}`]);
    act(() => { tool('heading').props.onClick(); });
    expect(open()).toEqual(['## ']);
  });
  it('leaves the list on Enter in an empty item, and closes the block on Escape', async () => {
    await mount();
    act(() => { tool('bullet').props.onClick(); });
    expect(open()).toEqual(['- ']);
    expect(press('Enter')).toHaveBeenCalled();
    expect(open()).toEqual([]); expect(boxes()).toHaveLength(1);
    act(() => { tool('number').props.onClick(); });
    expect(press('Escape')).toHaveBeenCalled();
    expect(boxes()).toHaveLength(0); expect(rendered()).toEqual(['1. ']);
  });
  it('does not offer the link scaffold, which a formatted block cannot show', async () => {
    await mount();
    const menu = view!.root.findAll(node => node.type === 'button' && node.props['aria-label'] === 'memo.insert.open')[0]!;
    act(() => { menu.props.onClick(); });
    const options = view!.root.findAll(node => node.type === 'button' && node.props.role === 'option').map(node => String(node.findByType('span').children[0]));
    expect(options).toContain('memo.insert.todo'); expect(options).not.toContain('memo.insert.link');
  });
});
