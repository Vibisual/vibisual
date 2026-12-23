import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentAutoCompact, ClaudeAutoCompactState, SessionAutoCompact } from '@vibisual/shared';
import { AutoCompactChip } from './AutoCompactCard.js';
import { resolveAutoCompactNow, showsAutoCompact } from './autoCompactView.js';
import { useClaudeAutoCompactRev } from './useClaudeAutoCompact.js';

const translate = (key: string, opts?: Record<string, unknown>): string => {
  const short = key.replace('ide.statusBar.', '');
  return opts ? `${short}(${Object.values(opts).join(',')})` : short;
};
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: translate }) }));

/** §4 상태바 자동 압축 칸 — CLI 가 실제로 접는 자리를 보여 주고, 누르면 공통 설정이나 이 에이전트만의 값을 바꾼다. */

const AUTO: ClaudeAutoCompactState = {
  model: 'claude-opus-5-6', contextMax: 1_000_000,
  commonWindow: 'auto', commonEnabled: true, window: 'auto', windowFrom: 'default', enabled: true, enabledFrom: 'default',
  autoWindow: 400_000, effectiveWindow: 400_000, startsAt: 367_000, supported: true, cliVersion: '2.1.354',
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
    const body = JSON.parse(init.body ?? '{}') as { window?: ClaudeAutoCompactState['commonWindow']; enabled?: boolean; own?: AgentAutoCompact | null };
    puts.push(body);
    if (refuse) return { ok: false, status: refuse.status, json: async () => ({ error: refuse?.error }) };
    if (body.window !== undefined) {
      const { modelWindow: _cleared, ...rest } = server;
      server = { ...rest, commonWindow: body.window, window: body.window, windowFrom: 'user' };
    }
    if (body.enabled !== undefined) server = { ...server, commonEnabled: body.enabled, enabled: body.enabled, enabledFrom: 'user' };
    if (body.own !== undefined) server = { ...server, own: body.own ?? undefined };
    return { ok: true, status: 200, json: async () => server };
  }));
});
afterEach(() => {
  act(() => { view?.unmount(); });
  vi.unstubAllGlobals();
});

async function draw(props: Partial<React.ComponentProps<typeof AutoCompactChip>> = {}): Promise<void> {
  await act(async () => {
    view = create(<AutoCompactChip agentId="a1" model="claude-opus-5-6" measured={undefined} canOwn terminal={false} refresh="done" {...props} />, {
      createNodeMock: () => ({ scrollTop: 0, scrollHeight: 0, clientHeight: 0, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    });
  });
}
const textOf = (n: ReactTestInstance | string): string => typeof n === 'string' ? n : n.children.map(textOf).join('');
const chip = (): ReactTestInstance => view.root.findAll((n) => n.type === 'button' && n.props['aria-haspopup'] === 'dialog')[0]!;
const dialog = (): ReactTestInstance => view.root.find((n) => n.type === 'div' && n.props['role'] === 'dialog');
const pressed = (): string[] => dialog().findAll((n) => n.type === 'button' && n.props['aria-pressed'] === true).map(textOf);
const pickScope = async (label: string): Promise<void> => {
  await act(async () => { dialog().find((n) => n.type === 'button' && n.props['aria-pressed'] !== undefined && textOf(n) === label).props.onClick(); });
};
const radio = (label: string): ReactTestInstance => dialog().find((n) => n.props['role'] === 'radio' && textOf(n) === label);
async function open(): Promise<void> {
  await act(async () => {
    chip().props.onClick({ currentTarget: { getBoundingClientRect: () => ({ left: 300, top: 760, right: 420, bottom: 780 }) } });
  });
}

describe('칸', () => {
  it('접기 시작하는 문맥 크기를 적고, 떠 있는 CLI 의 답이 설정보다 먼저다', async () => {
    await draw({ measured: { enabled: true, window: 1_000_000, startsAt: 967_000 } });
    expect(textOf(chip())).toBe('autoCompact.chip(967K)');
    expect(chip().props.title).toContain('autoCompact.tip(967K,1M)');
  });

  it('실측이 없으면 설정으로 계산한 자리를 적고, 읽기 전에는 지어내지 않는다', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    await draw();
    expect(textOf(chip())).toBe('autoCompact.chip(…)');
    act(() => { view.unmount(); });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => AUTO })));
    await draw();
    expect(textOf(chip())).toBe('autoCompact.chip(367K)');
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

  it('저장했지만 아직 안 실린 값은 화살표 뒤에 언제부터인지와 함께 적는다', async () => {
    await draw({ measured: { ...measured, next: 1_000_000, hold: 'turn' } });
    expect(textOf(chip())).toBe('autoCompact.chip(367K)967K(modelPendingTurn)');
    act(() => { view.unmount(); });
    await draw({ measured: { ...measured, next: 'off', hold: 'background' } });
    expect(textOf(chip())).toBe('autoCompact.chip(367K)autoCompact.offShort(modelPendingBackground)');
    act(() => { view.unmount(); });
    await draw({ measured: { enabled: false, window: 400_000, next: 700_000 } });
    expect(textOf(chip())).toBe('autoCompact.off667K(modelPendingTurn)');
  });

  it('다른 창에서 바꾸거나 세션 상태가 바뀌면 다시 읽는다', async () => {
    await draw();
    expect(gets).toHaveLength(1);
    server = { ...AUTO, window: 700_000, effectiveWindow: 700_000, startsAt: 667_000 };
    await act(async () => { useClaudeAutoCompactRev.getState().bump(); });
    expect(gets).toHaveLength(2);
    expect(textOf(chip())).toBe('autoCompact.chip(667K)');
    await act(async () => {
      view.update(<AutoCompactChip agentId="a1" model="claude-opus-5-6" measured={undefined} canOwn terminal={false} refresh="running" />);
    });
    expect(gets).toHaveLength(3);
  });
});

describe('카드', () => {
  it('공통은 고르는 즉시 CLI 설정에 저장한다', async () => {
    await draw({ measured });
    await open();
    expect(pressed()).toEqual(['autoCompact.scope.common']);
    expect(radio('autoCompact.auto(400K)').props['aria-checked']).toBe(true);
    await act(async () => { radio('500K').props.onClick(); });
    expect(puts).toEqual([{ agentId: 'a1', model: 'claude-opus-5-6', window: 500_000 }]);
    expect(radio('500K').props['aria-checked']).toBe(true);
    // 이미 고른 값을 다시 누르면 저장하지 않는다.
    await act(async () => { radio('500K').props.onClick(); });
    expect(puts).toHaveLength(1);
  });

  it('이 에이전트만의 값은 따로 저장하고, 공통으로 되돌리면 null 을 보낸다', async () => {
    await draw({ measured });
    await open();
    await pickScope('autoCompact.scope.own');
    expect(radio('autoCompact.follow(400K)').props['aria-checked']).toBe(true);
    await act(async () => { radio('700K').props.onClick(); });
    await act(async () => { radio('autoCompact.offShort').props.onClick(); });
    await act(async () => { radio('autoCompact.follow(400K)').props.onClick(); });
    expect(puts.map((p) => p['own'])).toEqual([700_000, 'off', null]);
    expect(puts.every((p) => !('window' in p) && !('enabled' in p))).toBe(true);
    // 되돌린 뒤에도 고르던 갈피에 그대로 있다.
    expect(pressed()).toEqual(['autoCompact.scope.own']);
  });

  it('따로 정한 에이전트는 그 갈피로 열리고, 공통 갈피는 이 에이전트의 값이 이긴다고 적는다', async () => {
    server = { ...AUTO, own: 700_000, window: 700_000, windowFrom: 'agent', enabledFrom: 'agent', effectiveWindow: 700_000, startsAt: 667_000 };
    await draw();
    expect(chip().props.title).toContain('autoCompact.ownTip');
    await open();
    expect(pressed()).toEqual(['autoCompact.scope.own']);
    expect(radio('700K').props['aria-checked']).toBe(true);
    await pickScope('autoCompact.scope.common');
    // 켬과 창을 같은 자리가 이겨도 한 번만 적는다.
    expect(textOf(dialog()).split('autoCompact.overridden(autoCompact.place.agent)')).toHaveLength(2);
  });

  it('훅으로 잡은 세션에는 공통만 있다', async () => {
    await draw({ canOwn: false });
    await open();
    expect(pressed()).toEqual([]);
    expect(radio('autoCompact.auto(400K)').props['aria-checked']).toBe(true);
  });

  it('모델에만 남은 값이 이기고 있으면 알리고, 같은 공통 값을 다시 골라도 저장해 걷는다', async () => {
    server = { ...AUTO, modelWindow: 200_000, window: 200_000, windowFrom: 'user', effectiveWindow: 200_000, startsAt: 167_000 };
    await draw();
    await open();
    expect(textOf(dialog())).toContain('autoCompact.modelOverride(opus-5-6,200K)');
    await act(async () => { radio('autoCompact.auto(400K)').props.onClick(); });
    expect(puts).toEqual([{ agentId: 'a1', model: 'claude-opus-5-6', window: 'auto' }]);
    expect(textOf(dialog())).not.toContain('autoCompact.modelOverride');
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
      await act(async () => { dialog().find((n) => n.type === 'button' && textOf(n) === 'autoCompact.customApply').props.onClick(); });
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
    expect(radio('autoCompact.auto(400K)').props['aria-checked']).toBe(true);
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
      source: 'session', window: 400_000, startsAt: null, next: 967_000, hold: 'turn',
    });
  });
});
