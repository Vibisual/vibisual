import { useRef, useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { editorWebTab } from '../../stores/editorOpener.js';
import { copyEditorTab, switchEditorTabScope, type EditorTabStash } from '../../stores/editorTabScope.js';
import type { IDEEditorFile } from '../../stores/graphStore.js';
import { EditorPreviewPages } from './EditorPreviewPages.js';
import { useRetainedPreviewPanes, useRetainedPreviewTabs } from './retainedPreviewPanes.js';

vi.mock('./idePane.js', () => ({ useIDEPaneActions: () => ({}) }));
vi.mock('./IDEWebPagePane.js', () => ({ IDEWebPagePane: Preview }));
vi.mock('./IDEHtmlPreview.js', () => ({ IDEHtmlPreview: Preview }));

function Preview(props: { visible: boolean; onControlChange: (on: boolean) => void }) {
  const document = useRef({ currentUrl: '/', input: '' });
  const [enabled, setEnabled] = useState(false);
  return <button data-page={document.current} hidden={!props.visible} onClick={() => {
    setEnabled(!enabled);
    props.onControlChange(!enabled);
  }}>
    Preview
  </button>;
}

const pane = 'project::ide';
let view: ReactTestRenderer;

function Tabs({ files, stashes = {}, selected }: {
  files: IDEEditorFile[]; stashes?: Record<string, EditorTabStash>; selected: IDEEditorFile | null;
}) {
  const retained = useRetainedPreviewTabs(pane);
  const panes = useRetainedPreviewPanes();
  return <div data-retained={panes.has(pane)}>
    <EditorPreviewPages pane={pane} root="/project" files={files} stashes={stashes} selected={selected}
      retained={retained} docs={{}} visible barHidden={false} />
  </div>;
}

const pages = () => view.root.findAllByType('button');
const visible = () => pages().find((p) => !p.props.hidden)!;
function toggle() {
  act(() => visible().props.onClick());
}

afterEach(() => {
  act(() => view.unmount());
});

describe('editor preview document lifetime', () => {
  it('preserves the enabled document across tabs and empty sessions, and releases it on close', () => {
    const tab = editorWebTab('https://example.org/');
    const file = { relPath: 'index.html', absPath: '/project/index.html', name: 'index.html' };
    act(() => { view = create(<Tabs files={[tab, file]} selected={tab} />); });
    const original = visible().props['data-page'];
    original.currentUrl = '/discover';
    original.input = 'work in progress';
    toggle();
    act(() => view.update(<Tabs files={[tab, file]} selected={file} />));
    expect(pages()).toHaveLength(2);
    expect(visible().props['data-page']).not.toBe(original);
    const stash = { first: { files: [copyEditorTab(tab), file], activePath: tab.relPath } };
    act(() => view.update(<Tabs files={[]} stashes={stash} selected={null} />));
    expect(pages()).toHaveLength(1);
    expect(visible()).toBeUndefined();
    const independent = editorWebTab(tab.webUrl!);
    act(() => view.update(<Tabs files={[independent]} stashes={stash} selected={independent} />));
    expect(visible().props['data-page']).not.toBe(original);
    const restored = copyEditorTab(stash.first.files[0]!);
    act(() => view.update(<Tabs files={[restored]} selected={restored} />));
    expect(visible().props['data-page']).toBe(original);
    expect(original).toEqual({ currentUrl: '/discover', input: 'work in progress' });
    act(() => view.update(<Tabs files={[]} selected={null} />));
    expect(pages()).toHaveLength(0);
    expect(view.root.findByProps({ 'data-retained': false })).toBeTruthy();
  });

  it('releases the HTML document after control is turned off and another tab is selected', () => {
    const file = { relPath: 'index.html', absPath: '/project/index.html', name: 'index.html' };
    act(() => { view = create(<Tabs files={[file]} selected={file} />); });
    const original = visible().props['data-page'];
    toggle();
    act(() => view.update(<Tabs files={[file]} selected={null} />));
    expect(pages()[0]!.props['data-page']).toBe(original);
    act(() => view.update(<Tabs files={[file]} selected={file} />));
    toggle();
    act(() => view.update(<Tabs files={[file]} selected={null} />));
    expect(pages()).toHaveLength(0);
  });

  it('releases a closed pinned page even when its address is saved in the previous session', () => {
    const tab = editorWebTab('https://example.org/');
    const scope = { editorFiles: [tab], activeEditorPath: tab.relPath, editorTabsBySession: {}, editorPinned: true };
    act(() => { view = create(<Tabs files={scope.editorFiles} selected={tab} />); });
    const original = visible().props['data-page'];
    toggle();
    const next = switchEditorTabScope(scope, 'first', 'second');
    act(() => view.update(<Tabs files={next.editorFiles} stashes={next.editorTabsBySession} selected={next.editorFiles[0]!} />));
    expect(visible().props['data-page']).toBe(original);
    act(() => view.update(<Tabs files={[]} stashes={next.editorTabsBySession} selected={null} />));
    expect(pages()).toHaveLength(0);
  });
});
