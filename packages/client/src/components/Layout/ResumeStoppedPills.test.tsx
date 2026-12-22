import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectAgentCounts, ProjectInfo } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { listStoppedProjects } from './headerAgentCounts.js';
import { ResumeStoppedPills } from './ResumeStoppedPills.js';

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key.split('.').at(-1) }),
}));

/** §5.5 #17-47 (J) — 멈춘 것이 있을 때만 서고, 눌러 잇거나 `×` 로 확인하거나 숫자가 0 이 되면 사라진다. */

function counts(limited: number): ProjectAgentCounts {
  return { total: 1, active: 0, completed: 0, sessions: 5, running: 0, limited, background: 0 };
}
function project(name: string, parentProjectPath?: string): ProjectInfo {
  return { name, path: `/p/${name}`, ...(parentProjectPath ? { parentProjectPath } : {}) };
}

const ORIGINAL_FETCH = globalThis.fetch;
let calls: { url: string; body: unknown }[] = [];
let respondOk = true;
let view: ReactTestRenderer | undefined;

beforeEach(() => {
  calls = [];
  respondOk = true;
  globalThis.fetch = vi.fn(async (input: unknown, init?: RequestInit) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? '{}')) });
    return { ok: respondOk, json: async () => ({}) } as unknown as Response;
  }) as unknown as typeof fetch;
  useGraphStore.setState({
    activeProject: 'here',
    currentFolderId: null,
    worktreeProjects: {},
    subAgents: {},
    projects: { here: project('here'), there: project('there'), quiet: project('quiet') },
    projectAgentCounts: { here: counts(3), there: counts(2), quiet: counts(0) },
  });
});

afterEach(() => {
  act(() => view?.unmount());
  view = undefined;
  globalThis.fetch = ORIGINAL_FETCH;
});

function render(): ReactTestRenderer {
  act(() => { view = create(<ResumeStoppedPills />); });
  return view!;
}
function buttons(label: string) {
  return view!.root.findAll((n) => n.type === 'button' && n.props['aria-label'] === label);
}

describe('알약을 세울 프로젝트', () => {
  const projects = { a: project('a'), b: project('b'), wt: project('wt', '/p/a') };

  it('지금 보는 프로젝트가 먼저, 멈춘 것이 없는 프로젝트는 빠진다', () => {
    expect(listStoppedProjects({ counts: { a: counts(1), b: counts(4) }, projects, current: 'b', activeProject: 'b' }))
      .toEqual([{ name: 'b', count: 4, isCurrent: true }, { name: 'a', count: 1, isCurrent: false }]);
    expect(listStoppedProjects({ counts: { a: counts(0) }, projects, current: 'a', activeProject: 'a' })).toEqual([]);
  });

  it('워크트리 안을 보는 동안 부모 탭은 뺀다 — 같은 세션이 두 칸에 세어진다', () => {
    expect(listStoppedProjects({ counts: { a: counts(2), wt: counts(2) }, projects, current: 'wt', activeProject: 'a' }))
      .toEqual([{ name: 'wt', count: 2, isCurrent: true }]);
  });
});

describe('알약', () => {
  it('멈춘 세션이 없으면 아무것도 그리지 않고, 숫자가 0 이 되면 사라진다', () => {
    render();
    expect(buttons('resumeStoppedHint')).toHaveLength(2);
    act(() => useGraphStore.setState({ projectAgentCounts: { here: counts(0), there: counts(0) } }));
    expect(view!.toJSON()).toBeNull();
  });

  it('누르면 그 프로젝트만 잇는다', async () => {
    render();
    await act(async () => { buttons('resumeStoppedHint')[1]!.props.onClick(); });
    expect(calls).toEqual([{ url: '/api/usage-limit-resume', body: { project: 'there' } }]);
  });

  it('`×` 는 잇지 않고 확인만 보낸다', () => {
    render();
    act(() => { buttons('resumeStoppedDismiss')[0]!.props.onClick(); });
    expect(calls).toEqual([{ url: '/api/usage-limit-ack', body: { projects: ['here'] } }]);
  });

  it('보내지 못하면 그 알약이 말하고, 다시 누를 수 있다', async () => {
    respondOk = false;
    render();
    await act(async () => { buttons('resumeStoppedHint')[0]!.props.onClick(); });
    expect(buttons('resumeStoppedFailed')).toHaveLength(1);
    expect(buttons('resumeStoppedFailed')[0]!.props.disabled).toBe(false);
  });
});
