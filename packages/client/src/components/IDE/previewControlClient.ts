/**
 * §5.5 #17-27 ⑮ (i) — 웹 페이지 판 조작의 화면 몫. 떠 있는 판을 서버에 신고하고, 이 창에 온 요청을 그 판의 페이지 조각에 넘겨 답을 돌려보낸다.
 * 판은 화면 상태라 서버는 신고로만 안다(영속화 ❌).
 */
import {
  PREVIEW_AGENT_CONTROL_STORAGE_KEY,
  PREVIEW_CONTROL_HEARTBEAT_MS,
  PREVIEW_CONTROL_PAGE_TIMEOUT_MS,
  PREVIEW_CONTROL_PRESENCE_MAX,
  PREVIEW_CONTROL_PRESENCE_PATH,
  PREVIEW_CONTROL_REPLY_PATH,
  PREVIEW_CONTROL_REQUEST,
  PREVIEW_CONTROL_RESULT,
  type PreviewControlErrorCode,
  type PreviewControlReply,
  type PreviewControlRequest,
  type PreviewPresenceEntry,
} from '@vibisual/shared';

export interface PreviewControlHandle {
  root: string;
  relPath: string;
  /** 지금 보는 곳(프로젝트 상대 경로). */
  page: () => string;
  frame: () => HTMLIFrameElement | null;
  allowed: () => boolean;
  /** 다시 그리고 새 문서가 위치를 신고할 때까지 기다린다. */
  reload: () => Promise<void>;
  /** 에이전트가 만지는 중임을 판 위에 잠깐 보인다. */
  onActing: () => void;
  /** ⑱ (j) ⑤ — 메시지 다리가 없는 판(격리 웹뷰)은 직접 실행한다. 있으면 `frame` 대신 이것을 쓴다. */
  exec?: (req: PreviewControlRequest) => Promise<PreviewControlReply>;
}

/** 창마다 하나. 휴대폰 웹 접속(비보안 컨텍스트)은 `randomUUID` 가 없어 대체값을 쓴다. */
const CLIENT_ID = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
  ? crypto.randomUUID()
  : `c-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;

const handles = new Map<string, PreviewControlHandle & { activeAt: number }>();
let seq = 0;
let lastActiveAt = 0;
let presenceTimer: ReturnType<typeof setTimeout> | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;

export function readPreviewAgentControl(): boolean {
  // 기본은 끔 — 켜기 전에는 신고에 `allowed:false` 로만 실려 AI 에게 아무것도 붙지 않는다.
  try { return localStorage.getItem(PREVIEW_AGENT_CONTROL_STORAGE_KEY) === 'on'; } catch { return false; }
}

export function writePreviewAgentControl(on: boolean): void {
  try { localStorage.setItem(PREVIEW_AGENT_CONTROL_STORAGE_KEY, on ? 'on' : 'off'); } catch { /* 저장 못 해도 이번 창에서는 산다 */ }
}

function presenceList(): PreviewPresenceEntry[] {
  const entries = [...handles.entries()].map(([previewId, h]) => ({
    previewId, root: h.root, relPath: h.relPath, page: h.page(), allowed: h.allowed(), activeAt: h.activeAt,
  }));
  // 보존 중인 판이 신고 상한을 채워도 방금 켠 판은 서버에 닿아야 한다.
  return entries.sort((a, b) => Number(b.allowed) - Number(a.allowed) || b.activeAt - a.activeAt)
    .slice(0, PREVIEW_CONTROL_PRESENCE_MAX);
}

function postPresence(): void {
  void fetch(PREVIEW_CONTROL_PRESENCE_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId: CLIENT_ID, previews: presenceList() }),
  }).catch(() => { /* 다음 박동이 다시 보낸다 */ });
}

/** 열림·주소 변경·토글을 한 번에 모아 보낸다. */
export function schedulePreviewPresence(): void {
  if (presenceTimer) clearTimeout(presenceTimer);
  presenceTimer = setTimeout(() => { presenceTimer = null; postPresence(); }, 250);
}

/** 판을 등록한다. 돌려준 함수로 풀고, `touch` 로 "방금 썼다"를 올린다. */
export function registerPreviewControl(handle: PreviewControlHandle): { id: string; touch: () => void; dispose: () => void } {
  const id = `p${++seq}`;
  handles.set(id, { ...handle, activeAt: 0 });
  if (!heartbeat) heartbeat = setInterval(postPresence, PREVIEW_CONTROL_HEARTBEAT_MS);
  schedulePreviewPresence();
  return {
    id,
    touch: () => {
      const h = handles.get(id);
      if (h) {
        lastActiveAt = Math.max(Date.now(), lastActiveAt + 1);
        h.activeAt = lastActiveAt;
        schedulePreviewPresence();
      }
    },
    dispose: () => {
      handles.delete(id);
      if (handles.size === 0 && heartbeat) { clearInterval(heartbeat); heartbeat = null; }
      schedulePreviewPresence();
    },
  };
}

function sendReply(reply: PreviewControlReply): void {
  void fetch(PREVIEW_CONTROL_REPLY_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(reply),
  }).catch(() => { /* 서버가 시간 초과로 에이전트에게 알린다 */ });
}

function fail(requestId: string, error: PreviewControlErrorCode, text: string): PreviewControlReply {
  return { requestId, ok: false, error, text };
}

/** 페이지 조각에 묻고 답을 기다린다. 조각이 없는 문서(옛 화면·자기 CSP 로 막은 페이지)는 시간 초과로 끝난다. */
export function askPreviewPage(
  frame: HTMLIFrameElement,
  req: Pick<PreviewControlRequest, 'requestId' | 'action' | 'args'>,
  timeoutMs: number = PREVIEW_CONTROL_PAGE_TIMEOUT_MS,
): Promise<PreviewControlReply> {
  const win = frame.contentWindow;
  if (!win) return Promise.resolve(fail(req.requestId, 'no-bridge', 'the page is not loaded yet'));
  return new Promise((resolve) => {
    const done = (r: PreviewControlReply): void => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve(r);
    };
    const onMessage = (e: MessageEvent): void => {
      if (e.source !== win) return;
      const d = e.data as Record<string, unknown> | null;
      if (!d || d[PREVIEW_CONTROL_RESULT] !== true || d.id !== req.requestId) return;
      const ok = d.ok === true;
      const text = typeof d.text === 'string' ? d.text : '';
      done(ok ? { requestId: req.requestId, ok, text } : fail(req.requestId, (typeof d.error === 'string' ? d.error : 'page-error') as PreviewControlErrorCode, text));
    };
    const timer = setTimeout(() => done(fail(req.requestId, 'no-bridge',
      'the page did not answer — it may still be loading, or it blocks our helper script; try reload then snapshot')), timeoutMs);
    window.addEventListener('message', onMessage);
    win.postMessage({ [PREVIEW_CONTROL_REQUEST]: true, id: req.requestId, action: req.action, args: req.args }, '*');
  });
}

/** 서버가 민 요청 — 이 창(clientId)의 것만 처리한다. 다른 창이 받은 같은 방송은 조용히 버린다. */
export async function handlePreviewControlRequest(req: PreviewControlRequest): Promise<void> {
  if (req.clientId !== CLIENT_ID) return;
  const h = handles.get(req.previewId);
  if (!h) { sendReply(fail(req.requestId, 'no-preview', 'that web page pane was just closed')); return; }
  if (!h.allowed()) { sendReply(fail(req.requestId, 'disabled', 'the user turned AI control OFF on this pane')); return; }
  h.onActing();
  if (req.action === 'reload') {
    await h.reload();
    sendReply({ requestId: req.requestId, ok: true, text: `reloaded: ${h.page()}` });
    return;
  }
  if (h.exec) {
    sendReply(await h.exec(req));
    return;
  }
  const frame = h.frame();
  if (!frame) { sendReply(fail(req.requestId, 'no-preview', 'the pane has no page right now')); return; }
  sendReply(await askPreviewPage(frame, req));
}

/** 테스트 전용 — 등록부를 비운다. */
export function resetPreviewControlForTest(): void {
  handles.clear();
  lastActiveAt = 0;
  if (heartbeat) { clearInterval(heartbeat); heartbeat = null; }
  if (presenceTimer) { clearTimeout(presenceTimer); presenceTimer = null; }
}

export function previewControlClientId(): string {
  return CLIENT_ID;
}
