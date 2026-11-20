import { useEffect, useMemo, useReducer, useRef } from 'react';
import { insertMemoImages, memoImageInsertionPoint, memoImageMarkdown, replaceMemoImageAsset } from '../memoImages.js';
import type { MemoAttachment, MemoNote } from '../types.js';
import { errorCode, MemoAPIError } from './api.js';
import type { MemoBodyAnchor } from './editorSession.js';
import { makePreview } from './mediaPreview.js';
import { MemoUploads, type MemoUpload } from './uploads.js';
import type { useMemos } from './useMemos.js';

type Memos = ReturnType<typeof useMemos>;
/** 올리기 줄을 화면에 묶는다. 올리는 동안 편집을 막지 않고, 확정만 저장 줄에 끼운다. */
export function useMemoUploads(memos: Memos): {
  uploads: readonly MemoUpload[]; queue: (noteId: string, files: readonly File[], at?: number) => void; retry: (id: string) => void; cancel: (id: string) => void;
  replace: (noteId: string, asset: MemoAttachment, png: Blob) => Promise<void>;
} {
  const { api, editor } = memos;
  const [, redraw] = useReducer((value: number) => value + 1, 0);
  const refresh = useRef(memos.refresh); refresh.current = memos.refresh;
  const queue = useMemo(() => new MemoUploads(api, async (noteId, payload, anchor) => {
    const path = `/notes/${noteId}`;
    const assetId = `asset-${String(payload['requestId']).slice(4)}`;
    let alreadyAttached = false;
    const finalize = (base: MemoNote): Promise<MemoNote> => {
      alreadyAttached = base.attachments.some(item => item.id === assetId);
      return api.request<MemoNote>(`${path}/assets`, 'POST', {
        ...payload, baseVersion: base.version, ...(anchor ? { inlineAt: anchor.at(base.body) } : {}),
      });
    };
    const replaced = payload['replace'];
    const transform = anchor ? (body: string, note: MemoNote): string => {
      if (alreadyAttached || note.requestId !== payload['requestId']) return body;
      const asset = note.attachments.find(item => item.id === assetId);
      if (!asset) return body;
      const at = memoImageInsertionPoint(body, anchor.at(body));
      const inserted = insertMemoImages(body, at, [memoImageMarkdown(asset)]);
      anchor.advance(body, at, inserted.value, inserted.end);
      return inserted.value;
    } : typeof replaced === 'string' ? (body: string, note: MemoNote): string =>
      note.requestId === payload['requestId'] && note.attachments.some(item => item.id === assetId)
        ? replaceMemoImageAsset(body, replaced, assetId) : body : undefined;
    if (anchor && editor.note?.id === noteId) {
      while (editor.composing) await editor.afterComposition();
      if (editor.note?.id === noteId && editor.dirty && !await editor.flush()) throw new MemoAPIError(editor.error || 'save-failed');
    }
    const finalizeInactive = async (): Promise<MemoNote> => {
      const target = await api.request<MemoNote>(path);
      const saved = await finalize(target);
      transform?.(target.body, saved);
      return saved;
    };
    // 메모를 옮겨 가도 남은 그림들은 앞서 붙인 그림의 뒤에 선다.
    const note = editor.note?.id === noteId
      ? await editor.sideWrite(async base => {
        if (base.id !== noteId) return finalizeInactive();
        const saved = await finalize(base);
        if (editor.note?.id !== noteId) transform?.(base.body, saved);
        return saved;
      }, transform)
      : await finalizeInactive();
    void refresh.current();
    return note;
  }, makePreview), [api, editor]);
  useEffect(() => { queue.changed = redraw; return () => { queue.changed = () => undefined; queue.stop(); }; }, [queue]);
  const setError = useRef(memos.setError); setError.current = memos.setError;
  const replace = async (noteId: string, asset: MemoAttachment, png: Blob): Promise<void> => {
    // 구운 결과는 PNG 다. 이름은 확장자만 바꿔 어느 그림의 편집본인지 남긴다.
    const file = new File([png], `${asset.name.replace(/.[^.]*$/, '')}.png`, { type: 'image/png' });
    setError.current('');
    try { await queue.replace(noteId, asset.id, file); } catch (error) { setError.current(errorCode(error)); throw error; }
  };
  return { uploads: queue.items, queue: (noteId, files, at) => {
    const offset = at === undefined ? undefined : memoImageInsertionPoint(editor.draft.body, at);
    let anchor: MemoBodyAnchor | undefined;
    let remaining = 0;
    queue.add(noteId, files, offset === undefined ? undefined : () => {
      anchor ??= editor.trackBody(offset);
      remaining++;
      return { ...anchor, release: () => { if (--remaining === 0) anchor?.release(); } };
    });
  }, retry: id => queue.retry(id), cancel: id => queue.cancel(id), replace };
}
