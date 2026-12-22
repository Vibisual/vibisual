import { useGraphStore } from '../../stores/graphStore.js';
import type { EditorDoc } from './useEditorDocs.js';

/**
 * §9 (E) — 편집창이 **닫히지 않은 채** 내려갈 때(판이 오류로 죽음) 저장하지 않은 초안을 맡았다가 다시 설 때 돌려준다.
 * 닫힌 판의 초안은 맡지 않는다 — 버리겠다고 답한 글이 되살아나면 안 된다. 창이 사는 동안의 메모리일 뿐 디스크에 쓰지 않는다.
 */
interface RescuedDocs {
  readonly owner: string | null;
  readonly rootPath: string;
  readonly docs: Readonly<Record<string, EditorDoc>>;
}

const rescued = new Map<string, RescuedDocs>();

/** 그 판에 지금 열려 있는 탭(접어 둔 세션의 탭 포함)이 저장할 것이 있다고 적혀 있는가. 판이 닫혔으면 undefined. */
function openTabs(paneKey: string): Map<string, boolean> | undefined {
  const pane = useGraphStore.getState().ideOverlays[paneKey];
  if (!pane) return undefined;
  const files = [...Object.values(pane.editorTabsBySession).flatMap((stash) => stash.files), ...pane.editorFiles];
  return new Map(files.map((file) => [file.relPath, file.dirty === true]));
}

/** 그 판의 지금 주인. 같은 슬롯을 다른 에이전트가 이어받으면 앞 주인의 초안은 남의 것이다. */
export function editorDocsOwner(paneKey: string): string | null {
  return useGraphStore.getState().ideOverlays[paneKey]?.agentId ?? null;
}

/** 편집창이 내려갈 때 부른다(`owner` 는 섰을 때의 주인). 판이 그 주인 것으로 아직 열려 있으면 저장하지 않은 문서만 맡는다. */
export function rescueEditorDocs(paneKey: string, owner: string | null, rootPath: string | null, docs: Readonly<Record<string, EditorDoc>>): void {
  const tabs = openTabs(paneKey);
  if (!tabs || rootPath === null || editorDocsOwner(paneKey) !== owner) return;
  const kept = Object.entries(docs)
    .filter(([path, doc]) => tabs.has(path) && doc.status === 'ready' && doc.draft !== doc.diskText)
    // 보내던 저장의 답은 이 판이 받지 못한다 — 다시 저장할 수 있게 푼다(그새 저장됐으면 판본 대조가 묻는다).
    .map(([path, doc]): [string, EditorDoc] => [path, { ...doc, saving: false }]);
  if (kept.length === 0) return;
  rescued.set(paneKey, { owner, rootPath, docs: Object.fromEntries(kept) });
  // 판이 죽어 있는 동안의 [닫기]는 이 표시만 보고 버리기 확인을 묻는다.
  for (const [path] of kept) useGraphStore.getState().setIDEEditorFileDirty(path, true, paneKey);
}

/** 맡아 둔 초안. 그사이 닫았다 다시 연 탭(저장할 것 없음)의 것은 돌려주지 않는다. */
export function peekRescuedEditorDocs(paneKey: string | undefined, rootPath: string | null): Record<string, EditorDoc> {
  const held = paneKey === undefined ? undefined : rescued.get(paneKey);
  if (paneKey === undefined || !held || held.rootPath !== rootPath || held.owner !== editorDocsOwner(paneKey)) return {};
  const tabs = openTabs(paneKey);
  return Object.fromEntries(Object.entries(held.docs).filter(([path]) => tabs?.get(path) === true));
}

/** 편집창이 실제로 선 뒤에 비운다 — 렌더 중에 비우면 그 렌더가 또 죽을 때 초안을 잃는다. */
export function dropRescuedEditorDocs(paneKey: string): void {
  rescued.delete(paneKey);
}
