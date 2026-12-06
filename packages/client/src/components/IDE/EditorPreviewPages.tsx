import { memo, useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import type { IDEEditorFile } from '../../stores/graphStore.js';
import { editorWebTab } from '../../stores/editorOpener.js';
import { editorTabInstance, type EditorTabStash } from '../../stores/editorTabScope.js';
import { useIDEPaneActions } from './idePane.js';
import { IDEHtmlPreview } from './IDEHtmlPreview.js';
import { IDEWebPagePane } from './IDEWebPagePane.js';
import { openExternally } from './openWorkspaceTarget.js';
import { setPreviewRetained } from './retainedPreviewPanes.js';
import type { EditorDoc } from './useEditorDocs.js';

interface PreviewPageProps {
  pane: string;
  root: string | null;
  file: IDEEditorFile;
  visible: boolean;
  barHidden: boolean;
  mtimeMs: number | undefined;
}

const PreviewPage = memo(function PreviewPage({ pane, root, file, visible, barHidden, mtimeMs }: PreviewPageProps) {
  const id = editorTabInstance(file);
  const { fillPaneOpener } = useIDEPaneActions();
  // 다른 프로젝트를 보는 동안 편집기의 문서 목록과 루트가 비어도 이 탭은 처음 연 프로젝트에 속한다.
  const lastRoot = useRef(root);
  const lastMtime = useRef(mtimeMs ?? 0);
  if (root && (visible || lastRoot.current === null)) lastRoot.current = root;
  if (root === lastRoot.current && mtimeMs !== undefined) lastMtime.current = mtimeMs;
  const pageRoot = lastRoot.current;
  const controlChanged = useCallback((enabled: boolean) => setPreviewRetained(pane, id, enabled), [pane, id]);
  useLayoutEffect(() => () => setPreviewRetained(pane, id, false), [pane, id]);
  const controls = { visible, barHidden, onControlChange: controlChanged };
  return (
    <div
      className={visible ? 'flex min-h-0 flex-1 flex-col' : 'invisible pointer-events-none absolute inset-0 flex flex-col overflow-hidden'}
      aria-hidden={!visible}
      {...(!visible ? { inert: '' } : {})}
    >
      {file.webUrl ? (
        <IDEWebPagePane {...controls} root={pageRoot} url={file.webUrl} onNavigate={(url) => fillPaneOpener(file.relPath, editorWebTab(url))} />
      ) : pageRoot !== null && (
        <IDEHtmlPreview {...controls} root={pageRoot} relPath={file.relPath} mtimeMs={lastMtime.current}
          onOpenExternal={() => { void openExternally(file.absPath); }} />
      )}
    </div>
  );
});

interface EditorPreviewPagesProps {
  pane: string;
  root: string | null;
  files: IDEEditorFile[];
  stashes: Record<string, EditorTabStash>;
  selected: IDEEditorFile | null;
  retained: ReadonlySet<number>;
  docs: Record<string, EditorDoc>;
  visible: boolean;
  barHidden: boolean;
}

export function EditorPreviewPages({ pane, root, files, stashes, selected, retained, docs, visible, barHidden }: EditorPreviewPagesProps) {
  const pages = useMemo(() => {
    const open = new Map<number, IDEEditorFile>();
    if (retained.size) {
      for (const group of [files, ...Object.values(stashes).map((stash) => stash.files)]) {
        for (const file of group) {
          const id = editorTabInstance(file);
          if (retained.has(id)) open.set(id, file);
        }
      }
    }
    if (selected) open.set(editorTabInstance(selected), selected);
    // DOM 재배치도 iframe 문서를 다시 연다. 선택·세션 변경으로 형제 순서가 바뀌지 않게 한다.
    return [...open].sort(([a], [b]) => a - b);
  }, [files, stashes, selected, retained]);
  const selectedId = selected ? editorTabInstance(selected) : null;
  return <>{pages.map(([id, file]) => {
    const doc = docs[file.relPath];
    return (
      <PreviewPage key={id} pane={pane} root={root} file={file}
        mtimeMs={doc?.status === 'ready' ? doc.mtimeMs : undefined}
        visible={visible && id === selectedId} barHidden={barHidden} />
    );
  })}</>;
}
