/** 본문 아래의 입력칸 — 글 · 첨부 · 슬래시 명령 · 보내기(§5.5). */
import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { slashCommandNeedsTerminal, mergeVoiceText, polishVoiceChunk, isMicAccessFixable, isNoDeviceError } from '@vibisual/shared';
import { useSessionRunning } from '../../hooks/useSessionRunning.js';
import { afterInputComposition, cancelPendingInputEdits, IME_ENTER_OWNER, isComposingKeyEvent, isComposingNow, isImeConsumedKey, isInputComposing } from '../../utils/inputComposition.js';
import { decideEnterKey, enterCancelsDefault } from '../../utils/inputEnterKey.js';
import { boundedTextSelection, replaceTextRange, restoreInputSelection } from '../../utils/textInputSelection.js';
import { useGraphStore, agentSessionInputKey, MISSING_ATTACHMENT_ERROR } from '../../stores/graphStore.js';
import { useIDEPaneActions, useIDEPaneValue } from './idePane.js';
import { useIDEBodyLayout } from './ideBodyLayoutContext.js';
import { useSplitCellFocused } from './splitCellContext.js';
import { useImageLightboxOrigin } from './imageLightboxOrigin.js';
import type { AgentSessionInputAttachment } from '../../stores/graphStore.js';
import { useAvailableSkills, type SkillInfo, type BuiltinCommandInfo } from '../../hooks/useAvailableSkills.js';
import { builtinSlashDescription } from './slashBuiltinDesc.js';
import { useSlashCommandToken } from './useSlashCommandToken.js';
import { SkillStateTag } from '../SkillStateTag.js';
import { useSessionStop } from '../../hooks/useSessionStop.js';
import { clearFieldText, focusWithSelection, readFieldSelection, replaceFieldSelection } from '../../hooks/textFieldActions.js';
import { usePasteCompaction } from '../../hooks/usePasteCompaction.js';
import { useComposingHold } from '../../hooks/useComposingHold.js';
import { PasteCompactNotice } from './PasteCompactNotice.js';
import { IDEContextMenu, type ContextMenuItem } from './IDEContextMenu.js';
import { openWebSearch } from './webSearchUrl.js';
import { basenameOf, useAttachmentThumbs } from './attachmentThumb.js';
import { INPUT_FIELD_SIZING, INPUT_MAX_HEIGHT, autosizeInput } from './inputAutosize.js';
import { decideArrowKey, getCommandHistory, hasCommandHistory, seedCommandHistory, type HistoryNavState } from './commandHistory.js';
import { useVoiceDictation } from '../../hooks/useVoiceDictation.js';
import { useMicSettings } from '../../hooks/useMicSettings.js';
import { resolveVoicePort, type VoicePortResult } from '../../hooks/voiceOpenGate.js';
import { useVoiceAsr } from '../../hooks/useVoiceAsr.js';
import { VoiceInputOverlay } from './VoiceInputOverlay.js';
import { VoiceInstallDialog } from './VoiceInstallDialog.js';
import { MicSettingsPopup } from './MicSettingsPopup.js';
import { shortcutLabel } from '../../utils/platform.js';
import { useCommand, isInvokedByName } from '../../hooks/useCommand.js';
import { useBindingLabel } from '../Shortcuts/useBindingLabel.js';
import { ideCommandIsMine } from './ideKeyOwner.js';
import { requestQuiet } from '../../utils/apiRequest.js';
import { pressable } from '../../utils/pressable.js';

/** §5.5 #17-2 — 슬래시 드롭다운 항목: 디스크 스킬/커맨드 또는 CLI 내장(built-in) 명령. */
type SlashItem =
  | { kind: 'skill'; name: string; skill: SkillInfo }
  | { kind: 'builtin'; name: string; builtin: BuiltinCommandInfo };

// ─── 명령 입력 영역 ───

// 입력 textarea 자동 높이 — inputAutosize.ts 로 추출 (IDESidebar.insertSkill 과 공유).
//   field-sizing: content 위임 + 인라인 height 자가 치유. 상세 주석은 그 파일 참조.

interface TerminalInputProps {
  agentId: string;
  activeSessionId: string | null;
}

const API_BASE = '';

/**
 * paste 이미지 1장의 업로드/미리보기 상태(= `AgentSessionInputAttachment`, CommandInputPopup 과 같은 계약:
 * POST /api/agent-attachments/:sid/upload · DELETE /api/agent-attachments/:sid). 제출하면 blob URL 은 `attachmentPreviews` 로 넘긴다.
 */
type PastedAttachment = AgentSessionInputAttachment;

export function TerminalInput({ agentId, activeSessionId }: TerminalInputProps): React.JSX.Element {
  const { t, i18n } = useTranslation();
  // §5.5 #17-12 ③ — 중지는 useSessionStop 하나(화면의 유일한 [중지]). §2.4 응답을 읽어 "멈출 것 없음"도 알린다.
  const {
    stopping, stop: handleStop, outcome: stopOutcome, clearOutcome: clearStopOutcome, forceStop,
  } = useSessionStop(agentId, activeSessionId);
  const addCommand = useGraphStore((s) => s.addCommand);
  const agents = useGraphStore((s) => s.agents);
  const registerAttachmentPreview = useGraphStore((s) => s.registerAttachmentPreview);
  const openImageLightbox = useGraphStore((s) => s.openImageLightbox);
  const lightboxOrigin = useImageLightboxOrigin();
  const markSubAcknowledged = useGraphStore((s) => s.markSubAcknowledged);
  // §5.3 #28 — 세션 스코프 draft(text + attachments), key = agentSessionInputKey(agentId, activeSessionId).
  const draftKey = agentSessionInputKey(agentId, activeSessionId);
  const sessionDraft = useGraphStore((s) => s.agentSessionInputs[draftKey]);
  const inputProviderKind = useGraphStore((s) => s.agentConfigs[agentId]?.provider?.kind);
  const setAgentSessionInputText = useGraphStore((s) => s.setAgentSessionInputText);
  const updateAgentSessionInputAttachments = useGraphStore((s) => s.updateAgentSessionInputAttachments);
  const clearAgentSessionInput = useGraphStore((s) => s.clearAgentSessionInput);
  const text = sessionDraft?.text ?? '';
  const attachments = useMemo<PastedAttachment[]>(() => sessionDraft?.attachments ?? [], [sessionDraft]);
  const recoveredAttachmentPaths = useMemo(() => attachments.filter((a) => !a.previewUrl && a.serverPath).map((a) => a.serverPath), [attachments]);
  const recoveredAttachmentThumbs = useAttachmentThumbs(recoveredAttachmentPaths);
  const attachmentPreviewUrl = (a: PastedAttachment): string => a.previewUrl
    || recoveredAttachmentThumbs.find((thumb) => thumb.basename === a.serverPath.split(/[/\\]/).pop())?.url || '';
  const setText = useCallback(
    (next: string) => setAgentSessionInputText(agentId, activeSessionId, next),
    [agentId, activeSessionId, setAgentSessionInputText],
  );
  const setAttachments = useCallback(
    (updater: (prev: PastedAttachment[]) => PastedAttachment[]) =>
      updateAgentSessionInputAttachments(agentId, activeSessionId, updater),
    [agentId, activeSessionId, updateAgentSessionInputAttachments],
  );
  // §5.5 #17 「붙여넣기 자동 압축」 — 키보드·메뉴 붙여넣기가 같은 판정을 지난다. 알림은 이 칸(세션 초안) 것만.
  const pasteCompaction = usePasteCompaction(draftKey, text);
  const {
    plan: planPaste, record: recordPaste, dismiss: dismissPasteNotice,
    enabled: pasteCompactEnabled, setEnabled: setPasteCompactEnabled,
  } = pasteCompaction;
  // §5.3 #28 — 외부 트리거가 setAgentInputDraft 로 넣은 시드를 textarea 로 옮기고 consume 한다. 자동 send ❌(사용자가 Send 를 누른다).
  const draftForAgent = useGraphStore((s) => s.agentInputDrafts[agentId]);
  const consumeAgentInputDraft = useGraphStore((s) => s.consumeAgentInputDraft);
  // 이 탭이 돌고 있나(Run/Stop). 메인 탭은 대상이 모호해 Run. `executing` 만 보지 마라 — 봉인 만료 뒤 깨어난 세션은
  // 명령 없이 `SubAgent.status` 만 active 라 [중지]가 사라진다(`isSessionRunning` 이 세션 축까지 본다).
  const sessionRunning = useSessionRunning(agentId, activeSessionId) && activeSessionId !== null;
  // §5.5 #17-10 — 컴팩트 [중지](멈출 게 있을 때만). 세션 탭은 `sessionRunning` 이 백그라운드 Task 까지 보므로 이것은 메인 탭 전용 `stop-all`.
  const agentBusyElsewhere = useSessionRunning(agentId, null) && activeSessionId === null;
  const sid = useMemo(() => agents.find((a) => a.id === agentId)?.path ?? null, [agents, agentId]);
  const sidRef = useRef<string | null>(sid);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // 스토어에 바로 쓰는 쪽(전송 실패 복원·스킬/경로 삽입)이 조합 중인 칸을 덮지 않게(§6). 세션 전환은 key 로 새 칸이다.
  const heldInput = useComposingHold(textareaRef, draftKey, text, false);
  const inputOwnerRef = useRef(draftKey);
  inputOwnerRef.current = draftKey;
  const isCurrentInput = useCallback((el: HTMLTextAreaElement, owner: string): boolean =>
    el.isConnected && textareaRef.current === el && inputOwnerRef.current === owner, []);
  useEffect(() => {
    const el = textareaRef.current;
    return () => { if (el) cancelPendingInputEdits(el); };
  }, [draftKey]);
  const restoreCaret = useCallback((el: HTMLTextAreaElement, value: string, caret: number, focus = true): void => {
    restoreInputSelection(el, value, caret, caret, () => isCurrentInput(el, draftKey), focus);
  }, [draftKey, isCurrentInput]);
  // §5.5 #17-23 — 명령 히스토리 상태(자세한 규약은 아래 히스토리 블록 주석 참조).
  //   `historyNavRef` = 탐색 커서(null = 탐색 중 아님), `historyHint` = 진입 힌트(두 번 눌러야 이동).
  //   ref 를 함께 두는 이유: keydown 은 리렌더를 기다릴 수 없어 **직전 힌트 상태를 즉시** 봐야 한다.
  const historyNavRef = useRef<HistoryNavState | null>(null);
  const [historyHint, setHistoryHint] = useState<'prev' | 'next' | null>(null);
  const historyHintRef = useRef<'prev' | 'next' | null>(null);
  const setHint = useCallback((next: 'prev' | 'next' | null) => {
    if (historyHintRef.current === next) return;
    historyHintRef.current = next;
    setHistoryHint(next);
  }, []);
  // 방향키를 누른 **뒤** 커서가 실제로 움직였는지 재는 탐침(기본 동작이 끝난 다음 틱에 확인).
  const arrowProbeRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (arrowProbeRef.current !== null) clearTimeout(arrowProbeRef.current);
  }, []);

  // ─── §5.5 #17-38 음성 받아쓰기 ───
  // 인식 언어 = 화면 언어(사용자가 이미 고른 값이라 따로 물을 것이 없다).
  const uiLocale = useGraphStore((s) => s.uiLocale);
  // 창 단위 단축키의 임자 판정 — 분할 중에는 초점 칸만 받는다(#17-34 Ctrl+F·배율과 같은 규칙).
  const voiceCellFocused = useSplitCellFocused();
  const inputRootRef = useRef<HTMLDivElement>(null);
  // §5.5 #17-38 ⑰⑱ — 받아쓰기 두 스위치(잡음 억제 · 띄어쓰기 복원). 줌·밀도와 동형인 순수 클라
  //   환경설정이라 서버로 가지 않는다. 마이크 팝업에서 켜고 끈다.
  const voiceDenoise = useGraphStore((s) => s.ideVoiceDenoise);
  const voiceRespace = useGraphStore((s) => s.ideVoiceRespace);
  const setIdeVoiceDenoise = useGraphStore((s) => s.setIdeVoiceDenoise);
  const setIdeVoiceRespace = useGraphStore((s) => s.setIdeVoiceRespace);
  // 확정 콜백은 인식기에 **한 번 붙인 함수**로 계속 도므로, 스위치를 바꾼 뒤에도 옛 값이 박히지
  //   않게 ref 로 읽는다(같은 이유로 훅 안에서도 콜백은 전부 ref 다).
  const voiceRespaceRef = useRef(voiceRespace);
  voiceRespaceRef.current = voiceRespace;
  /** 확정된 말은 커서 자리에(맨 뒤 ❌ — 문장 가운데를 고치다 켜기도 한다). 규칙은 shared `mergeVoiceText`, 여기선 결과만 옮긴다. */
  const handleVoiceCommit = useCallback((chunk: string) => {
    const el = textareaRef.current;
    if (!el) return;
    // §5.5 #17-38 ⑱ — 끼우기 전에 토막의 띄어쓰기를 복원한다(엔진은 공백을 안 낸다 — `--help` 실측, spacing 옵션 없음).
    // `mergeVoiceText` 는 토막과 기존 글의 경계만 다루므로 먼저 다듬어야 손으로 쓴 글을 안 건드린다.
    const polished = polishVoiceChunk(chunk, voiceRespaceRef.current);
    afterInputComposition(el, () => {
      if (!isCurrentInput(el, draftKey)) return;
      const current = el.value;
      const range = boundedTextSelection(current, el.selectionStart, el.selectionEnd);
      const merged = mergeVoiceText(current, range.start, range.end, polished);
      setText(merged.text);
      restoreCaret(el, merged.text, merged.caret, false);
    });
  }, [setText, draftKey, isCurrentInput, restoreCaret]);
  // §5.5 #17-38 ⑬ — 인식기가 준비돼 있는지는 **서버가 디스크를 보고** 답한다. 준비가 안 됐으면
  //   마이크를 열지 않고 설치 창을 띄운다(열었다 곧 닫으면 OS 표시가 깜빡여 고장으로 읽힌다).
  const voiceAsr = useVoiceAsr();
  const [voiceInstallOpen, setVoiceInstallOpen] = useState(false);
  const voiceSessionKey = `${agentId}:${activeSessionId ?? 'none'}`;
  const voiceAsrRef = useRef(voiceAsr);
  voiceAsrRef.current = voiceAsr;

  /** 누름 → 마이크 왕복을 하나로: "준비됨"을 알면 곧장 띄우고, 틀렸으면(폴더 삭제) 실패한 자리에서 서버에 되묻는다(정본은 서버 — `hooks/voiceOpenGate.ts`). */
  const requestVoicePort = useCallback(async (): Promise<VoicePortResult> => resolveVoicePort({
    knownReady: voiceAsrRef.current.state?.ready ?? null,
    refresh: async () => (await voiceAsrRef.current.refresh())?.ready ?? null,
    openSession: () => voiceAsrRef.current.openSession(voiceSessionKey),
  }), [voiceSessionKey]);

  const handleVoiceSessionEnd = useCallback(() => {
    voiceAsrRef.current.closeSession(voiceSessionKey);
  }, [voiceSessionKey]);

  const handleVoiceNeedsInstall = useCallback(() => {
    setVoiceInstallOpen(true);
  }, []);

  const voice = useVoiceDictation({
    locale: uiLocale,
    enabled: true,
    onCommit: handleVoiceCommit,
    // ⑰ — 켜는 그 순간의 값이 제약이 된다. 듣는 도중 바꾸면 다음 켜기부터 반영된다.
    denoise: voiceDenoise,
    resolvePort: requestVoicePort,
    onNeedsInstall: handleVoiceNeedsInstall,
    onSessionEnd: handleVoiceSessionEnd,
  });
  const voiceActive = voice.status === 'starting' || voice.status === 'listening';
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const voiceShortcut = useBindingLabel('ide.voiceToggle') || '—';
  // §5.5 #17 — 입력칸 x 의 호버 안내. 되돌리기는 브라우저 것이라 표기만 OS 를 따른다.
  const undoShortcut = useMemo(() => shortcutLabel('Ctrl+Z'), []);
  // §5.5 #17-38 ⑮ — 마이크가 막혔을 때 **데려다 주는** 판. 우클릭으로도, 실패 안내의
  //   [해결 방법] 으로도 같은 판이 뜬다(같은 물음에 대한 답이라 두 벌로 만들지 않는다).
  const micSettings = useMicSettings();
  const [micPopupOpen, setMicPopupOpen] = useState(false);
  // 이 판이 "고장 안내"인지 "그냥 설정 보기"인지 — 머리말이 갈린다.
  const micBlocked = voice.status === 'error' && voice.error !== null && isMicAccessFixable(voice.error);
  // 마이크가 **아예 없는 것이 확인된** 경우 — 팝업이 연결을 먼저 말한다.
  const micNoDevice = voice.error !== null && isNoDeviceError(voice.error);
  const handleOpenMicSettings = useCallback((): void => {
    void micSettings.open();
  }, [micSettings]);
  /** 마이크 우클릭 = 설정 판. 전역 입력칸 메뉴가 가로채지 않게 기본 메뉴를 막는다(`data-text-menu` 와 같은 규율). */
  const handleMicContextMenu = useCallback((e: React.MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    setMicPopupOpen((prev) => !prev);
  }, []);

  /** 초점이 이 판 안(data-ide-main)에 있거나 아직 아무 데도 없는가(창을 막 연 직후) — 아니면 다른 판의 키다. */
  const voiceFocusIsHere = useCallback((): boolean => {
    const root = inputRootRef.current?.closest('[data-ide-main]') ?? null;
    if (root === null) return false;
    const active = document.activeElement;
    return root.contains(active) || active === null || active === document.body;
  }, []);

  // 받아쓰기 켜기/끄기(#17-38 ③) — 초점이 입력창 밖이어도 먹는다.
  useCommand('ide.voiceToggle', (e) => {
    if (!ideCommandIsMine(e, inputRootRef.current?.closest('[data-ide-main]') ?? null)) return false;
    if (e.repeat || !(isInvokedByName(e) || voiceFocusIsHere())) return false;
    voiceRef.current.toggle();
    return true;
  }, { enabled: voiceCellFocused });

  // 듣는 중의 Escape = 취소. capture 로 받는다 — bubble 이면 입력창 Escape(비우기)가 먼저 돌아 쓰던 글이 날아간다.
  useEffect(() => {
    if (!voiceCellFocused) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || isComposingKeyEvent(e) || e.defaultPrevented) return;
      const v = voiceRef.current;
      // 듣는 중이 아닐 때의 Escape 는 우리 것이 아니다 — 종전 흐름(슬래시 목록 닫기 등)에 넘긴다.
      if (v.status !== 'starting' && v.status !== 'listening') return;
      if (!voiceFocusIsHere()) return;
      e.preventDefault();
      e.stopPropagation();
      v.cancel();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [voiceCellFocused, voiceFocusIsHere]);

  // §5.5 #17-2 / #17-4 — 슬래시 자동완성(`useAvailableSkills` 모듈 캐시, 이 에이전트 프로젝트의 스킬만) + CLI 내장 명령(드롭다운 전용).
  const slashProjectName = useGraphStore((s) => s.agentProjects[agentId]);
  const { skills: availableSkills, builtins: builtinCommands, loaded: skillsLoaded, slashCommandsEnabled } = useAvailableSkills(slashProjectName, agentId);
  // §5.5 #17-2 (b-1) — 경고줄의 버튼. 활동바가 뷰를 펴는 문법 그대로(접혀 있으면 펴고, 서랍이면 서랍까지).
  const { setActiveView: setPaneView, toggleSidebar: togglePaneSidebar } = useIDEPaneActions();
  const paneSidebarCollapsed = useIDEPaneValue((o) => o.sidebarCollapsed);
  const { sidebarDrawer: paneSidebarDrawer, setNavOpen: setPaneNavOpen } = useIDEBodyLayout();
  const openContextSources = useCallback((): void => {
    setPaneView('context');
    if (paneSidebarCollapsed) togglePaneSidebar();
    if (paneSidebarDrawer) setPaneNavOpen(true);
  }, [setPaneView, paneSidebarCollapsed, togglePaneSidebar, paneSidebarDrawer, setPaneNavOpen]);
  const [slashIndex, setSlashIndex] = useState(0);
  const slashListRef = useRef<HTMLDivElement>(null);
  // 방향키 이동일 때만 활성 항목 스크롤 추종 — hover 로 인한 setSlashIndex 까지 추종하면
  // 스크롤이 항목을 커서 밑으로 밀어 mouseEnter 가 재발화하는 되먹임이 생긴다.
  const slashKeyboardNavRef = useRef(false);

  useEffect(() => { sidRef.current = sid; }, [sid]);

  // 세션 전환/외부 텍스트 변경 시 textarea height 재조정 — JS 폴백 전용(field-sizing 지원 시 no-op).
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    autosizeInput(el);
  }, [activeSessionId, text]);

  // §5.3 #28 — draft hydrate. 시드를 지금 활성 세션의 draft 로 옮기고 consume 한다(중복 prefill 방지).
  useEffect(() => {
    if (draftForAgent === undefined) return;
    if (typeof draftForAgent === 'string' && draftForAgent.length > 0) {
      const el = textareaRef.current;
      if (!el) return;
      afterInputComposition(el, () => {
        if (!isCurrentInput(el, draftKey)) return;
        const consumed = consumeAgentInputDraft(agentId);
        if (typeof consumed !== 'string' || consumed.length === 0) return;
        setAgentSessionInputText(agentId, activeSessionId, consumed);
        restoreCaret(el, consumed, consumed.length);
      });
    }
  }, [draftForAgent, agentId, activeSessionId, consumeAgentInputDraft, setAgentSessionInputText, draftKey, isCurrentInput, restoreCaret]);

  // 초안은 입력창의 수명이 아니라 세션에 속한다. 프로젝트 이동·창 교체·닫기에서
  // unmount 되어도 글과 첨부를 함께 보존한다. 첨부 제거는 사용자의 삭제/제출에서만 한다.

  // paste 시점 세션을 잡아 그 draft 의 attachments 를 고친다 — 업로드 중 세션을 바꿔도 원래 세션에 기록된다.
  const uploadFile = useCallback(async (file: File, targetSessionId: string | null) => {
    const s = sidRef.current;
    if (!s) return;
    const tempId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `tmp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const previewUrl = URL.createObjectURL(file);
    updateAgentSessionInputAttachments(agentId, targetSessionId, (prev) => [
      ...prev,
      { tempId, previewUrl, serverPath: '', uploading: true },
    ]);
    try {
      const fd = new FormData();
      fd.append('image', file);
      const res = await fetch(`${API_BASE}/api/agent-attachments/${s}/upload`, { method: 'POST', body: fd });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error ?? `HTTP ${res.status}`);
      }
      const data = (await res.json()) as { path: string };
      updateAgentSessionInputAttachments(agentId, targetSessionId, (prev) =>
        prev.map((a) => (a.tempId === tempId ? { ...a, serverPath: data.path, uploading: false } : a)),
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : t('common.requestFailed.failed');
      updateAgentSessionInputAttachments(agentId, targetSessionId, (prev) =>
        prev.map((a) => (a.tempId === tempId ? { ...a, uploading: false, error: msg } : a)),
      );
    }
  }, [agentId, updateAgentSessionInputAttachments, t]);

  const handlePaste = useCallback((e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    const files: File[] = [];
    for (let i = 0; i < (items?.length ?? 0); i++) {
      const item = items?.[i];
      if (item && item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length === 0) {
      // 그림이 없을 때만 글을 줄인다. 줄일 게 없으면 브라우저 붙여넣기 그대로(편집 명령 한 번이라 되돌리기도 한 번).
      const raw = e.clipboardData?.getData?.('text/plain') ?? '';
      const plan = planPaste(raw);
      if (!plan) return;
      e.preventDefault();
      const el = e.currentTarget;
      const selection = readFieldSelection(el);
      replaceFieldSelection(el, selection, plan.text);
      recordPaste(plan, raw, selection.start ?? el.value.length);
      return;
    }
    e.preventDefault();
    // 첨부 미리보기 줄이 끼며 textarea 가 focus 를 잃을 수 있어 paste 직후와 다음 프레임에 focus 를 되돌린다.
    const el = e.currentTarget;
    const sessionAtPaste = activeSessionId;
    const valueAtPaste = el.value;
    for (const f of files) void uploadFile(f, sessionAtPaste);
    restoreInputSelection(el, valueAtPaste, el.selectionStart, el.selectionEnd,
      () => isCurrentInput(el, draftKey), true);
  }, [uploadFile, activeSessionId, draftKey, isCurrentInput, planPaste, recordPaste]);

  const removeAttachment = useCallback((tempId: string) => {
    setAttachments((prev) => {
      const target = prev.find((a) => a.tempId === tempId);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        const s = sidRef.current;
        if (target.serverPath && s) {
          // 조용히 — 그림은 입력창에서 이미 빠졌고, 남은 파일은 보관 상한이 치운다.
          void requestQuiet(`${API_BASE}/api/agent-attachments/${s}`, 'DELETE', { filePath: target.serverPath });
        }
      }
      return prev.filter((a) => a.tempId !== tempId);
    });
  }, [setAttachments]);

  const hasPendingUploads = attachments.some((a) => a.uploading);
  const localImagesUnsupported = inputProviderKind === 'local-llama' && attachments.length > 0;
  const canSubmit = text.trim().length > 0 && !hasPendingUploads && !localImagesUnsupported;

  /**
   * @param live 입력칸의 **현재 값**(Enter 집행이 넘겨준다). 없으면 DOM → 스토어 순으로 찾는다.
   */
  const handleSubmit = useCallback((live?: string) => {
    const el = textareaRef.current;
    // §6(조합 입력 보호) — 조합 **중**이면 보내지 않는다(보내면 고르던 후보가 빈 칸에 되살아난다).
    //   단 확정 직후의 정착 프레임은 조합이 아니다 — 글자는 이미 칸에 들어와 있고, 그걸 조합으로
    //   세던 것이 "한글 첫 Enter 가 늘 줄바꿈"의 정체다.
    if (isComposingNow(el)) return;
    // 값의 정본은 **입력칸 자신**이다. 확정 직후 프레임에는 React 가 아직 마지막 글자를 받지 못했을
    //   수 있고, 통제 입력칸이라 DOM 값은 언제나 사용자가 본 그대로다. 렌더 시점 클로저(`text`)를
    //   읽으면 마지막 음절이 빠진 글이 나간다.
    const draft = useGraphStore.getState().agentSessionInputs[draftKey];
    const current = live ?? (el && isCurrentInput(el, draftKey) ? el.value : draft?.text ?? '');
    const trimmed = current.trim();
    if (!trimmed) return;
    const pending = draft?.attachments ?? [];
    if (pending.some((a) => a.uploading)) return;
    if (useGraphStore.getState().agentConfigs[agentId]?.provider?.kind === 'local-llama' && pending.length > 0) return;
    const submitted = pending.filter((a) => !a.uploading && a.serverPath && !a.error);
    const paths = submitted.map((a) => a.serverPath);
    // 제출한 첨부의 blob URL 은 스토어로 넘긴다(basename 키) — draft 에서 비우되 revoke ❌(소유권 이전, StreamStatusBar 가 읽는다).
    for (const a of submitted) {
      if (a.previewUrl) registerAttachmentPreview(basenameOf(a.serverPath), a.previewUrl);
    }
    clearStopOutcome(); // A delayed answer to the previous stop must not describe this new command.
    addCommand(agentId, trimmed, activeSessionId, paths);
    // 에러·업로드 중 첨부가 없으면 draft 를 지우고(키 정리), 있으면 text 만 비운다.
    const remaining = pending.filter((a) => a.uploading || a.error || !a.serverPath);
    if (remaining.length === 0) {
      clearAgentSessionInput(agentId, activeSessionId);
    } else {
      setText('');
      setAttachments(() => remaining);
    }
    if (el) {
      // 보낸 글은 칸에서도 그 자리에 지운다 — React 가 다시 그리기 전에 같은 Enter 가 한 번 더
      //   들어와도 DOM 값이 비어 있어 둘째는 스스로 멈춘다(중복 전송 차단).
      if (isCurrentInput(el, draftKey)) el.value = '';
      if (!INPUT_FIELD_SIZING) el.style.height = 'auto';
    }
    // 전송하면 히스토리 탐색 상태·힌트 초기화(적재는 addCommand 가 한다 — #17-23).
    historyNavRef.current = null;
    setHint(null);
    dismissPasteNotice();
  }, [draftKey, isCurrentInput, agentId, activeSessionId, addCommand, clearStopOutcome, registerAttachmentPreview, clearAgentSessionInput, setText, setAttachments, setHint, dismissPasteNotice]);

  // §5.5 #17-10 — [중지] 단위는 보고 있는 세션(+ 그 서브): 세션 탭은 stop-session, 메인 탭만 stop-all(올리면 다른 탭까지 끊긴다). 둘 다 멱등(200).

  // §5.5 #17-2 — `/` 로 시작해 첫 토큰을 치는 중이면 연다(0건이어도). 스킬 뒤에 CLI 내장 명령(별칭 포함), 같은 이름은 스킬이 이긴다(Claude Code 규칙).
  // §5.19 (G) · §5.25 (B) — 프로바이더 버블엔 띄우지 않는다(클로드 명령이 없고 코덱스 목록은 우리에게 안 온다).
  const isProviderAgent = useGraphStore((s) => (agentId ? !!s.agentConfigs[agentId]?.provider : false));
  // §4 (슬래시 명령 가용성) — CMD 버블(`interactive-terminal`)은 진짜 REPL 이라 화면 있는 명령도 전부 된다.
  //   헤드리스일 때만 "터미널 필요" 배지를 단다 — 되는 곳에서 안 된다고 하면 그게 더 나쁜 거짓말이다.
  const isInteractiveTerminalAgent = useGraphStore(
    (s) => (agentId ? s.agentConfigs[agentId]?.executionMode === 'interactive-terminal' : false),
  );
  const { token: slashToken, trackCaret: trackSlashCaret, resetCaret: resetSlashCaret } = useSlashCommandToken(draftKey, text);
  const slashState = useMemo(() => {
    if (isProviderAgent || !slashToken) return null;
    const { filter } = slashToken;
    const skillMatched = filter.length === 0
      ? availableSkills
      : availableSkills.filter((s) => s.name.toLowerCase().includes(filter));
    const skillNames = new Set(availableSkills.map((s) => s.name.toLowerCase()));
    const builtinMatched = builtinCommands.filter((c) => {
      if (skillNames.has(c.name.toLowerCase())) return false;
      if (filter.length === 0) return true;
      return c.name.toLowerCase().includes(filter)
        || c.aliases.some((a) => a.toLowerCase().includes(filter));
    });
    const matched: SlashItem[] = [
      ...skillMatched.map((s): SlashItem => ({ kind: 'skill', name: s.name, skill: s })),
      ...builtinMatched.map((c): SlashItem => ({ kind: 'builtin', name: c.name, builtin: c })),
    ];
    return { filter, matched };
  }, [slashToken, availableSkills, builtinCommands, isProviderAgent]);

  const slashOpen = slashState !== null;
  const slashKey = slashState?.filter;
  useEffect(() => {
    setSlashIndex(0);
    slashListRef.current?.scrollTo({ top: 0 });
  }, [slashKey]);
  // 방향키로 활성 항목이 max-h 스크롤 영역 밖으로 나가면 최소 이동으로 따라간다.
  useEffect(() => {
    if (!slashKeyboardNavRef.current) return;
    slashKeyboardNavRef.current = false;
    slashListRef.current
      ?.querySelector<HTMLElement>('[data-slash-active="true"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [slashIndex]);

  const confirmSlash = useCallback((item: SlashItem) => {
    const el = textareaRef.current;
    if (!el || !slashToken || el.value !== text || isInputComposing(el)) return;
    // 구분자까지 한 번에 편집해야 다음 커서 이동을 덮어쓰지 않고 뒤의 인자도 보존한다.
    const separator = text.charAt(slashToken.end);
    replaceFieldSelection(el, { start: slashToken.start, end: slashToken.end + separator.length },
      `/${item.name}${separator || ' '}`);
    resetSlashCaret();
  }, [text, slashToken, resetSlashCaret]);

  // §5.5 #17-23 — 이 세션의 프롬프트를 ↑/↓ 로(첫 줄 ↑ · 끝 줄 ↓ 만, 슬래시·IME 중엔 쉼). 진입은 두 번 누름(첫 키는 힌트, 꺼낼 게 없으면 안 가로챈다).
  // 목록은 구독 ❌ — 키를 누를 때 commandHistory 캐시에서 읽는다(큐 구독은 리렌더만 늘고 완료분이 빠진다). 탭을 옮기면 탐색 상태를 버린다.
  useEffect(() => {
    historyNavRef.current = null;
    historyHintRef.current = null;
    setHistoryHint(null);
  }, [agentId, activeSessionId]);
  // 저장분이 없으면 완료 아카이브에서 한 번 끌어온다(이후 입구는 addCommand). 아카이브를 의존성에 둔다 — 창을 연 순간엔 스냅샷이 없을 수 있다
  // (구조적 공유라 리렌더 부담 없음).
  const completedForAgent = useGraphStore((s) => s.completedCommands[agentId]);
  useEffect(() => {
    if (activeSessionId === null) return; // 메인 탭은 보낼 때마다 새 세션이 생기므로 시드할 과거가 없다
    if (hasCommandHistory(agentId, activeSessionId)) return;
    const st = useGraphStore.getState();
    const seen = [
      ...(st.completedCommands[agentId] ?? []),
      ...(st.queuedCommands[agentId] ?? []),
    ]
      .filter((c) => c.subAgentId === activeSessionId) // 세션 단위 — 옆 탭 명령이 섞이지 않게
      .filter((c) => !c.edgeId) // Task Edge 로 주입된 것은 사용자가 친 명령이 아니다
      .filter((c) => !c.silent) // §5.3 #9-1 (P) — 우리가 끼운 압축도 사용자가 친 것이 아니다(↑ 로 나오면 안 된다)
      .sort((a, b) => a.timestamp - b.timestamp)
      .map((c) => c.text ?? '');
    seedCommandHistory(agentId, activeSessionId, seen);
  }, [agentId, activeSessionId, completedForAgent]);
  const applyHistoryText = useCallback((value: string) => {
    const el = textareaRef.current;
    if (!el || isInputComposing(el)) return;
    setText(value);
    restoreCaret(el, value, value.length);
  }, [setText, restoreCaret]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    // §6 — Enter 는 보내기, 줄바꿈은 Shift+Enter 뿐. 기준은 "입력기가 키를 먹었나": 먹힌 키(일·중 변환 확정)는 흘려보내고
    // 빠져나온 Enter(한글 확정)는 보낸다 — 뭉뚱그리면 첫 Enter 가 줄바꿈이 된다(`decideEnterKey`).
    const imeConsumed = isImeConsumedKey(e.nativeEvent);
    const composing = imeConsumed || isInputComposing(e.currentTarget);
    const slashMatched = slashOpen && slashState ? slashState.matched : [];
    const enter = decideEnterKey({
      key: e.key,
      shiftKey: e.shiftKey,
      chordKey: e.ctrlKey || e.metaKey,
      imeConsumed,
      slashMatchCount: slashMatched.length,
    });
    if (enterCancelsDefault(enter)) {
      e.preventDefault();
      if (enter.kind === 'imeCommit') return;
      if (enter.kind === 'slash') {
        const picked = slashMatched[Math.min(slashIndex, slashMatched.length - 1)];
        if (picked) confirmSlash(picked);
      } else {
        // 실행 중 Enter 는 덧말(큐에 넣기) — Enter 로 중지하지 않는다(중지는 [중지] 버튼).
        handleSubmit((e.currentTarget as HTMLTextAreaElement).value);
      }
      return;
    }
    // 나머지 명령(슬래시 Tab/Escape · 이력 방향키)은 종전대로 입력기의 후보 확정·이동이 우선이다.
    if (composing) return;
    if (slashOpen && slashState) {
      const matched = slashState.matched;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (matched.length > 0) {
          slashKeyboardNavRef.current = true;
          setSlashIndex((i) => Math.min(matched.length - 1, i + 1));
        }
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (matched.length > 0) {
          slashKeyboardNavRef.current = true;
          setSlashIndex((i) => Math.max(0, i - 1));
        }
        return;
      }
      // Enter 로 고르는 길은 위 decideEnterKey 가 이미 집행했다 — 여기는 Tab 만 남는다.
      if (e.key === 'Tab' && matched.length > 0) {
        e.preventDefault();
        const picked = matched[Math.min(slashIndex, matched.length - 1)];
        if (picked) confirmSlash(picked);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        resetSlashCaret();
        if (slashToken && text.slice(slashToken.end).trim()) {
          focusWithSelection(e.currentTarget as HTMLTextAreaElement, { start: text.length, end: text.length });
        } else {
          setText('');
        }
        return;
      }
    }
    // 명령 히스토리 (↑/↓) — 슬래시 드롭다운 비활성 + IME 조합 아님 + 커서 collapsed 일 때만.
    const isArrow = e.key === 'ArrowUp' || e.key === 'ArrowDown';
    // 방향키가 아닌 키를 누르면 힌트를 내린다(= 다음엔 다시 두 번 눌러야 들어간다).
    if (!isArrow && historyHintRef.current !== null) setHint(null);
    if (!slashOpen && isArrow) {
      const el = textareaRef.current;
      if (el && el.selectionStart === el.selectionEnd) {
        // 커서 이동이 우선 — 가로채지 않고(preventDefault ❌) 커서가 실제로 움직였는지로 경계를 본다(`\n` 계산은 워드랩 줄에서 틀린다).
        const direction = e.key === 'ArrowUp' ? 'prev' : 'next';
        const beforeCaret = el.selectionStart ?? 0;
        const beforeValue = el.value;
        if (arrowProbeRef.current !== null) clearTimeout(arrowProbeRef.current);
        arrowProbeRef.current = setTimeout(() => {
          arrowProbeRef.current = null;
          const el2 = textareaRef.current;
          if (!el2 || !isCurrentInput(el2, draftKey) || el2 !== el || isInputComposing(el2) || el2.value !== beforeValue) return;
          // 판정 규칙은 순수 함수 한 곳(decideArrowKey)에 있다 — 화면은 결과만 집행한다.
          const outcome = decideArrowKey({
            caretMoved: (el2.selectionStart ?? 0) !== beforeCaret,
            nav: historyNavRef.current,
            hint: historyHintRef.current,
            entries: getCommandHistory(agentId, activeSessionId),
            draft: el2.value,
            direction,
          });
          if (outcome.kind === 'clearHint') setHint(null);
          else if (outcome.kind === 'hint') setHint(outcome.direction);
          else if (outcome.kind === 'apply') {
            historyNavRef.current = outcome.nav;
            setHint(null);
            applyHistoryText(outcome.text);
          }
        }, 0);
      }
    }
    // Shift+Enter 줄 추가 — field-sizing 이 높이를 늦게 늘려 새 줄이 가려질 수 있어 rAF 뒤 caret 이 끝이면 바닥으로 스크롤(엔터 때만 도는 레이아웃 읽기).
    if (e.key === 'Enter' && e.shiftKey) {
      const el = textareaRef.current;
      if (el) {
        const atEnd =
          el.selectionStart === el.selectionEnd && (el.selectionStart ?? 0) >= el.value.length;
        requestAnimationFrame(() => {
          const e2 = textareaRef.current;
          if (!e2 || e2 !== el || !isCurrentInput(e2, draftKey) || isInputComposing(e2)) return;
          autosizeInput(e2); // JS 폴백 환경에서 즉시 재측정(field-sizing 지원 시 no-op)
          if (atEnd) e2.scrollTop = e2.scrollHeight; // 새 줄/caret 을 뷰에 유지
        });
      }
    }
  }, [slashOpen, slashState, slashIndex, slashToken, confirmSlash, resetSlashCaret, text, setText, handleSubmit, agentId, activeSessionId, applyHistoryText, setHint, draftKey, isCurrentInput]);

  const handleInput = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    // ⚠ 타이핑 핫패스 — field-sizing 지원 시 autosizeInput 은 no-op(강제 reflow 0회).
    //   여기에 per-keystroke 레이아웃 읽기(scrollHeight 등)를 다시 넣으면 입력 지연 회귀.
    autosizeInput(el);
    // 사용자가 직접 타이핑하면 히스토리 탐색·힌트 종료(다음 ↑ 는 현재 편집분을 prefix·draft 로 다시 시작).
    historyNavRef.current = null;
    if (historyHintRef.current !== null) setHint(null);
    // 타이핑 = 완료 알림 확인 — 도트 녹색→회색.
    if (activeSessionId) markSubAcknowledged(activeSessionId);
  }, [activeSessionId, markSubAcknowledged, setHint]);

  // §5.5 #17 — 입력칸의 x. 값을 갈아 끼우지 않고 편집 명령 한 번으로 지워 Ctrl/Cmd+Z 로 되살아난다.
  //   지우기가 보통의 input 이벤트로 흐르므로 초안·히스토리 해제·슬래시 닫기·높이는 타이핑과 같은 길이다.
  //   첨부는 건드리지 않는다 — 그림 떼기는 서버 파일까지 지우고 되돌릴 길이 없다(각 그림의 x 로 뗀다).
  const handleClearInput = useCallback(() => {
    const el = textareaRef.current;
    if (!el || !isCurrentInput(el, draftKey)) return;
    clearFieldText(el);
  }, [draftKey, isCurrentInput]);

  // §5.5 #17-3 — 입력 textarea 우클릭 메뉴를 직접 그린다(Electron 패키지엔 기본 메뉴가 없다). 출력 영역 메뉴와 별개.
  const [inputCtx, setInputCtx] = useState<
    { x: number; y: number; start: number; end: number; hasSel: boolean; field: HTMLTextAreaElement; value: string; owner: string } | null
  >(null);
  const closeInputCtx = useCallback(() => setInputCtx(null), []);

  const handleInputContextMenu = useCallback((e: React.MouseEvent<HTMLTextAreaElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    setInputCtx({ x: e.clientX, y: e.clientY, start, end, hasSel: end > start, field: el, value: el.value, owner: draftKey });
  }, [draftKey]);

  // 지정 범위를 insert 로 교체하고 caret/높이 복원 (Cut=빈 문자열, Paste=클립보드 텍스트).
  const replaceInputRange = useCallback((ctx: NonNullable<typeof inputCtx>, insert: string) => {
    const el = ctx.field;
    afterInputComposition(el, () => {
      // Clipboard reads may finish after typing, switching tabs or closing this input.
      if (!isCurrentInput(el, ctx.owner) || el.value !== ctx.value || el.ownerDocument.activeElement !== el
        || el.selectionStart !== ctx.start || el.selectionEnd !== ctx.end) return;
      const next = replaceTextRange(el.value, ctx.start, ctx.end, insert);
      setText(next.text);
      restoreCaret(el, next.text, next.caret);
    });
  }, [setText, isCurrentInput, restoreCaret]);

  const inputCtxItems = useMemo<ContextMenuItem[]>(() => {
    const ctx = inputCtx;
    const hasSel = ctx?.hasSel ?? false;
    const selectionRequired = t('ide.mainArea.ctxSelectionRequired');
    const selText = (): string => {
      if (!ctx) return '';
      return ctx.value.slice(ctx.start, ctx.end);
    };
    return [
      {
        label: t('ide.mainArea.inputCtxCut'),
        disabled: !hasSel,
        disabledTitle: selectionRequired,
        onClick: () => {
          if (!ctx) return;
          const s = selText();
          if (s && typeof navigator !== 'undefined' && navigator.clipboard) {
            navigator.clipboard.writeText(s).catch(() => {});
          }
          replaceInputRange(ctx, '');
        },
      },
      {
        label: t('ide.mainArea.inputCtxCopy'),
        disabled: !hasSel,
        disabledTitle: selectionRequired,
        onClick: () => {
          const s = selText();
          if (s && typeof navigator !== 'undefined' && navigator.clipboard) {
            navigator.clipboard.writeText(s).catch(() => {});
          }
        },
      },
      {
        // §5.5 #17-3 (판올림 번호 발급 대기) — 입력창에서 고른 글자도 같은 함수로 검색한다.
        label: t('ide.mainArea.ctxSearchWeb'),
        disabled: !hasSel,
        disabledTitle: selectionRequired,
        onClick: () => { openWebSearch(selText()); },
      },
      {
        label: t('ide.mainArea.inputCtxPaste'),
        onClick: () => {
          if (!ctx || typeof navigator === 'undefined' || !navigator.clipboard?.readText) return;
          navigator.clipboard
            .readText()
            .then((clip) => {
              if (!clip) return;
              const plan = planPaste(clip);
              replaceInputRange(ctx, plan ? plan.text : clip);
              if (plan) recordPaste(plan, clip, ctx.start);
            })
            .catch(() => {});
        },
      },
      {
        label: t('ide.mainArea.inputCtxSelectAll'),
        onClick: () => {
          const el = ctx?.field;
          if (!el || !isCurrentInput(el, ctx.owner) || isInputComposing(el)) return;
          el.focus();
          el.select();
        },
      },
      {
        // §5.5 #17 「붙여넣기 자동 압축」 (E) — 켜짐은 글리프와 아랫줄 둘 다로 말한다(읽어 주는 도구는 글리프를 못 본다).
        id: 'paste-compact',
        label: t('ide.mainArea.pasteCompact.menuLabel'),
        note: t(pasteCompactEnabled ? 'ide.mainArea.pasteCompact.menuNoteOn' : 'ide.mainArea.pasteCompact.menuNoteOff'),
        separatorBefore: true,
        icon: (
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="3" />
            {pasteCompactEnabled && <path d="m8 12 3 3 5-6" />}
          </svg>
        ),
        onClick: () => { setPasteCompactEnabled(!pasteCompactEnabled); },
      },
    ];
  }, [inputCtx, t, replaceInputRange, planPaste, recordPaste, pasteCompactEnabled, setPasteCompactEnabled]);

  return (
    <div ref={inputRootRef} className="relative flex flex-col gap-1.5 border-t border-gray-700 bg-gray-900/80 px-3 py-2">
      {/* §5.5 #17-38 — "듣는 중"은 입력창 위에, 확정된 말은 입력창 글로, 미확정만 이 줄에. */}
      <VoiceInstallDialog
        open={voiceInstallOpen}
        state={voiceAsr.state}
        uiLocale={uiLocale}
        onInstall={() => { void voiceAsr.install(); }}
        onCancel={() => { void voiceAsr.cancel(); }}
        onClose={() => { setVoiceInstallOpen(false); }}
        onReady={() => {
          // §5.19 (B) — 창이 스스로 끝을 알리고 물러나며, 누른 사람이 하려던 일이 이어진다.
          setVoiceInstallOpen(false);
          voiceRef.current.start();
        }}
      />
      <VoiceInputOverlay
        status={voice.status}
        error={voice.error}
        interim={voice.interim}
        analyserRef={voice.analyserRef}
        onStop={voice.stop}
        onDismissError={voice.dismissError}
        onOpenMicSettings={() => { setMicPopupOpen(true); }}
      />
      {/* §5.5 #17-38 ⑮ — 마이크 설정 판. 오버레이와 같은 `bottom-full` 레일이라 새 축이 없고,
          듣는 줄과 동시에 뜨지 않는다(막혀서 뜨는 판이라 듣는 중일 수 없다). */}
      <MicSettingsPopup
        open={micPopupOpen}
        openable={micSettings.openable}
        hintKey={micSettings.hintKey}
        blocked={micBlocked}
        noDevice={micNoDevice}
        insecureContext={voice.error === 'insecure-context'}
        onOpenSettings={handleOpenMicSettings}
        onClose={() => { setMicPopupOpen(false); }}
        denoise={voiceDenoise}
        onDenoiseChange={setIdeVoiceDenoise}
        respace={voiceRespace}
        onRespaceChange={setIdeVoiceRespace}
        echoUnavailable={voice.echoUnavailable}
      />
      {/* §5.5 #17-23 ⑤ — 히스토리 진입 힌트. 경계에서 방향키를 처음 눌렀을 때만 뜨고,
          같은 방향으로 한 번 더 누르면 실제로 히스토리로 들어간다. 꺼낼 게 없으면 아예 안 뜬다.
          받아쓰기 중에는 내린다 — 같은 자리를 두 장이 나눠 쓰지 않는다(방향키 안내는 지금 쓸모가 없다). */}
      {historyHint !== null && !slashOpen && !voiceActive && (
        <div className="pointer-events-none absolute bottom-full left-3 mb-1 flex items-center gap-1.5 rounded border border-gray-700 bg-gray-900 px-2 py-1 text-[12px] text-gray-300 shadow-lg">
          <span className="flex h-4 w-4 items-center justify-center rounded border border-gray-600 bg-gray-800 text-gray-300">
            <svg
              className="h-2.5 w-2.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {historyHint === 'prev' ? (
                <>
                  <path d="M12 19V5" />
                  <path d="M5 12l7-7 7 7" />
                </>
              ) : (
                <>
                  <path d="M12 5v14" />
                  <path d="M19 12l-7 7-7-7" />
                </>
              )}
            </svg>
          </span>
          <span>{t(historyHint === 'prev' ? 'ide.mainArea.historyHintPrev' : 'ide.mainArea.historyHintNext')}</span>
        </div>
      )}
      {/* §5.5 #17-2 — 슬래시 자동완성 드롭다운(입력행 바로 위) */}
      {slashOpen && slashState && (
        <div ref={slashListRef} className={`absolute bottom-full left-0 right-0 max-h-72 overflow-y-auto rounded-t border border-b-0 border-gray-700 bg-gray-900 shadow-lg scrollbar-thin ${voiceActive ? 'mb-[46px]' : 'mb-1'}`}>
          {/* §5.5 #17-2 (보강) — 주입원 통제로 슬래시가 꺼진 프로젝트에서는 **목록 전부**가 거절된다.
              항목마다 배지를 달면 개별 축(터미널 전용·미설치)의 배지가 묻히므로 머리에 한 줄만 세우고,
              끄는 자리를 가리킨다. 목록 자체는 걸러내지 않는다 — 켠 뒤에 무엇을 얻는지 보여야 한다. */}
          {!slashCommandsEnabled && (
            <div className="sticky top-0 z-10 flex flex-wrap items-start gap-1.5 border-b border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[12px] leading-snug text-amber-300/90">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="mt-px h-3.5 w-3.5 flex-shrink-0"
                aria-hidden="true"
              >
                <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
                <path d="M12 9v4" />
                <path d="M12 17h.01" />
              </svg>
              <span className="min-w-0 flex-1 basis-48">{t('ide.mainArea.slashDisabledByContext', { contextSources: t('ide.activityBar.context') })}</span>
              {/* §5.5 #17-2 (b-1) — mousedown 을 막아 입력칸 초점(= 이 드롭다운)을 잃지 않는다. */}
              <button
                type="button"
                onMouseDown={(ev) => ev.preventDefault()}
                onClick={openContextSources}
                className="ml-auto inline-flex flex-shrink-0 items-center gap-1 rounded border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[12px] font-medium text-amber-200 transition-colors hover:bg-amber-500/25 focus:outline-none focus-visible:ring-1 focus-visible:ring-amber-300"
              >
                <span>{t('ide.mainArea.slashDisabledOpenContext', { contextSources: t('ide.activityBar.context') })}</span>
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-3.5 w-3.5 flex-shrink-0"
                  aria-hidden="true"
                >
                  <path d="M5 12h14" />
                  <path d="m12 5 7 7-7 7" />
                </svg>
              </button>
            </div>
          )}
          {slashState.matched.length === 0 ? (
            <div className="px-3 py-2 text-[12px] text-gray-500">
              {skillsLoaded ? t('ide.mainArea.slashEmpty') : t('ide.mainArea.slashLoading')}
            </div>
          ) : (
            slashState.matched.map((item, idx) => {
              const isActive = idx === Math.min(slashIndex, slashState.matched.length - 1);
              // 내장 명령은 sky, 스킬은 emerald(project)/purple(그 외).
              const accentBg = item.kind === 'builtin'
                ? 'bg-sky-500/15'
                : item.skill.source === 'project' ? 'bg-emerald-500/15' : 'bg-purple-500/15';
              const accentText = item.kind === 'builtin'
                ? 'text-sky-400'
                : item.skill.source === 'project' ? 'text-emerald-400' : 'text-purple-400';
              // §5.5 #17-2 (보강) — 내장 명령 설명만 로케일을 따른다(스킬 설명은 작성자의 말 그대로).
              const description = item.kind === 'builtin'
                ? builtinSlashDescription(item.builtin.name, item.builtin.description, {
                    enCopy: (key) => i18n.getResource('en', 'translation', key),
                    translate: (key) => t(key),
                  })
                : item.skill.description;
              return (
                <button
                  key={`${item.kind}:${item.name}`}
                  type="button"
                  data-slash-active={isActive ? 'true' : undefined}
                  onMouseDown={(ev) => { ev.preventDefault(); confirmSlash(item); }}
                  onMouseEnter={() => setSlashIndex(idx)}
                  className={`flex w-full flex-col gap-0.5 px-3 py-1.5 text-left transition-colors ${isActive ? accentBg : 'hover:bg-gray-800/60'}`}
                >
                  <div className="flex items-center gap-1.5">
                    <span className={`font-mono text-[12px] font-semibold ${accentText}`}>/{item.name}</span>
                    {item.kind === 'skill' && item.skill.source === 'plugin' && item.skill.pluginName && (
                      <span className="rounded bg-purple-500/15 px-1 py-0.5 text-[12px] uppercase tracking-wide text-purple-400/80">
                        {item.skill.pluginName}
                      </span>
                    )}
                    {/* §5.5 #17-33 ⑦ — CLI 가 슬래시를 못 푸는 항목은 알리기만 한다(설치는 Skills 사이드바·플러그인 창 — 드롭다운이 git 설치를 시작하면 안 된다). */}
                    {item.kind === 'skill' && <SkillStateTag skill={item.skill} />}
                    {item.kind === 'builtin' && (
                      <span className="rounded bg-sky-500/15 px-1 py-0.5 text-[12px] uppercase tracking-wide text-sky-400/80">
                        {t('ide.mainArea.slashBuiltin')}
                      </span>
                    )}
                    {item.kind === 'builtin' && item.builtin.aliases.length > 0 && (
                      <span className="font-mono text-[12px] text-gray-600">
                        {item.builtin.aliases.map((a) => `/${a}`).join(' ')}
                      </span>
                    )}
                    {/* §4 (슬래시 명령 가용성) — 헤드리스에서 CLI 가 거절하는 명령을 고르기 전에 표시한다. */}
                    {item.kind === 'builtin' && slashCommandNeedsTerminal(item.name, isInteractiveTerminalAgent) && (
                      <span className="flex items-center gap-0.5 rounded bg-amber-500/15 px-1 py-0.5 text-[12px] tracking-wide text-amber-400/90">
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="h-3 w-3"
                          aria-hidden="true"
                        >
                          <rect x="3" y="4" width="18" height="16" rx="2" />
                          <path d="m7 9 3 3-3 3M13 15h4" />
                        </svg>
                        {t('ide.mainArea.slashNeedsTerminal')}
                      </span>
                    )}
                  </div>
                  {description && (
                    <span className="line-clamp-2 text-[12px] leading-tight text-gray-500">
                      {description}
                    </span>
                  )}
                </button>
              );
            })
          )}
          <div className="border-t border-gray-800 bg-gray-950/70 px-3 py-1 text-[12px] text-gray-600">
            {t('ide.mainArea.slashHint')}
          </div>
        </div>
      )}
      {/* §5.5 #17-18 ⑤ — 대기 덧말의 상태·칩·삭제는 말풍선(CollapsiblePrompt) 안에 있다 — 여기 대기 줄을 다시 그리지 마라. */}
      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {attachments.map((a) => {
            // §5.5 #17-25 — 안 보낸 첨부는 자리를 넘겨, 라이트박스 주석 저장이 이 자리를 교체한다.
            const openPreview = a.uploading || a.error ? undefined : (): void => {
              const previewUrl = attachmentPreviewUrl(a);
              if (previewUrl) openImageLightbox(previewUrl, lightboxOrigin(), { agentId, sessionId: activeSessionId, tempId: a.tempId });
            };
            return (
            <div
              key={a.tempId}
              className="group relative h-12 w-12 flex-shrink-0 overflow-hidden rounded border border-gray-700 bg-gray-800"
              title={a.error === MISSING_ATTACHMENT_ERROR ? t('ide.mainArea.attachmentMissing')
                : a.error ?? (a.uploading ? t('panel.commandQueue.uploading') : t('panel.commandQueue.attached'))}
            >
              <img
                src={attachmentPreviewUrl(a) || undefined}
                alt={basenameOf(a.serverPath) || t('panel.commandQueue.attached')}
                {...pressable(openPreview)}
                onClick={openPreview}
                className={`h-full w-full object-cover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-400 ${openPreview ? 'cursor-zoom-in' : 'opacity-40'}`}
              />
              {a.uploading && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-blue-400 border-t-transparent" />
                </div>
              )}
              {a.error && (
                <div className="absolute inset-0 flex items-center justify-center bg-red-900/60">
                  <span className="text-[12px] font-semibold text-red-200">{t('ide.mainArea.attachmentError')}</span>
                </div>
              )}
              <button
                type="button"
                onClick={() => removeAttachment(a.tempId)}
                className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded bg-black/70 text-[12px] text-gray-200 opacity-0 transition-opacity hover:bg-red-600 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:h-6 pointer-coarse:w-6 pointer-coarse:opacity-100"
                aria-label={t('panel.commandQueue.removeAttachment')}
              >
                <svg className="h-2.5 w-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3}>
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
            );
          })}
        </div>
      )}
      {sessionDraft?.sendError && (
        <div role="status" className="mb-1 flex flex-wrap items-center gap-2 text-[12px] leading-relaxed text-gray-400">
          <span className="min-w-0 flex-1 basis-40">{t('ide.orchestra.readiness.retry', { engine: sessionDraft.sendError.engine === 'codex' ? 'Codex' : 'Claude' })}</span>
          <button type="button" className="rounded border border-amber-500/30 px-2 py-1 hover:bg-amber-500/10"
            onClick={() => { if (sessionDraft.sendError) void useGraphStore.getState().prepareOrchestraEngine({ engine: sessionDraft.sendError.engine, action: 'refresh' }); }}>
            {t('ide.orchestra.readiness.recheck')}
          </button>
        </div>
      )}
      {(localImagesUnsupported || sessionDraft?.sendFailure) && (
        <div role="alert" className="mb-1 text-[12px] leading-relaxed text-amber-400">
          {t(localImagesUnsupported || sessionDraft?.sendFailure === 'local-images-unsupported'
            ? 'ide.mainArea.localImagesUnsupported'
            : sessionDraft?.sendFailure === 'attachments-missing' ? 'ide.mainArea.attachmentsMissing'
            : sessionDraft?.sendFailure === 'rejected' ? 'ide.mainArea.sendRejected' : 'ide.mainArea.sendUnconfirmed')}
        </div>
      )}
      {/* §5.5 #17-9 ⑰(c-1) — 백단 셸 띠를 두지 마라(셸 수만 보고 "계속 입력해도 된다"고 적어 말이 줄에 섰다).
         셸은 활동바 숫자·사이드바 [셸] 칩이 말한다(`sessionRunTruth.test.ts` (K)). */}
      {/* §5.5 #17-10 ⑥-6 — 무응답 띠를 두지 마라(그 [중지]는 입력줄 [중지]와 두 벌). 경과는 "작업 중…" 줄이 말한다(`sessionRunTruth.test.ts` (G)). */}
      {/* §2.4 — [중지] 결과가 `nothing`·`failed` 면 알린다. `nothing` = 화면의 "실행 중"이 거짓이라 강제 마감(기존 `stop-all`)을 함께 연다. */}
      {(stopOutcome.kind === 'nothing' || stopOutcome.kind === 'failed') && (
        <div role="status" className="mb-1 flex flex-wrap items-center gap-2 text-[12px] leading-relaxed text-amber-300">
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
            <path d="M12 9v4" />
            <path d="M12 17h.01" />
          </svg>
          <span className="min-w-0 flex-1 basis-40" title={stopOutcome.kind === 'nothing' ? t('ide.mainArea.stopNothingHint') : undefined}>
            {stopOutcome.kind === 'nothing'
              ? t('ide.mainArea.stopNothing')
              : t('ide.mainArea.stopFailed', { status: stopOutcome.status ?? 0 })}
          </span>
          {stopOutcome.kind === 'nothing' ? (
            <button
              type="button"
              onClick={forceStop}
              disabled={stopping}
              title={t('ide.mainArea.stopForceTitle')}
              className="rounded border border-red-500/40 px-2 py-1 text-red-300 hover:bg-red-500/10 disabled:opacity-50"
            >
              {stopping ? t('ide.mainArea.stopping') : t('ide.mainArea.stopForce')}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStop}
              disabled={stopping}
              className="rounded border border-amber-500/30 px-2 py-1 hover:bg-amber-500/10 disabled:opacity-50"
            >
              {stopping ? t('ide.mainArea.stopping') : t('ide.mainArea.stopRetry')}
            </button>
          )}
          <button
            type="button"
            onClick={clearStopOutcome}
            title={t('ide.mainArea.voiceErrDismiss')}
            aria-label={t('ide.mainArea.voiceErrDismiss')}
            className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-amber-300/70 transition-colors hover:bg-amber-500/10 hover:text-amber-200"
          >
            <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      )}
      {pasteCompaction.notice && (
        <PasteCompactNotice
          beforeTokens={pasteCompaction.notice.beforeTokens}
          afterTokens={pasteCompaction.notice.afterTokens}
          stats={pasteCompaction.notice.stats}
          autoEnabled={pasteCompactEnabled}
          onRestore={() => { pasteCompaction.restore(textareaRef.current); }}
          onTurnOff={() => { setPasteCompactEnabled(false); }}
          onDismiss={dismissPasteNotice}
        />
      )}
      <div className="flex items-center gap-2">
        <span className="text-[13px] font-bold text-blue-400">{'>'}</span>
        {/* textarea 는 w-full, 축소(min-w-0)는 wrapper — textarea 가 flex 항목이면 field-sizing 이 폭을 늘려 줄바꿈·세로 확장이 안 된다. */}
        <div className="min-w-0 flex-1">
          <textarea
            key={draftKey}
            ref={textareaRef}
            value={heldInput.value}
            onChange={(e) => { trackSlashCaret(e.target); setText(heldInput.adopt(e.target.value)); }}
            onSelect={(e) => trackSlashCaret(e.currentTarget)}
            onKeyDown={handleKeyDown}
            onInput={handleInput}
            onBlur={() => setHint(null)} // 포커스를 잃으면 히스토리 힌트도 내린다
            onPaste={handlePaste}
            onContextMenu={handleInputContextMenu}
            // 전역 입력칸 메뉴(`GlobalTextFieldContextMenu`)에게 "여긴 내가 맡는다"고 알린다 —
            // 전역이 가로채면 이 메뉴의 [웹에서 검색] 이 통째로 죽는다.
            data-text-menu="own"
            // §6 — 전역 IME 가드에게 "Enter 는 내가 맡는다"고 알린다. 가드가 조합 중 Enter 를 붙들면
            //   이 칸에는 브라우저 기본 줄바꿈만 남아 첫 Enter 가 전송이 아니라 줄바꿈이 된다.
            {...IME_ENTER_OWNER}
            rows={1}
            placeholder={activeSessionId === null ? t('ide.mainArea.inputPlaceholderNew') : t('ide.mainArea.inputPlaceholder')}
            className="scrollbar-thin block min-h-[28px] w-full resize-none bg-transparent text-[13px] leading-7 text-gray-200 placeholder-gray-500 outline-none"
            style={
              INPUT_FIELD_SIZING
                ? ({ maxHeight: INPUT_MAX_HEIGHT, fieldSizing: 'content' } as React.CSSProperties)
                : { maxHeight: INPUT_MAX_HEIGHT }
            }
            data-ide-input={agentId}
            data-ide-input-session={activeSessionId ?? ''}
          />
        </div>
        {/* §5.5 #17 — 입력칸의 x. 쓴 글이 있을 때만 선다(빈 칸의 x 는 누를 것이 없다).
            누르는 순간 입력칸이 초점을 잃어 한글 조합이 먼저 확정되고, 지운 뒤 초점은 입력칸으로 돌아간다. */}
        {text.length > 0 && (
          <button
            type="button"
            onClick={handleClearInput}
            aria-label={t('ide.mainArea.inputClear')}
            title={`${t('ide.mainArea.inputClear')}\n${t('ide.mainArea.inputClearUndoHint', { shortcut: undoShortcut })}`}
            className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-gray-500 transition-colors hover:bg-gray-800 hover:text-gray-200 pointer-coarse:h-8 pointer-coarse:w-8"
          >
            <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        )}
        {/* §5.5 #17-38 — 마이크. 실행/중지 왼쪽에 상주하고, 듣는 중에는 같은 자리에서 빨갛게 뛴다.
            `aria-pressed` 로 켜짐을 알린다(색만으로는 읽어 주는 도구에 전달되지 않는다). */}
        <button
          type="button"
          onClick={voice.toggle}
          onContextMenu={handleMicContextMenu}
          aria-pressed={voiceActive}
          aria-label={t(voiceActive ? 'ide.mainArea.voiceStop' : 'ide.mainArea.voiceStart', { shortcut: voiceShortcut })}
          // §5.5 #17-38 ⑮ — 호버 힌트는 **단축키 + 우클릭으로 할 수 있는 일**을 함께 말한다.
          //   우클릭 메뉴는 보이지 않는 기능이라 알려 주지 않으면 아무도 찾지 못한다.
          //   `aria-label` 은 동작 이름만 유지한다 — 읽어 주는 도구에 힌트까지 읽히면 길어진다.
          title={`${t(voiceActive ? 'ide.mainArea.voiceStop' : 'ide.mainArea.voiceStart', { shortcut: voiceShortcut })}\n${t('ide.mainArea.voiceMicHintRightClick')}`}
          className={`relative flex h-7 w-7 flex-shrink-0 items-center justify-center rounded border transition-colors ${
            voiceActive
              ? 'border-rose-500/60 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
              : voice.status === 'error'
                ? 'border-red-500/40 text-red-400 hover:bg-red-500/10'
                : 'border-gray-700 text-gray-400 hover:border-gray-500 hover:bg-gray-800 hover:text-gray-200'
          }`}
        >
          {voiceActive && (
            <span className="absolute inset-0 animate-pulse rounded bg-rose-500/10" aria-hidden="true" />
          )}
          <svg className="relative h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
            <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
            <line x1="12" y1="19" x2="12" y2="22" />
          </svg>
        </button>
        {sessionRunning ? (
          // 실행 중: 좌측 [중지](마우스 클릭 전용) + 우측 [덧말](Enter=추가 대화).
          //   중지는 실행을 끊는 파괴적 동작이라 마우스로만 — Enter 는 handleSubmit(덧말)에 배정.
          //   덧말 = 멈추지 않고 후속 메시지를 큐에 추가(서버 busy 가드가 현재 턴 종료 후 이어서 처리).
          <>
            <button
              type="button"
              onClick={handleStop}
              disabled={stopping}
              className="flex h-7 flex-shrink-0 items-center gap-1 rounded bg-red-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-40"
              // §5.5 #17-10 — 이 버튼은 이 세션 탭이 실행 중일 때만 뜬다 = 항상 세션 스코프.
              title={t('ide.mainArea.stopSessionTitle')}
              aria-label={t('ide.mainArea.stop')}
            >
              {stopping ? (
                <span className="inline-block h-2.5 w-2.5 animate-spin rounded-full border-[1.5px] border-white/70 border-t-transparent" />
              ) : (
                <svg className="h-2.5 w-2.5" viewBox="0 0 10 10" fill="currentColor">
                  <rect x="1" y="1" width="8" height="8" rx="1" />
                </svg>
              )}
              {stopping ? t('ide.mainArea.stopping') : t('ide.mainArea.stop')}
            </button>
            <button
              type="button"
              onClick={() => handleSubmit()}
              disabled={!canSubmit}
              className="flex h-7 flex-shrink-0 items-center gap-1 rounded bg-blue-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-30"
              title={hasPendingUploads ? t('panel.commandQueue.waitingForUpload') : t('ide.mainArea.followUpTitle')}
            >
              <svg className="h-2.5 w-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              {t('ide.mainArea.followUp')}
            </button>
          </>
        ) : (
          <>
            {/* §5.5 #17-10 — 입력은 노는데 멈출 게 남으면 전송 옆 컴팩트 [중지](세션 탭 = 그 세션의 백그라운드 서브, 메인 탭 = 에이전트 전체). */}
            {agentBusyElsewhere && (
              <button
                type="button"
                onClick={handleStop}
                disabled={stopping}
                className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded border border-red-500/50 text-red-400 transition-colors hover:bg-red-500/15 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-40"
                title={activeSessionId ? t('ide.mainArea.stopSessionTitle') : t('ide.mainArea.stopAllTitle')}
                aria-label={activeSessionId ? t('ide.mainArea.stop') : t('ide.mainArea.stopAll')}
              >
                {stopping ? (
                  <span className="inline-block h-2.5 w-2.5 animate-spin rounded-full border-[1.5px] border-red-300/70 border-t-transparent" />
                ) : (
                  <svg className="h-2.5 w-2.5" viewBox="0 0 10 10" fill="currentColor">
                    <rect x="1" y="1" width="8" height="8" rx="1" />
                  </svg>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => handleSubmit()}
              disabled={!canSubmit}
              className="flex h-7 flex-shrink-0 items-center rounded bg-blue-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-30"
              title={hasPendingUploads ? t('panel.commandQueue.waitingForUpload') : undefined}
            >
              {t('ide.mainArea.run')}
            </button>
          </>
        )}
      </div>
      {inputCtx && (
        <IDEContextMenu x={inputCtx.x} y={inputCtx.y} items={inputCtxItems} onClose={closeInputCtx} />
      )}
    </div>
  );
}
