import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { releasesPageUrl, type UpdateState } from '@vibisual/shared';
import { MemoMarkdown } from '../../apps/MemoMarkdown.js';

/** §4 [바뀐 점] — 지금 권하는 버전의 글만, 밖에서 온 글을 태그로 바꾸지 않고 보인다. */

let current: UpdateState | null = null;
vi.mock('../../hooks/useAppUpdate.js', () => ({ useAppUpdate: () => ({ state: current, check: vi.fn(), install: vi.fn() }) }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, vars?: Record<string, unknown>) => (vars?.['version'] ? `${key}:${String(vars['version'])}` : key) }),
}));

const { UpdateButton } = await import('./UpdateButton.js');
const { offeredReleaseNotes } = await import('./updateNotes.js');

const base: UpdateState = { phase: 'downloading', currentVersion: '0.1.18', newVersion: '0.1.19', releaseNotes: '### Added\n\n- **New thing.** Works.', releaseNotesVersion: '0.1.19' };

describe('지금 권하는 버전의 글만 고른다', () => {
  it('받는 중부터 준비 완료까지 보인다', () => {
    for (const phase of ['available', 'downloading', 'downloaded'] as const) {
      expect(offeredReleaseNotes({ ...base, phase }), phase).toEqual({ version: '0.1.19', text: base.releaseNotes });
    }
    for (const phase of ['idle', 'checking', 'up-to-date', 'error'] as const) expect(offeredReleaseNotes({ ...base, phase }), phase).toBeNull();
  });

  it('직접 받아야 하는 맥에서는 막힌 상태에서도 보인다 — 그 버튼이 릴리스 페이지로 보내므로', () => {
    expect(offeredReleaseNotes({ ...base, phase: 'error', delivery: 'self-install' })?.version).toBe('0.1.19');
  });

  it('글이 다른 버전의 것이거나 없으면 감춘다', () => {
    expect(offeredReleaseNotes({ ...base, phase: 'downloaded', readyVersion: '0.1.19', releaseNotesVersion: '0.1.20' })).toBeNull();
    expect(offeredReleaseNotes({ ...base, releaseNotesVersion: undefined })).toBeNull();
    expect(offeredReleaseNotes({ ...base, releaseNotes: undefined })).toBeNull();
  });
});

describe('단추와 창', () => {
  let tree: ReactTestRenderer | null = null;
  const keys = new Set<(e: { key: string; preventDefault: () => void; stopPropagation: () => void }) => void>();
  const open = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('ResizeObserver', class { observe(): void { /* 크기를 재지 않는다 */ } disconnect(): void { /* 없음 */ } });
    vi.stubGlobal('window', {
      open,
      addEventListener: (type: string, fn: never) => { if (type === 'keydown') keys.add(fn); },
      removeEventListener: (_type: string, fn: never) => { keys.delete(fn); },
    });
  });
  afterEach(() => {
    act(() => { tree?.unmount(); });
    tree = null; keys.clear(); open.mockClear();
    vi.unstubAllGlobals();
  });

  const render = async (state: UpdateState): Promise<ReactTestRenderer> => {
    current = state;
    await act(async () => {
      if (tree) tree.update(createElement(UpdateButton));
      else tree = create(createElement(UpdateButton));
    });
    return tree!;
  };
  const button = (label: string): ReactTestInstance | undefined => tree!.root.findAllByType('button')
    .find((node) => node.findAll((child) => child.children.includes(label)).length > 0);
  const dialogs = (): number => tree!.root.findAllByProps({ role: 'dialog' }).length;
  const settle = async (): Promise<void> => {
    await vi.waitFor(async () => { await act(async () => { await Promise.resolve(); }); expect(tree!.root.findAllByType(MemoMarkdown)).toHaveLength(1); });
  };

  it('글이 없는 피드면 업데이트 알약만 있다', async () => {
    await render({ ...base, releaseNotes: undefined });
    expect(button('header.update.whatsNew')).toBeUndefined();
  });

  it('누르면 그 글이 열리고, 받기가 끝나 버튼이 바뀌어도 읽던 창이 남으며, Esc 로 닫힌다', async () => {
    await render(base);
    act(() => { button('header.update.whatsNew')!.props['onClick'](); });
    await settle();
    expect(tree!.root.findByType(MemoMarkdown).props['text']).toBe(base.releaseNotes);

    await render({ ...base, phase: 'downloaded', readyVersion: '0.1.19' });
    expect(dialogs()).toBe(1);

    const stopPropagation = vi.fn();
    act(() => { for (const fn of [...keys]) fn({ key: 'Escape', preventDefault: vi.fn(), stopPropagation }); });
    expect(dialogs()).toBe(0);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
  });

  it('전체 글은 그 버전의 릴리스 페이지로 연다', async () => {
    await render(base);
    act(() => { button('header.update.whatsNew')!.props['onClick'](); });
    act(() => { button('header.update.viewOnGitHub')!.props['onClick'](); });
    expect(open.mock.calls[0]?.[0]).toBe(releasesPageUrl('0.1.19'));
  });
});

describe('밖에서 온 글을 그리는 렌더러', () => {
  it('섞여 들어온 HTML 은 글자로, 그림은 부르지 않고, 링크는 눌리지 않게 그린다', () => {
    const html = renderToStaticMarkup(createElement(MemoMarkdown, {
      text: '### Added\n\n- **Bold.** \\<b\\> `a<b`\n- <img src=x onerror=alert(1)><script>alert(1)</script>\n- ![p](https://evil.example/p.png) [go](https://evil.example)',
    }));
    expect(html).toContain('<strong>Bold.</strong>');
    expect(html).toContain('&lt;b&gt;');
    expect(html).not.toMatch(/<(img|script|a)[\s>]/);
  });
});
