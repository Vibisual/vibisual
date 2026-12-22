import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaudeAutoCompactState, SessionAutoCompact } from '@vibisual/shared';
import { AutoCompactChip } from './AutoCompactCard.js';
import { resolveAutoCompactNow, showsAutoCompact } from './autoCompactView.js';
import { useClaudeAutoCompactRev } from './useClaudeAutoCompact.js';

const translate = (key: string, opts?: Record<string, unknown>): string => {
  const short = key.replace('ide.statusBar.', '');
  return opts ? `${short}(${Object.values(opts).join(',')})` : short;
};
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: translate }) }));

/** §4 상태바 자동 압축 칸 — CLI 가 쓰는 값을 보여 주고, 누르면 CLI 자신의 설정을 바꾼다. */

const AUTO: ClaudeAutoCompactState = {
  model: 'claude-opus-5-6', contextMax: 1_000_000,
  userWindow: 'auto', userEnabled: true, window: 'auto', windowFrom: 'default', enabled: true, enabledFrom: 'default',
  effectiveWindow: 400_000, startsAt: 367_000, supported: true, cliVersion: '2.1.354',
};
const measured: SessionAutoCompact = { enabled: true, window: 400_000, startsAt: 367_000 };

let view: ReactTestRenderer;
let server: ClaudeAutoCompactState;
let refuse: { status: number; error: string } | null;
let puts: Record<string, unknown>[];
let gets: string[];

beforeEach(() => {
  server = { ...AUTO };
  refuse = null;
  puts = [];
  gets = [];
  vi.stubGlobal('window', Object.assign(Object.create(globalThis) as object, {
    innerWidth: 1200, innerHeight: 800, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  }));
  class FakeObserver { observe(): void {} disconnect(): void {} }
  vi.stubGlobal('ResizeObserver', FakeObserver);
  vi.stubGlobal('MutationObserver', FakeObserver);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method !== 'PUT') { gets.push(url); return { ok: true, status: 200, json: async () => server }; }
    const body = JSON.parse(init.body ?? '{}') as { window?: ClaudeAutoCompactState['userWindow']; enabled?: boolean };
    puts.push(body);
    if (refuse) return { ok: false, status: refuse.status, json: async () => ({ error: refuse?.error }) };
    if (body.window !== undefined) server = { ...server, userWindow: body.window, window: body.window, windowFrom: 'user' };
    if (body.enabled !== undefined) server = { ...server, userEnabled: body.enabled, enabled: body.enabled, enabledFrom: 'user' };
    return { ok: true, status: 200, json: async () => server };
  }));
});
afterEach(() => {
  act(() => { view?.unmount(); });
  vi.unstubAllGlobals();
});

async function draw(props: Partial<React.ComponentProps<typeof AutoCompactChip>> = {}): Promise<void> {
  await act(async () => {
    view = create(<AutoCompactChip agentId="a1" model="claude-opus-5-6" measured={undefined} terminal={false} refresh="done" {...props} />, {
      createNodeMock: () => ({ scrollTop: 0, scrollHeight: 0, clientHeight: 0, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    });
  });
}
const textOf = (n: ReactTestInstance | string): string => typeof n === 'string' ? n : n.children.map(textOf).join('');
const chip = (): ReactTestInstance => view.root.findAll((n) => n.type === 'button' && n.props['aria-haspopup'] === 'dialog')[0]!;
const dialog = (): ReactTestInstance => view.root.find((n) => n.type === 'div' && n.props['role'] === 'dialog');
const radio = (label: string): ReactTestInstance => dialog().find((n) => n.props['role'] === 'radio' && textOf(n) === label);
async function open(): Promise<void> {
  await act(async () => {
    chip().props.onClick({ currentTarget: { getBoundingClientRect: () => ({ left: 300, top: 760, right: 420, bottom: 780 }) } });
  });
}

describe('칸', () => {
  it('떠 있는 CLI 가 답한 창을 설정 파일보다 먼저 적는다', async () => {
    await draw({ measured: { enabled: true, window: 1_000_000, startsAt: 967_000 } });
    expect(textOf(chip())).toBe('autoCompact.chip(1M)');
    expect(chip().props.title).toContain('autoCompact.tip(967K)');
  });

  it('실측이 없으면 CLI 설정으로 계산한 창을 적고, 읽기 전에는 지어내지 않는다', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    await draw();
    expect(textOf(chip())).toBe('autoCompact.chip(…)');
    act(() => { view.unmount(); });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => AUTO })));
    await draw();
    expect(textOf(chip())).toBe('autoCompact.chip(400K)');
  });

  it('읽기에 실패하면 모른다고 적는다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })));
    await draw();
    expect(textOf(chip())).toBe('autoCompact.chip(modelUnknown)');
  });

  it('꺼져 있으면 꺼졌다고 적는다', async () => {
    await draw({ measured: { enabled: false, window: 400_000 } });
    expect(textOf(chip())).toBe('autoCompact.off');
  });

  it('저장했지만 아직 안 실린 창은 화살표 뒤에 언제부터인지와 함께 적는다', async () => {
    await draw({ measured: { ...measured, next: 1_000_000, hold: 'turn' } });
    expect(textOf(chip())).toBe('autoCompact.chip(400K)1M(modelPendingTurn)');
    act(() => { view.unmount(); });
    await draw({ measured: { ...measured, next: 'auto', hold: 'background' } });
    expect(textOf(chip())).toBe('autoCompact.chip(400K)autoCompact.auto(modelPendingBackground)');
  });

  it('다른 창에서 바꾸거나 세션 상태가 바뀌면 다시 읽는다', async () => {
    await draw();
    expect(gets).toHaveLength(1);
    server = { ...AUTO, window: 700_000, effectiveWindow: 700_000, startsAt: 667_000 };
    await act(async () => { useClaudeAutoCompactRev.getState().bump(); });
    expect(gets).toHaveLength(2);
    expect(textOf(chip())).toBe('autoCompact.chip(700K)');
    await act(async () => {
      view.update(<AutoCompactChip agentId="a1" model="claude-opus-5-6" measured={undefined} terminal={false} refresh="running" />);
    });
    expect(gets).toHaveLength(3);
  });
});

describe('카드', () => {
  it('고르는 즉시 그 모델의 CLI 설정에 저장한다', async () => {
    await draw({ measured });
    await open();
    expect(radio('autoCompact.auto').props['aria-checked']).toBe(true);
    await act(async () => { radio('500K').props.onClick(); });
    expect(puts).toEqual([{ agentId: 'a1', model: 'claude-opus-5-6', window: 500_000 }]);
    expect(radio('500K').props['aria-checked']).toBe(true);
    // 이미 고른 값을 다시 누르면 저장하지 않는다.
    await act(async () => { radio('500K').props.onClick(); });
    expect(puts).toHaveLength(1);
  });

  it('켬/끔은 창과 따로 저장하고, 꺼져 있으면 창 고르기를 잠근다', async () => {
    await draw({ measured });
    await open();
    await act(async () => { dialog().find((n) => n.props['role'] === 'switch').props.onClick(); });
    expect(puts).toEqual([{ agentId: 'a1', model: 'claude-opus-5-6', enabled: false }]);
    expect(radio('500K').props.disabled).toBe(true);
  });

  it('직접 입력은 하한·모델 창을 벗어나면 저장하지 않는다', async () => {
    await draw({ measured });
    await open();
    const submit = async (text: string): Promise<void> => {
      await act(async () => { dialog().findByType('input').props.onChange({ target: { value: text } }); });
      await act(async () => { dialog().findByType('form').props.onSubmit({ preventDefault: vi.fn() }); });
    };
    await submit('50k');
    await submit('2M');
    expect(puts).toHaveLength(0);
    expect(textOf(dialog())).toContain('autoCompact.customInvalid(100K,1M)');
    await submit('350k');
    expect(puts).toEqual([{ agentId: 'a1', model: 'claude-opus-5-6', window: 350_000 }]);
    // 단추에 없는 값은 입력칸에 남아 지금 무엇이 걸려 있는지 보인다.
    expect(dialog().findByType('input').props.value).toBe('350K');
  });

  it('저장에 실패하면 이유를 적고 고른 표시는 그대로 둔다', async () => {
    refuse = { status: 409, error: 'settings-unreadable' };
    await draw({ measured });
    await open();
    await act(async () => { radio('500K').props.onClick(); });
    expect(textOf(dialog())).toContain('autoCompact.errorUnreadable');
    expect(radio('autoCompact.auto').props['aria-checked']).toBe(true);
  });

  it('더 높은 자리가 이기면 어느 자리인지 적는다', async () => {
    server = { ...AUTO, window: 300_000, windowFrom: 'project', enabled: false, enabledFrom: 'env' };
    await draw({ measured });
    await open();
    expect(textOf(dialog())).toContain('autoCompact.overridden(autoCompact.place.project)');
    expect(textOf(dialog())).toContain('autoCompact.overridden(autoCompact.place.env)');
  });

  it('모델별 창을 모르는 CLI 면 잠그고 이유를 적는다', async () => {
    server = { ...AUTO, supported: false, cliVersion: '2.1.200' };
    await draw();
    await open();
    expect(radio('500K').props.disabled).toBe(true);
    expect(textOf(dialog())).toContain('autoCompact.unsupported(2.1.200,2.1.288)');
  });

  it('언제부터 바뀌는지는 세션을 여는 방식이 정한다', async () => {
    await draw({ measured });
    await open();
    expect(textOf(dialog())).toContain('autoCompact.applyNextTurn');
    act(() => { view.unmount(); });
    await draw({ terminal: true });
    await open();
    expect(textOf(dialog())).toContain('autoCompact.applyTerminal');
    expect(textOf(dialog())).toContain('autoCompact.fromSettings');
  });
});

describe('판정', () => {
  it('Claude CLI 설정을 읽는 버블에만 뜬다', () => {
    expect(showsAutoCompact({})).toBe(true);
    expect(showsAutoCompact({ executionMode: 'interactive-terminal' })).toBe(true);
    expect(showsAutoCompact({ providerKind: 'codex-cli' })).toBe(false);
    expect(showsAutoCompact({ executionMode: 'interactive-terminal', cliKind: 'codex' })).toBe(false);
    // 헤드리스로 되돌린 버블에 남은 옛 CLI 갈래는 보지 않는다.
    expect(showsAutoCompact({ executionMode: 'headless', cliKind: 'codex' })).toBe(true);
  });

  it('실패를 기본값으로 채우지 않는다', () => {
    expect(resolveAutoCompactNow(undefined, 'failed')).toBeNull();
    expect(resolveAutoCompactNow(undefined, null)).toBeNull();
    expect(resolveAutoCompactNow({ enabled: false, window: 400_000, next: 1_000_000 }, AUTO)).toEqual({
      source: 'session', enabled: false, window: 400_000, startsAt: null,
    });
  });
});
