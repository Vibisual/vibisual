import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ko from '../../i18n/locales/ko.json';
import { CollapsiblePrompt, type PromptCommandState } from './CollapsiblePrompt.js';
import { PROMPT_HEAD_ROW, PROMPT_HEAD_TEXT } from './promptHeadRow.js';

vi.mock('../../stores/graphStore.js', () => ({ useGraphStore: (select: (state: Record<string, unknown>) => unknown) => select({ setCommandDispatchMode: vi.fn(), removeCommand: vi.fn() }) }));
vi.mock('../../hooks/usePopupDismiss.js', () => ({ useOutsidePressDismiss: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({
  i18n: { language: 'ko' },
  t: (key: string) => {
    const value = key.split('.').reduce<unknown>((node, part) => node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined, ko);
    return typeof value === 'string' ? value : key;
  },
}) }));

let view: ReactTestRenderer | undefined;
afterEach(() => { act(() => view?.unmount()); view = undefined; });

/** 머리 조각("나" 라벨)을 품은 줄과, 그 줄의 글자 칸(`ide-prompt-text`). */
function headRow(prompt: string, command?: PromptCommandState): { row: ReactTestInstance; text: ReactTestInstance | undefined } {
  act(() => { view = create(<CollapsiblePrompt prompt={prompt} command={command} submittedAt={1700000000000} />); });
  const label = view!.root.find((n) => n.type === 'span' && n.children[0] === ko.ide.streamRenderer.youTyped);
  const row = label.parent!;
  const text = row.children.find((c): c is ReactTestInstance => typeof c !== 'string' && String(c.props.className ?? '').includes('ide-prompt-text'));
  return { row, text };
}

describe('prompt head row in a narrow IDE window', () => {
  it.each([
    ['short static bubble', '짧은 한 줄 요청입니다', { status: 'executing' } as PromptCommandState],
    ['collapsible header', '첫 줄\n둘째 줄', { status: 'executing' } as PromptCommandState],
  ])('%s lets the text drop below the badges instead of squeezing to a few characters', (_name, prompt, command) => {
    const { row, text } = headRow(prompt, command);
    expect(String(row.props.className)).toContain(PROMPT_HEAD_ROW);
    expect(text).toBeDefined();
    expect(String(text!.props.className)).toContain(PROMPT_HEAD_TEXT);
    expect(String(text!.props.className)).not.toMatch(/(^|\s)flex-1(\s|$)/);
  });

  it('live follow-up header wraps its badges', () => {
    const { row } = headRow('따라붙는 덧말', { status: 'queued', dispatchMode: 'steer', agentId: 'a', commandId: 'c', liveDelivery: { state: 'waiting' } });
    expect(String(row.props.className)).toContain(PROMPT_HEAD_ROW);
  });

  it('text cell keeps a basis so flex-wrap can actually break the line', () => {
    expect(PROMPT_HEAD_ROW.split(' ')).toContain('flex-wrap');
    expect(PROMPT_HEAD_TEXT.split(' ')).toEqual(expect.arrayContaining(['min-w-0', 'grow', 'basis-40']));
  });
});
