import { createElement } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ManagedEngineStatus, StreamDriftEntry } from '@vibisual/shared';
import { ClaudeCompatNotice } from './ClaudeCompatNotice.js';

vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown> & { defaultValue?: string }) => {
      let text = options?.defaultValue ?? key;
      for (const [k, v] of Object.entries(options ?? {})) text = text.replace(`{{${k}}}`, String(v));
      return text;
    },
    i18n: { language: 'en' },
  }),
}));

/** §4 (CLI 사양 추종) (7)(8) — Version 탭 호환 칸: 서버가 대조한 것이 있을 때만 서고, 없으면 자리도 차지하지 않는다. */

let view: ReactTestRenderer | undefined;
afterEach(async () => {
  await act(async () => { view?.unmount(); });
  view = undefined;
});

const textOf = (node: ReactTestInstance): string =>
  node.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('');

async function mount(toolCheck: ManagedEngineStatus['toolCheck'], streamDrift: StreamDriftEntry[] | undefined): Promise<void> {
  await act(async () => {
    view = create(createElement(ClaudeCompatNotice, { toolCheck, streamDrift }));
  });
}

const drift = (kind: StreamDriftEntry['kind'], name: string, count: number): StreamDriftEntry => ({ kind, name, count, firstSeenAt: 1, lastSeenAt: 2 });

describe('ClaudeCompatNotice', () => {
  it('어긋난 것이 없으면 아무것도 그리지 않는다(빈 대조 · 기록 없음 · 빈 목록)', async () => {
    await mount(undefined, undefined);
    expect(view!.toJSON()).toBeNull();
    await mount({ version: '2.1.334', probedAt: 1, missingTools: [] }, []);
    expect(view!.toJSON()).toBeNull();
  });

  it('우리 목록에 없는 도구는 판과 이름을 함께 보인다', async () => {
    await mount({ version: '2.1.334', probedAt: 1, missingTools: ['BrandNewTool', 'OtherTool'] }, undefined);
    const text = textOf(view!.root);
    expect(text).toContain('Claude Code 2.1.334');
    expect(text).toContain('BrandNewTool, OtherTool');
  });

  it('버린 출력 종류는 횟수와 함께, 블록 종류는 assistant: 를 붙여 줄 종류와 가린다', async () => {
    await mount(undefined, [drift('line', 'rate_window', 3), drift('block', 'image', 1)]);
    const text = textOf(view!.root);
    expect(text).toContain('rate_window ×3');
    expect(text).toContain('assistant:image ×1');
  });

  it('둘 다 있으면 두 줄 모두 보이고, 아이콘은 이모지가 아닌 SVG 다', async () => {
    await mount({ version: '2.1.334', probedAt: 1, missingTools: ['BrandNewTool'] }, [drift('line', 'x', 1)]);
    expect(view!.root.findAllByType('svg')).toHaveLength(2);
  });
});
