/** §5.5 #17-27 — 편집 판의 파일 탭과 편집 따라가기. */
import { IDE_EDITOR_MAX_TABS, IDE_EDITOR_WIDTH, DIFF_COMMENT_MAX } from '@vibisual/shared';
import { copyEditorTab, setEditorTabsPinned } from '../editorTabScope.js';
import { openEditorOpener, fillEditorOpener } from '../editorOpener.js';
import { loadJSON, saveJSON, IDE_EDITOR_WIDTH_KEY, clampIdeEditorWidth, IDE_EDITOR_FOLLOW_KEY, IDE_FOLLOW_MAX_KEYS, normalizeFollowMap } from './storage.js';
import { type EditorLineReveal, DEFAULT_IDE_OVERLAY } from './ideOverlayState.js';
import { resolvePaneKey } from './idePaneSelectors.js';
import type { EditorPaneFileKind } from '@vibisual/shared';
import type { EditorLineRange } from '../../components/IDE/editorLineRange.js';
import type { DiffComment } from '../../components/IDE/diffCommentPrompt.js';
import type { IDEEditorFile, EditorFollowSignal, EditorFollowMark, EditorFollowPending } from './ideOverlayState.js';
import type { SetGraph, GetGraph } from './graphState.js';

export interface IDEEditorFileSlice {
  /**
   * §5.5 #17-27 — 파일을 내장 편집창에 연다(열려 있으면 그 탭 활성화) — 여는 손잡이 3곳의 공통 창구.
   * ⑬ (g) `lines` 를 주면 본문을 읽은 뒤 그 줄로 가 칠한다(`ideEditorReveal`). 줄 없이 열면 그 창의 처리 전 요청은 버린다.
   */
  openIDEEditorFile: (file: IDEEditorFile, paneKey?: string | null, lines?: EditorLineRange | null) => void;
  /**
   * §5.5 #17-27 ⑳ — **파일 창**의 판 자리를 세운다. 판 컴포넌트를 그대로 쓰도록 IDE 창과 같은 슬롯 규약(`ideOverlays[슬롯키]`)에 두되
   * `agentId: null` 이라 IDE 창 목록·맨 앞 창·정리·창 메뉴는 세지 않는다. 휘발.
   */
  ensureFileWindowSlot: (slotKey: string, projectName: string) => void;
  /** §5.5 #17-27 ⑳ — 파일 창을 닫으며 그 판 자리를 걷는다(그 창 몫의 줄 이동 요청·그림 팝업도 함께). */
  dropFileWindowSlot: (slotKey: string) => void;
  /**
   * §5.5 #17-27 ⑱ — 그 갈래의 **빈 탭**을 우측 판에 세우고 앞으로(이미 있으면 그 탭을 고른다).
   * `after` 를 주면 그 탭 바로 오른쪽에 선다(보기의 [파일 열기] — 보던 파일은 그대로 둔다).
   */
  openIDEPaneOpener: (kind: EditorPaneFileKind, paneKey?: string | null, after?: string | null) => void;
  /**
   * §5.5 #17-27 ⑱ — 빈 탭을 고른 파일로 채운다(같은 자리에서 그 파일 탭이 된다). 빈 탭이 그 사이
   * 사라졌으면 평소 열기(`openIDEEditorFile`)로 떨어진다 — 고른 손짓이 허공에 사라지지 않게.
   */
  fillIDEPaneOpener: (openerKey: string, file: IDEEditorFile, paneKey?: string | null) => void;
  /** §5.5 #17-27 — 탭 하나 닫기. 활성 탭이었으면 옆 탭으로 넘어가고, 마지막이면 편집창이 닫힌다. */
  closeIDEEditorFile: (relPath: string, paneKey?: string | null) => void;
  /** §5.5 #17-27 — 탭 전환. null 이면 편집창 자체를 접는다(탭 목록은 남는다). */
  setActiveIDEEditorFile: (relPath: string | null, paneKey?: string | null) => void;
  /** §5.5 #17-27 — 그 탭에 저장하지 않은 편집이 있는지 신고(탭 점 + 밀어내기 예외). */
  setIDEEditorFileDirty: (relPath: string, dirty: boolean, paneKey?: string | null) => void;
  /**
   * §5.5 #17-27 ⑯ — [고정] 토글. 켜면 세션을 옮겨도 지금 탭 줄이 그대로 따라간다.
   * 끄면 지금 탭이 **그 세션의 것**이 되고(입양), 그 세션이 접어 두고 있던 탭은 뒤에 이어 붙는다.
   */
  setIDEEditorTabsPinned: (pinned: boolean, paneKey?: string | null) => void;
  /** §5.5 #17-27 — 편집창 폭(px). 좌측 손잡이 드래그로 조절. localStorage 영속. */
  ideEditorWidth: number;
  setIdeEditorWidth: (w: number) => void;
  /**
   * §5.5 #17-27 ⑪ (g) — [추종]이 켜진 **세션키 집합**(`에이전트::세션id`) — 그 세션이 고친 파일을 편집창이 따라 연다.
   * 세션마다 따로(밀도와 다른 축). localStorage 영속(상한 초과 시 오래된 키부터).
   */
  ideEditorFollow: Record<string, true>;
  setIdeEditorFollow: (sessionKey: string, on: boolean) => void;
  /**
   * §5.5 #17-50 — [버블]이 켜진 **세션키의 집합**(`에이전트::세션id|main` — [추종]과 같은 꼴). 켜져 있으면 그 칸의
   * 대화 자리에 이 세션만의 버블 지도가 선다. 분할 칸마다 따로다. **휘발**(메모리 · 영속 ❌) — 앱을 다시 켜면 대화로 시작한다.
   */
  ideBubbleView: Record<string, true>;
  setIdeBubbleView: (sessionKey: string, on: boolean) => void;
  /**
   * §5.5 #17-30 — 그 세션에서 **아직 보내지 않은** diff 리뷰 코멘트. 휘발(서버·체크포인트·localStorage ❌).
   * 세션당 `DIFF_COMMENT_MAX` 개까지 — 캡은 값 길이만이 아니라 **개수**에도 건다(§3.2.3).
   */
  diffComments: Record<string, DiffComment[]>;
  addDiffComment: (sessionKey: string, comment: DiffComment) => void;
  removeDiffComment: (sessionKey: string, commentId: string) => void;
  clearDiffComments: (sessionKey: string) => void;
  /**
   * §5.5 #17-27 ⑪ — 방금 도착한 편집을 편집창에 알리는 **일회성 신호**(영속 ❌). 여는 쪽(`useEditorFollow`)과 그리는 쪽(`IDEEditorPane`)이
   * 멀어 스토어로 건넨다. 편집창이 처리를 끝내면 스스로 비운다.
   */
  ideEditorFollowSignal: EditorFollowSignal | null;
  setIdeEditorFollowSignal: (signal: EditorFollowSignal) => void;
  clearIdeEditorFollowSignal: () => void;
  /**
   * §5.5 #17-27 ⑬ (g) — 줄을 들고 온 열기의 **일회성 요청**(영속 ❌ · 체크포인트 ❌). `openIDEEditorFile`
   * 이 `lines` 와 함께 세우고, 그 창의 편집창이 본문을 읽고 스크롤·칠하기를 끝내면 스스로 비운다.
   */
  ideEditorReveal: EditorLineReveal | null;
  /** 처리한(또는 낡은) 요청을 비운다. `at` 이 다르면 그 사이 새로 들어온 요청이므로 두고 간다. */
  clearIdeEditorReveal: (at: number) => void;
  /** §5.5 #17-27 ⑪ (h) — **방금 따라간 것**(세션·파일·줄·시각). 강조(1.8초)가 사라져도 남아 상태바 칩·추종 띠가 같은 것을 말한다. 표시 전용 · 영속 ❌. */
  ideEditorFollowLast: EditorFollowMark | null;
  setIdeEditorFollowLast: (mark: EditorFollowMark) => void;
  /**
   * §5.5 #17-27 ⑪ (h) — 추종이 **꺼져 있는 동안** 그 세션이 마지막으로 고친 "따라갈 수 있었던 편집".
   * 화면에 상주하지 않는 **속기억** · 영속 ❌. 켜는 순간 소진된다.
   */
  ideEditorFollowPending: EditorFollowPending | null;
  setIdeEditorFollowPending: (pending: EditorFollowPending | null) => void;
  /**
   * §5.5 #17-27 ⑪ (h) — **켜면서 마지막 편집으로 곧바로 따라간다**(토글을 켜는 유일한 경로 — 켜기+열기+신호를 한 걸음으로).
   * 기억한 편집이 없으면 켜기만.
   */
  followPendingEditNow: (sessionKey: string) => void;
}

export const createIDEEditorFileSlice = (set: SetGraph, get: GetGraph): IDEEditorFileSlice => ({
  // ─── §5.5 #17-27 내장 편집창 ───
  // 모든 변경자는 IDE 오버레이와 같은 슬롯 규약(activeProject 기준)을 따른다 — 여는 손잡이가
  // 사이드바·스트림 어디든 결국 "지금 보고 있는 탭의 IDE" 로 모여야 하기 때문이다.
  openIDEEditorFile: (file, paneKey, lines) => set((s) => {
    const key = resolvePaneKey(s, paneKey);
    if (!key) return {};
    const cur = s.ideOverlays[key];
    if (!cur) return {};
    const already = cur.editorFiles.some((f) => f.relPath === file.relPath);
    let files = already ? cur.editorFiles : [...cur.editorFiles, { ...file }];
    // 상한을 넘으면 **저장할 것이 없는 가장 오래된 탭**부터 밀어낸다(고치던 파일은 남는다).
    if (!already && files.length > IDE_EDITOR_MAX_TABS) {
      const victim = files.find((f) => !f.dirty && f.relPath !== file.relPath);
      if (victim) files = files.filter((f) => f.relPath !== victim.relPath);
    }
    // ⑬ (g) — 줄을 들고 왔으면 그 창의 편집창에 요청을 남긴다(탭 전환과 **같은 set** 이라 화면은 둘을
    //   함께 본다). 줄 없이 같은 창에서 다시 열었으면 처리 전 요청은 낡은 것이다.
    const prev = s.ideEditorReveal;
    const reveal: EditorLineReveal | null = lines
      ? {
        paneKey: key,
        relPath: file.relPath,
        start: lines.start,
        end: lines.end,
        at: Math.max(Date.now(), (prev?.at ?? 0) + 1),
      }
      : (prev && prev.paneKey === key ? null : prev);
    return {
      ideOverlays: {
        ...s.ideOverlays,
        [key]: { ...cur, editorFiles: files, activeEditorPath: file.relPath },
      },
      ...(reveal === prev ? {} : { ideEditorReveal: reveal }),
    };
  }),
  ensureFileWindowSlot: (slotKey, projectName) => set((s) => {
    const cur = s.ideOverlays[slotKey];
    if (cur && cur.agentId === null && cur.projectId === projectName) return {};
    return {
      ideOverlays: {
        ...s.ideOverlays,
        [slotKey]: { ...DEFAULT_IDE_OVERLAY, paneKey: slotKey, projectId: projectName },
      },
    };
  }),
  dropFileWindowSlot: (slotKey) => set((s) => {
    if (!s.ideOverlays[slotKey]) return {};
    const next = { ...s.ideOverlays };
    delete next[slotKey];
    return {
      ideOverlays: next,
      ...(s.ideEditorReveal?.paneKey === slotKey ? { ideEditorReveal: null } : {}),
      // §5.5 #17-25 — 그림 팝업은 연 자리의 것이다(`origin.slot`). 창과 함께 내린다(IDE 창을 닫을 때와 같다).
      ...(s.imageLightbox?.origin.slot === slotKey ? { imageLightbox: null } : {}),
    };
  }),
  openIDEPaneOpener: (kind, paneKey, after) => set((s) => {
    const key = resolvePaneKey(s, paneKey);
    if (!key) return {};
    const cur = s.ideOverlays[key];
    if (!cur) return {};
    const next = openEditorOpener(cur.editorFiles, kind, after);
    return {
      ideOverlays: {
        ...s.ideOverlays,
        [key]: { ...cur, editorFiles: next.files, activeEditorPath: next.activePath },
      },
    };
  }),
  fillIDEPaneOpener: (openerKey, file, paneKey) => {
    const key = resolvePaneKey(get(), paneKey);
    const cur = key ? get().ideOverlays[key] : undefined;
    const next = cur ? fillEditorOpener(cur.editorFiles, openerKey, file) : null;
    if (!key || !cur || !next) {
      get().openIDEEditorFile(file, paneKey);
      return;
    }
    set((s) => ({
      ideOverlays: {
        ...s.ideOverlays,
        [key]: { ...cur, editorFiles: next.files, activeEditorPath: next.activePath },
      },
    }));
  },
  closeIDEEditorFile: (relPath, paneKey) => set((s) => {
    const key = resolvePaneKey(s, paneKey);
    if (!key) return {};
    const cur = s.ideOverlays[key];
    if (!cur) return {};
    const idx = cur.editorFiles.findIndex((f) => f.relPath === relPath);
    if (idx < 0) return {};
    const files = cur.editorFiles.filter((f) => f.relPath !== relPath);
    // 활성 탭을 닫았으면 오른쪽 이웃 → 없으면 왼쪽 이웃으로. 마지막 탭이면 편집창이 닫힌다.
    const nextActive = cur.activeEditorPath === relPath
      ? (files[idx]?.relPath ?? files[idx - 1]?.relPath ?? null)
      : cur.activeEditorPath;
    return {
      ideOverlays: {
        ...s.ideOverlays,
        [key]: { ...cur, editorFiles: files, activeEditorPath: nextActive },
      },
    };
  }),
  setActiveIDEEditorFile: (relPath, paneKey) => set((s) => {
    const key = resolvePaneKey(s, paneKey);
    if (!key) return {};
    const cur = s.ideOverlays[key];
    if (!cur || cur.activeEditorPath === relPath) return {};
    return {
      ideOverlays: { ...s.ideOverlays, [key]: { ...cur, activeEditorPath: relPath } },
    };
  }),
  setIDEEditorFileDirty: (relPath, dirty, paneKey) => set((s) => {
    const key = resolvePaneKey(s, paneKey);
    if (!key) return {};
    const cur = s.ideOverlays[key];
    if (!cur) return {};
    const target = cur.editorFiles.find((f) => f.relPath === relPath);
    if (!target || !!target.dirty === dirty) return {};
    return {
      ideOverlays: {
        ...s.ideOverlays,
        [key]: {
          ...cur,
          editorFiles: cur.editorFiles.map((f) => (f.relPath === relPath ? copyEditorTab(f, { dirty }) : f)),
        },
      },
    };
  }),
  setIDEEditorTabsPinned: (pinned, paneKey) => set((s) => {
    const key = resolvePaneKey(s, paneKey);
    if (!key) return {};
    const cur = s.ideOverlays[key];
    if (!cur) return {};
    const scoped = setEditorTabsPinned(cur, pinned, cur.activeSessionId);
    if (scoped === cur) return {};
    return { ideOverlays: { ...s.ideOverlays, [key]: { ...cur, ...scoped } } };
  }),
  ideEditorWidth: clampIdeEditorWidth(loadJSON<number>(IDE_EDITOR_WIDTH_KEY, IDE_EDITOR_WIDTH.DEFAULT)),
  setIdeEditorWidth: (w) => set((s) => {
    const next = clampIdeEditorWidth(w);
    if (s.ideEditorWidth === next) return s;
    saveJSON(IDE_EDITOR_WIDTH_KEY, next);
    return { ideEditorWidth: next };
  }),
  // ─── §5.5 #17-50 [버블] — 칸(세션)마다 따로 · 휘발 ───
  ideBubbleView: {},
  setIdeBubbleView: (sessionKey, on) => set((s) => {
    if ((s.ideBubbleView[sessionKey] === true) === on) return s;
    const next: Record<string, true> = { ...s.ideBubbleView };
    if (on) next[sessionKey] = true;
    else delete next[sessionKey];
    return { ideBubbleView: next };
  }),
  // ─── §5.5 #17-27 ⑪ [추종] — 켜짐도 신호도 세션마다 따로 ───
  ideEditorFollow: normalizeFollowMap(loadJSON<unknown>(IDE_EDITOR_FOLLOW_KEY, {})),
  setIdeEditorFollow: (sessionKey, on) => set((s) => {
    const already = s.ideEditorFollow[sessionKey] === true;
    if (already === on) return s;
    const next: Record<string, true> = { ...s.ideEditorFollow };
    if (on) {
      next[sessionKey] = true;
      // 키 순서 = 켠 순서. 상한을 넘으면 **가장 오래 전에 켠 세션부터** 버린다(방금 켠 것은 남는다).
      const keys = Object.keys(next);
      for (let i = 0; i < keys.length - IDE_FOLLOW_MAX_KEYS; i += 1) {
        const victim = keys[i]!;
        if (victim !== sessionKey) delete next[victim];
      }
    } else {
      delete next[sessionKey];
    }
    saveJSON(IDE_EDITOR_FOLLOW_KEY, next);
    // 켤 때는 그 세션의 속기억을 비운다 — `followPendingEditNow` 가 그 한 건을 이미 신호로 옮겨 담았고,
    //   남겨 두면 다음에 껐다 켤 때 **옛 편집으로** 한 번 더 끌려간다.
    if (on) {
      return s.ideEditorFollowPending?.sessionKey === sessionKey
        ? { ideEditorFollow: next, ideEditorFollowPending: null }
        : { ideEditorFollow: next };
    }
    // 끌 때는 아직 처리되지 않은 신호·자국도 함께 버린다 — 끈 뒤에 화면이 한 번 더 움직이면 안 된다.
    return {
      ideEditorFollow: next,
      ideEditorFollowSignal: s.ideEditorFollowSignal?.sessionKey === sessionKey ? null : s.ideEditorFollowSignal,
      ideEditorFollowLast: s.ideEditorFollowLast?.sessionKey === sessionKey ? null : s.ideEditorFollowLast,
    };
  }),
  // ─── §5.5 #17-30 diff 리뷰 코멘트 — 세션마다 따로, 보내면 비운다(휘발) ───
  diffComments: {},
  addDiffComment: (sessionKey, comment) => set((s) => {
    const cur = s.diffComments[sessionKey] ?? [];
    // 상한을 넘으면 **더 담지 않는다**(오래된 것을 조용히 버리면 사용자가 적은 문장이 사라진다 —
    //   화면이 "N건까지" 라고 말하고 사용자가 보내거나 지워서 자리를 만든다).
    if (cur.length >= DIFF_COMMENT_MAX) return s;
    return { diffComments: { ...s.diffComments, [sessionKey]: [...cur, comment] } };
  }),
  removeDiffComment: (sessionKey, commentId) => set((s) => {
    const cur = s.diffComments[sessionKey];
    if (!cur) return s;
    const next = cur.filter((c) => c.id !== commentId);
    if (next.length === cur.length) return s;
    const map = { ...s.diffComments };
    if (next.length === 0) delete map[sessionKey];
    else map[sessionKey] = next;
    return { diffComments: map };
  }),
  clearDiffComments: (sessionKey) => set((s) => {
    if (!s.diffComments[sessionKey]) return s;
    const map = { ...s.diffComments };
    delete map[sessionKey];
    return { diffComments: map };
  }),
  ideEditorFollowSignal: null,
  setIdeEditorFollowSignal: (signal) => set((s) => (
    s.ideEditorFollowSignal?.at === signal.at && s.ideEditorFollowSignal.relPath === signal.relPath
      ? s
      : { ideEditorFollowSignal: signal }
  )),
  clearIdeEditorFollowSignal: () => set((s) => (s.ideEditorFollowSignal ? { ideEditorFollowSignal: null } : s)),
  ideEditorReveal: null,
  clearIdeEditorReveal: (at) => set((s) => (s.ideEditorReveal?.at === at ? { ideEditorReveal: null } : s)),
  ideEditorFollowLast: null,
  setIdeEditorFollowLast: (mark) => set(() => ({ ideEditorFollowLast: mark })),
  ideEditorFollowPending: null,
  setIdeEditorFollowPending: (pending) => set((s) => {
    const cur = s.ideEditorFollowPending;
    // 매 스트림 틱마다 같은 값을 다시 심지 않는다 — 추종이 꺼진 세션에서도 이 계산은 계속 돌기 때문이다.
    if (cur === pending) return s;
    if (cur && pending
      && cur.sessionKey === pending.sessionKey
      && cur.at === pending.at) return s;
    return { ideEditorFollowPending: pending };
  }),
  followPendingEditNow: (sessionKey) => {
    const s = get();
    const pending = s.ideEditorFollowPending;
    s.setIdeEditorFollow(sessionKey, true);
    if (!pending || pending.sessionKey !== sessionKey) return;
    // 켜는 그 손짓이 곧 "저 편집을 보여 달라" 이므로, 여는 것도 알리는 것도 여기서 한 번에 한다.
    s.openIDEEditorFile({ relPath: pending.relPath, absPath: pending.absPath, name: pending.name });
    s.setIdeEditorFollowSignal({
      sessionKey,
      relPath: pending.relPath,
      absPath: pending.absPath,
      newString: pending.newString,
      at: pending.at,
    });
    s.setIdeEditorFollowPending(null);
  },
});
