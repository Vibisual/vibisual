import type { ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_IDE_OVERLAY, useGraphStore } from '../../stores/graphStore.js';
import { answerAppDialog, getAppDialog } from '../../utils/appDialog.js';
import { AreaErrorBoundary } from '../Layout/AreaErrorBoundary.js';
import { useEditorDocs, type EditorDocsApi } from './useEditorDocs.js';

const PANE = 'draft-rescue-project';
const fetchMock = vi.fn<typeof fetch>();
let view: ReactTestRenderer | undefined;
let api: EditorDocsApi;
let broken: boolean;

function Editor({ root }: { root: string }): null {
  api = useEditorDocs(root, PANE);
  if (broken) throw new Error('editor failed');
  return null;
}
function Host({ root = '/project' }: { root?: string }): ReactElement | null {
  const pane = useGraphStore((s) => s.ideOverlays[PANE]);
  if (!pane) return null;
  return (
    <AreaErrorBoundary area="ide-pane:test" onClose={() => useGraphStore.getState().closeIDEOverlay(PANE)}>
      <Editor key={pane.agentId} root={root} />
    </AreaErrorBoundary>
  );
}
const pane = () => useGraphStore.getState().ideOverlays[PANE];
const file = (relPath: string) => ({ relPath, name: relPath, absPath: `/project/${relPath}` });
const setPane = (agentId: string): void => useGraphStore.setState({
  ideOverlays: { [PANE]: { ...DEFAULT_IDE_OVERLAY, paneKey: PANE, projectId: PANE, agentId, editorFiles: [file('note.txt')], editorTabsBySession: {} } },
});
const press = async (action: string): Promise<void> => { await act(async () => { (view!.root.findByProps({ 'data-area-action': action }).props.onClick as () => void)(); }); };
async function edit(draft: string): Promise<void> {
  await act(async () => { view = create(<Host />); });
  await act(async () => { api.ensureLoaded('note.txt'); });
  act(() => { api.setDraft('note.txt', draft); });
}
/** 이 글자를 친 바로 그 렌더에서 편집창이 죽게 한다. */
async function crashWhileTyping(draft: string): Promise<void> {
  broken = true;
  await act(async () => { api.setDraft('note.txt', draft); });
  broken = false;
}

beforeEach(() => {
  broken = false;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  useGraphStore.setState({ activeProject: PANE, closedIDEEditorTabs: [] });
  setPane('agent');
  fetchMock.mockReset().mockImplementation(async (_url, init) => new Response(JSON.stringify(init?.method === 'PUT'
    ? { mtimeMs: 2, revision: 'rev-2', size: 9, readOnly: false }
    : { text: 'disk', mtimeMs: 1, revision: 'rev-1', size: 4, eol: 'lf', binary: false, truncated: false, image: false, readOnly: false })));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(async () => {
  const dialog = getAppDialog();
  if (dialog) await act(async () => { answerAppDialog(dialog.id, false); });
  await act(async () => { view?.unmount(); });
  view = undefined;
  useGraphStore.setState({ ideOverlays: {}, activeProject: null });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('판이 오류로 내려갈 때의 저장 안 한 초안', () => {
  it('다시 시도하면 죽는 순간에 친 글자까지 돌아오고 그대로 저장된다', async () => {
    await edit('고치던');
    await crashWhileTyping('고치던 글');
    expect(view!.root.findAllByProps({ role: 'alert' })).toHaveLength(1);
    await press('retry');
    expect(api.docs['note.txt']).toMatchObject({ draft: '고치던 글', diskText: 'disk', saving: false });
    await act(async () => { api.save('note.txt'); });
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(put?.[1]?.body))).toMatchObject({ text: '고치던 글', baseRevision: 'rev-1' });
    expect(api.docs['note.txt']?.diskText).toBe('고치던 글');
  });

  it('죽은 판을 닫을 때도 버릴지 먼저 묻고, 취소하면 초안이 남는다', async () => {
    await edit('고치던');
    await crashWhileTyping('고치던 글');
    await press('close');
    expect(getAppDialog()).not.toBeNull();
    expect(pane()).toBeDefined();
    await act(async () => { answerAppDialog(getAppDialog()!.id, false); });
    await press('retry');
    expect(api.docs['note.txt']?.draft).toBe('고치던 글');
  });

  it('버리고 닫은 초안은 같은 파일을 다시 열어도 되살아나지 않는다', async () => {
    await edit('버릴');
    await crashWhileTyping('버릴 글');
    await press('close');
    await act(async () => { answerAppDialog(getAppDialog()!.id, true); });
    expect(pane()).toBeUndefined();
    await act(async () => { setPane('agent'); });
    await act(async () => { api.ensureLoaded('note.txt'); });
    expect(api.docs['note.txt']?.draft).toBe('disk');
  });

  it('같은 자리를 다른 에이전트가 이어받으면 앞 초안도, 저장할 것이 있다는 표시도 넘기지 않는다', async () => {
    await edit('앞 에이전트의 글');
    await act(async () => { setPane('other'); });
    expect(pane()?.editorFiles[0]?.dirty).toBeFalsy();
    await act(async () => { api.ensureLoaded('note.txt'); });
    expect(api.docs['note.txt']?.draft).toBe('disk');
  });

  it('고친 것이 없으면 아무것도 맡지 않고 디스크에서 새로 읽는다', async () => {
    await edit('disk');
    broken = true;
    await act(async () => { view!.update(<Host root="/project" />); });
    broken = false;
    await press('retry');
    expect(pane()?.editorFiles[0]?.dirty).toBeFalsy();
    expect(api.docs['note.txt']).toBeUndefined();
  });
});
