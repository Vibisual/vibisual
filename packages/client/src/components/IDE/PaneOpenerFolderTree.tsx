import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WorkspaceEntry } from '@vibisual/shared';
import { flattenExplorerRows } from './explorerModel.js';
import { IDEExplorerTree } from './IDEExplorerTree.js';
import { useWorkspaceExplorer, workspaceAbsPath } from './useWorkspaceExplorer.js';

/**
 * §5.5 #17-27 ⑱ (d) — 사이드바가 없는 자리(⑳ 파일 창 · 에이전트 없는 판)의 [폴더 따라 찾기].
 * 사이드바 탐색기와 같은 트리·같은 데이터 훅을 빈 탭 본문에 세운다(새 트리 ❌). 고르기만 한다 —
 * 만들기·이름 바꾸기·옮기기·지우기는 사이드바 탐색기의 몫이라 여기서는 손잡이를 비워 둔다.
 */

const NOOP = (): void => {};
const NEVER_DROP = (): boolean => false;

export const PaneOpenerFolderTree = memo(function PaneOpenerFolderTree({ rootPath, onPick }: {
  rootPath: string;
  /** 파일을 눌렀다 — 이 빈 탭이 그 파일 탭이 된다. */
  onPick: (relPath: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { cache, expanded, loading, truncated, failed, rootError, toggleDir } = useWorkspaceExplorer(rootPath);
  const rows = useMemo(() => flattenExplorerRows(cache, expanded), [cache, expanded]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const select = useCallback((relPath: string): void => {
    setSelectedPath(relPath);
    onPick(relPath);
  }, [onPick]);

  const takePath = useCallback((relPath: string): void => {
    setCopiedPath(relPath);
    void navigator.clipboard?.writeText(workspaceAbsPath(rootPath, relPath)).catch(() => { /* 복사 거부는 조용히 */ });
  }, [rootPath]);

  // 우리 메뉴가 없는 자리 — 브라우저 기본 메뉴도 띄우지 않는다(사이드바 트리와 같은 손맛).
  const blockMenu = useCallback((e: React.MouseEvent, _entry: WorkspaceEntry): void => { e.preventDefault(); }, []);

  if (rootError) {
    return <p className="px-3 py-4 text-center text-[12px] text-gray-500">{t('ide.paneOpener.error')}</p>;
  }
  return (
    <IDEExplorerTree
      rows={rows}
      cache={cache}
      expanded={expanded}
      loading={loading}
      truncated={truncated}
      failed={failed}
      selectedPath={selectedPath}
      copiedPath={copiedPath}
      insertsIntoInput={false}
      draft={null}
      onToggleDir={toggleDir}
      onSelectFile={select}
      onOpenFile={select}
      onTakePath={takePath}
      onEntryDragStart={NOOP}
      onEntryDragEnd={NOOP}
      canDropInto={NEVER_DROP}
      onEntryDrop={NOOP}
      onContextMenu={blockMenu}
      onRenameRequest={NOOP}
      onDeleteRequest={NOOP}
      onDraftCommit={NOOP}
      onDraftCancel={NOOP}
    />
  );
});
