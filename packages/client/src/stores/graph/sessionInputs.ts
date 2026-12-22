/** §5.3 #28 — IDE 입력칸의 세션별 초안(글·첨부)과 그 저장. */
import type { OrchestraPreparation } from '@vibisual/shared';
import { registerPersistFlush } from '../../utils/persistFlush.js';
import { decodeSessionInputDrafts, encodeSessionInputDrafts } from '../sessionInputDrafts.js';
import { loadJSON, saveJSON } from './storage.js';

/**
 * §5.3 #28 — IDE TerminalInput 세션 스코프 draft(텍스트+첨부). 키 `${agentId}|${sessionId ?? '__new__'}`.
 * `agentInputDrafts`(외부 트리거 1회 prefill)와 별개 채널.
 */
export interface AgentSessionInputAttachment {
  tempId: string;
  previewUrl: string;
  serverPath: string;
  uploading: boolean;
  error?: string;
}
export interface AgentSessionInputDraft {
  text: string;
  attachments: AgentSessionInputAttachment[];
  /** 서버가 실행 전에 거절한 요청의 재전송 안내. 입력을 고치면 걷고, 영속화하지 않는다. */
  sendError?: OrchestraPreparation;
  /** 전송 확인 실패는 자동 재전송하지 않는다. 사용자가 확인하고 다시 보낸다. */
  sendFailure?: 'unconfirmed' | 'rejected' | 'local-images-unsupported' | 'attachments-missing';
}

/** 제출 전에 디스크에서 사라져 서버가 명령을 거절한 첨부의 `error` 값. 썸네일이 이 값을 보고 안내를 고른다. */
export const MISSING_ATTACHMENT_ERROR = 'attachment-missing';

export function agentSessionInputKey(agentId: string, sessionId: string | null): string {
  return `${agentId}|${sessionId ?? '__new__'}`;
}

// IDE TerminalInput 초안은 글과 업로드가 끝난 첨부 경로를 세션별로 함께 보존한다.
// blob URL 은 현재 문서에서만 유효하므로 저장하지 않고, 복원 시 서버 파일로 미리보기를 만든다.
// 기존 Record<key, string> 형식의 텍스트 초안도 계속 읽는다.
const SESSION_INPUT_DRAFTS_KEY = 'vibisual:sessionInputDrafts';

export function loadSessionInputDrafts(): Record<string, AgentSessionInputDraft> {
  return decodeSessionInputDrafts(loadJSON<unknown>(SESSION_INPUT_DRAFTS_KEY, {}));
}

function saveSessionInputDrafts(drafts: Record<string, AgentSessionInputDraft>): void {
  const saved = encodeSessionInputDrafts(drafts);
  saveJSON(SESSION_INPUT_DRAFTS_KEY, Object.keys(saved).length > 0 ? saved : null);
}

// 입력 영속화 debounce — 키마다 동기 `localStorage.setItem` 이면 긴 draft 에서 O(n²) 로 IME 합성이 끊긴다. store 는 동기, 디스크만 trailing debounce.
// 첨부 변경·제출도 같은 스케줄러를 거친다 — 늦게 발화한 debounce 가 비운 draft 를 되살리지 않게. 탭 숨김/종료 시 즉시 flush.
let pendingDraftSave: Record<string, AgentSessionInputDraft> | null = null;
let draftSaveTimer: ReturnType<typeof setTimeout> | null = null;

function flushSessionInputDrafts(): void {
  if (draftSaveTimer !== null) {
    clearTimeout(draftSaveTimer);
    draftSaveTimer = null;
  }
  if (pendingDraftSave !== null) {
    saveSessionInputDrafts(pendingDraftSave);
    pendingDraftSave = null;
  }
}

export function scheduleSaveSessionInputDrafts(drafts: Record<string, AgentSessionInputDraft>): void {
  pendingDraftSave = drafts;
  if (draftSaveTimer !== null) return;
  draftSaveTimer = setTimeout(() => {
    draftSaveTimer = null;
    if (pendingDraftSave !== null) {
      saveSessionInputDrafts(pendingDraftSave);
      pendingDraftSave = null;
    }
  }, 400);
}

// §3.2.1 — 앱 종료는 `app.exit(0)` 이라 아래 세 이벤트가 안 뜬다. main 이 종료 직전에
//   물어봐 주는 창구에도 같은 flush 를 올린다(입력창에 치던 문장을 잃지 않는다).
registerPersistFlush(flushSessionInputDrafts);

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushSessionInputDrafts);
  window.addEventListener('beforeunload', flushSessionInputDrafts);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSessionInputDrafts();
  });
}

// 응답 전에 도착한 snapshot이 실패 시 되돌릴 첨부 blob을 회수하지 못하게 한다.
export const pendingCommandAttachments = new Map<symbol, readonly string[]>();
