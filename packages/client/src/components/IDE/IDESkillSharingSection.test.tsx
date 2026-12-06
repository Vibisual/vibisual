import { createElement } from 'react';
import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SkillSharingEntry } from '@vibisual/shared';
import { IDESkillSharingSection } from './IDESkillSharingSection.js';
import { useSkillSharing, type SkillSharingOptions } from './useSkillSharing.js';
import type { EngineOnlySkill } from './skillImportList.js';

const fixture = vi.hoisted(() => ({ pane: { agentId: 'agent-a', activeSessionId: 'session-a' }, provider: 'codex-cli' as string | undefined }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('./idePane.js', () => ({ useIDEPaneKey: () => 'pane-a', readIDEPane: () => fixture.pane }));
vi.mock('../../stores/graphStore.js', () => ({ useGraphStore: { getState: () => ({
  agentConfigs: { [fixture.pane.agentId]: { provider: { kind: fixture.provider } } },
}) } }));

const skill: SkillSharingEntry = {
  id: 'source-1', name: 'review', description: 'Review the project', sourceProvider: 'claude',
  scope: 'project', sourcePath: '/project/.claude/skills/review', status: 'available', issues: [],
};
const onUse = vi.fn();
const onShared = vi.fn();
let view: ReactTestRenderer | undefined;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

function response(skills: SkillSharingEntry[] = [skill]): Response {
  return new Response(JSON.stringify({ ok: true, provider: 'codex', skills }));
}
function shared(status = 'shared', issues: string[] = []): Response {
  return new Response(JSON.stringify({ ok: true, result: { status, name: skill.name, path: '/project/.agents/skills/review', issues } }));
}
/** 스킬 칸이 하는 그대로 — 부모가 훅을 쥐고 목록에 상태를 내려 준다(탭 개수·머리줄 새로고침이 같은 한 벌을 본다). */
function SharingPane(props: SkillSharingOptions & { engineOnly?: EngineOnlySkill[] }): React.ReactElement {
  const sharing = useSkillSharing(props);
  return createElement(IDESkillSharingSection, { sharing, provider: props.provider, agentId: props.agentId, engineOnly: props.engineOnly ?? null });
}
function element(activeSessionId = 'session-a', agentId = 'agent-a', engineOnly?: EngineOnlySkill[]): React.ReactElement {
  return createElement(SharingPane, { agentId, activeSessionId, provider: 'codex', onUse, onShared, ...(engineOnly ? { engineOnly } : {}) });
}
/** 줄 단추 — 줄 전체가 하나의 단추이고, 알약이 그 동작(import·use·why·busy)을 말한다. */
function rowButton(id = 'source-1'): ReactTestInstance {
  return view!.root.find((node) => node.type === 'button' && node.props['data-import-id'] === id);
}
function rowButtons(): ReactTestInstance[] {
  return view!.root.findAll((node) => node.type === 'button' && typeof node.props['data-import-id'] === 'string');
}
function groupHeader(label: string): ReactTestInstance {
  return view!.root.find((node) => node.type === 'button' && node.props['aria-expanded'] !== undefined
    && node.findAll((child) => child.type === 'span' && child.children.includes(label)).length > 0);
}
function text(): string {
  return JSON.stringify(view!.toJSON());
}
async function render(engineOnly?: EngineOnlySkill[]): Promise<void> {
  await act(async () => { view = create(element('session-a', 'agent-a', engineOnly)); });
}
function deferredResponse(): { promise: Promise<Response>; resolve: (value: Response) => void } {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  fixture.pane = { agentId: 'agent-a', activeSessionId: 'session-a' };
  fixture.provider = 'codex-cli';
  onUse.mockReset(); onShared.mockReset();
  fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response());
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(async () => {
  await act(async () => { view?.unmount(); });
  view = undefined;
  vi.unstubAllGlobals();
});

describe('skill import tab — one click on a row imports and inserts', () => {
  it('imports by opaque source ID on a row click, inserts only after success, then offers Use', async () => {
    const pending = deferredResponse();
    fetchMock.mockResolvedValueOnce(response()).mockReturnValueOnce(pending.promise);
    await render();
    expect(text()).toContain('Review the project');
    expect(rowButton().props['data-import-action']).toBe('import');
    await act(async () => rowButton().props.onClick());
    expect(rowButton().props['data-import-action']).toBe('busy');
    expect(rowButton().props.disabled).toBe(true);
    expect(onUse).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/skill-sharing', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ agentId: 'agent-a', sourceId: 'source-1' }),
    }));
    await act(async () => pending.resolve(shared()));
    expect(onUse).toHaveBeenCalledExactlyOnceWith('review');
    expect(onShared).toHaveBeenCalledOnce();
    expect(rowButton().props['data-import-action']).toBe('use');
    expect(rowButton().props.disabled).toBe(false);
    expect(text()).toContain('ide.skillImport.done');
  });

  it('groups by what can be done — ready first, imported next, blocked and engine-only folded away', async () => {
    fetchMock.mockResolvedValueOnce(response([
      { ...skill, id: 'blocked', name: 'hooked', status: 'unsupported', issues: ['provider-hooks'] },
      { ...skill, id: 'done', name: 'already', status: 'shared' },
      { ...skill, id: 'ready', name: 'fresh', scope: 'global' },
    ]));
    await render([{ key: 'sys', name: 'imagegen', kind: 'system' }]);
    expect(rowButtons().map((node) => node.props['data-import-id'])).toEqual(['ready', 'done']);
    await act(async () => groupHeader('ide.skillImport.groupBlocked').props.onClick());
    await act(async () => groupHeader('ide.skillImport.groupEngineOnly').props.onClick());
    expect(rowButtons().map((node) => node.props['data-import-action'])).toEqual(['import', 'use', 'why', 'why']);
  });

  it('opens the reason on a blocked row instead of importing, and keeps advisory notes behind Details', async () => {
    fetchMock.mockResolvedValueOnce(response([
      { ...skill, status: 'unsupported', issues: ['provider-hooks'] },
      { ...skill, id: 'source-2', name: 'portable', issues: ['tool-dependency'] },
    ]));
    await render();
    expect(rowButton('source-2').props['data-import-action']).toBe('import');
    expect(text()).toContain('ide.skillImport.notes');
    expect(text()).not.toContain('ide.skillSharing.issues.tool-dependency');
    await act(async () => groupHeader('ide.skillImport.groupBlocked').props.onClick());
    await act(async () => rowButton().props.onClick());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(text()).toContain('ide.skillSharing.issues.provider-hooks');
    // 「가져올 수 있음」 묶음이 먼저 서므로 첫 번째 자세히가 portable 줄이다.
    const details = view!.root.findAll((node) => node.type === 'button' && node.props['aria-label'] === 'ide.skillImport.details');
    await act(async () => details[0]!.props.onClick());
    expect(text()).toContain('ide.skillSharing.issues.tool-dependency');
  });

  it('revalidates an already imported skill before use and says why when it is refused now', async () => {
    fetchMock.mockResolvedValueOnce(response([{ ...skill, status: 'shared' }])).mockResolvedValueOnce(shared('conflict', ['name-conflict']));
    await render();
    await act(async () => rowButton().props.onClick());
    expect(onUse).not.toHaveBeenCalled();
    expect(onShared).not.toHaveBeenCalled();
    // 줄은 접힌 「가져올 수 없음」으로 옮겨 가므로 머리에 이유가 선다.
    expect(text()).toContain('ide.skillImport.rejected');
    await act(async () => groupHeader('ide.skillImport.groupBlocked').props.onClick());
    expect(rowButton().props['data-import-action']).toBe('why');
  });

  it('retains a retryable load failure instead of claiming the list is empty', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 503 })).mockResolvedValueOnce(response());
    await render();
    expect(text()).toContain('ide.skillImport.loadFailed');
    expect(text()).not.toContain('ide.skillImport.empty');
    const retry = view!.root.findAllByType('button').find((node) => node.children.includes('ide.skillSharing.retry'))!;
    await act(async () => retry.props.onClick());
    expect(rowButton().props.disabled).toBe(false);
  });

  it('does not insert on failed import and can retry the same row', async () => {
    fetchMock.mockResolvedValueOnce(response()).mockResolvedValueOnce(new Response('', { status: 500 })).mockResolvedValueOnce(shared());
    await render();
    await act(async () => rowButton().props.onClick());
    expect(onUse).not.toHaveBeenCalled();
    expect(text()).toContain('ide.skillImport.importFailed');
    expect(rowButton().props.disabled).toBe(false);
    await act(async () => rowButton().props.onClick());
    expect(onUse).toHaveBeenCalledExactlyOnceWith('review');
  });

  it('says there is nothing to import only when the list was read and is empty', async () => {
    fetchMock.mockResolvedValueOnce(response([]));
    await render();
    expect(text()).toContain('ide.skillImport.empty');
  });

  it('does not insert if the active session changes before React rerenders', async () => {
    const pending = deferredResponse();
    fetchMock.mockResolvedValueOnce(response()).mockReturnValueOnce(pending.promise);
    await render();
    await act(async () => rowButton().props.onClick());
    fixture.pane.activeSessionId = 'session-b';
    await act(async () => pending.resolve(shared()));
    expect(onUse).not.toHaveBeenCalled();
    expect(onShared).not.toHaveBeenCalled();
  });

  it('does not apply a completed import to a switched agent', async () => {
    const pending = deferredResponse();
    fetchMock.mockResolvedValueOnce(response()).mockReturnValueOnce(pending.promise).mockResolvedValueOnce(response([]));
    await render();
    await act(async () => rowButton().props.onClick());
    fixture.pane = { agentId: 'agent-b', activeSessionId: 'session-b' };
    await act(async () => view!.update(element('session-b', 'agent-b')));
    await act(async () => pending.resolve(shared()));
    expect(onUse).not.toHaveBeenCalled();
    expect(onShared).not.toHaveBeenCalled();
    expect(text()).toContain('ide.skillImport.empty');
  });

  it('does not insert if the agent engine changes before React rerenders', async () => {
    const pending = deferredResponse();
    fetchMock.mockResolvedValueOnce(response()).mockReturnValueOnce(pending.promise);
    await render();
    await act(async () => rowButton().props.onClick());
    fixture.provider = undefined;
    await act(async () => pending.resolve(shared()));
    expect(onUse).not.toHaveBeenCalled();
    expect(onShared).not.toHaveBeenCalled();
  });

  it('ignores a stale list response after an agent switch', async () => {
    const pending = deferredResponse();
    fetchMock.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(response([]));
    await render();
    fixture.pane = { agentId: 'agent-b', activeSessionId: 'session-b' };
    await act(async () => view!.update(element('session-b', 'agent-b')));
    await act(async () => pending.resolve(response()));
    expect(text()).toContain('ide.skillImport.empty');
    expect(text()).not.toContain('Review the project');
  });

  it('ignores an import completion after the skills pane closes', async () => {
    const pending = deferredResponse();
    fetchMock.mockResolvedValueOnce(response()).mockReturnValueOnce(pending.promise);
    await render();
    await act(async () => rowButton().props.onClick());
    await act(async () => view!.unmount());
    await act(async () => pending.resolve(shared()));
    expect(onUse).not.toHaveBeenCalled();
    expect(onShared).not.toHaveBeenCalled();
  });
});
