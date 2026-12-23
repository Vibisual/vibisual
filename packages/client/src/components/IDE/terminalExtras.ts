// §4 (CMD ⑫) — xterm 하나에 붙이는 조작: Shift+Enter 줄바꿈 · 그림 붙여넣기 · 파일 끌어놓기 · OSC 8 링크 · OSC 52 쓰기 · 글자 폭.
import type { Terminal } from '@xterm/xterm';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { cmdShiftEnterBytes, parseOsc52Write, stripPasteMarkers, terminalLinkAction } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { isImeConsumedKey } from '../../utils/inputComposition.js';
import { settleTerminalComposition } from './terminalComposition.js';

const OSC_CLIPBOARD = 52;
const UNICODE_VERSION = '11';

export interface TerminalExtrasOptions {
  /** 지금 이 버블의 CLI 종류 — 누를 때마다 다시 읽는다(설정은 터미널을 다시 만들지 않고 바뀐다). */
  cliKind: () => string | undefined;
  openLink: (url: string) => void;
  copyText: (text: string) => void;
  /** `file:` 링크를 눌러 경로를 복사했다. */
  onPathCopied: () => void;
  onImages: (images: File[]) => void;
  onPaths: (paths: string[]) => void;
}

function imageFiles(data: DataTransfer | null): File[] {
  return Array.from(data?.files ?? []).filter((f) => f.type.startsWith('image/'));
}

/** 끌어놓은 File 의 절대경로 — preload(webUtils)만 안다. 브라우저 접속이면 빈 문자열. */
function droppedFilePath(file: File): string {
  const bridge = (window as unknown as { api?: { getPathForFile?: (f: File) => string } }).api;
  try { return bridge?.getPathForFile?.(file) ?? ''; } catch { return ''; }
}

/** 그림 하나를 기존 첨부 저장소에 올리고 서버가 정한 절대경로를 받는다(IDE 입력창의 붙여넣기와 같은 엔드포인트). */
export async function uploadTerminalImage(agentId: string, image: File): Promise<string> {
  const sid = useGraphStore.getState().agents.find((a) => a.id === agentId)?.path;
  if (!sid) throw new Error('agent not found');
  const body = new FormData();
  body.append('image', image);
  const res = await fetch(`/api/agent-attachments/${encodeURIComponent(sid)}/upload`, { method: 'POST', body });
  const data = (await res.json().catch(() => ({}))) as { path?: string; error?: string };
  if (!res.ok || !data.path) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data.path;
}

/** 클립보드의 그림들. 이름에 확장자가 있어야 저장소가 그 형식으로 저장한다. */
export async function readClipboardImages(): Promise<File[]> {
  if (!navigator.clipboard?.read) return [];
  const out: File[] = [];
  for (const item of await navigator.clipboard.read()) {
    const type = item.types.find((x) => x.startsWith('image/'));
    if (!type) continue;
    const ext = (type.slice('image/'.length).split('+')[0] ?? 'png').toLowerCase();
    out.push(new File([await item.getType(type)], `clipboard.${ext}`, { type }));
  }
  return out;
}

/** 글 붙여넣기의 한 길 — 프로그램이 bracketed paste 를 켰으면 xterm 이 괄호로 싸 줄마다 전송되지 않는다. PTY 에 원문을 바로 쓰지 마라.
 * xterm 은 붙여넣으며 입력칸을 비우므로 안 보낸 조합 글을 먼저 보낸다. */
export function pasteTerminalText(term: Pick<Terminal, 'paste'>, text: string): void {
  settleTerminalComposition(term);
  term.paste(stripPasteMarkers(text));
}

/** 붙이고, 걷는 함수를 돌려준다. `term.open(host)` 뒤에 부른다. */
export function attachTerminalExtras(term: Terminal, host: HTMLElement, opts: TerminalExtrasOptions): () => void {
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = UNICODE_VERSION;

  // 조합 중인 Enter 는 입력기의 것이다. 막 확정된 음절은 아직 안 갔을 수 있어 먼저 보낸다 — 줄바꿈을 타이머로 미루면 빨리 친 다음 음절이 앞지른다.
  term.attachCustomKeyEventHandler((e) => {
    if (e.key !== 'Enter' || !e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || isImeConsumedKey(e)) return true;
    const bytes = cmdShiftEnterBytes(opts.cliKind());
    if (!bytes) return true;
    // keydown 만 막으면 뒤따르는 keypress 가 Enter 를 보낸다.
    e.preventDefault();
    if (e.type === 'keydown') {
      settleTerminalComposition(term);
      term.input(bytes);
    }
    return false;
  });

  term.options.linkHandler = {
    allowNonHttpProtocols: true, // 스킴 검사는 `terminalLinkAction` 이 한다 — 끄면 `file:` 이 오지 않는다.
    activate: (_event, uri) => {
      const action = terminalLinkAction(uri);
      if (action.kind === 'open') opts.openLink(action.url);
      else if (action.kind === 'copyPath') { opts.copyText(action.path); opts.onPathCopied(); }
    },
    // 보이는 글자와 실제 주소가 다를 수 있어 주소를 툴팁으로 보인다.
    hover: (_event, uri) => { host.title = uri; },
    leave: () => { host.removeAttribute('title'); },
  };

  const clipboard = term.parser.registerOscHandler(OSC_CLIPBOARD, (data) => {
    const text = parseOsc52Write(data);
    if (text !== null) opts.copyText(text);
    return true;
  });

  // 글이 함께 실려 있으면 글이 먼저다(표·문서 복사는 그림을 덤으로 싣는다). 이벤트는 여기서 멈춘다 — xterm 의 처리기까지 가면 두 번 붙는다.
  const onPaste = (e: ClipboardEvent): void => {
    const text = e.clipboardData?.getData('text/plain');
    if (text) {
      e.preventDefault();
      e.stopPropagation();
      pasteTerminalText(term, text);
      return;
    }
    const images = imageFiles(e.clipboardData);
    if (images.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    opts.onImages(images);
  };
  const onDragOver = (e: DragEvent): void => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };
  const onDrop = (e: DragEvent): void => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    const paths = Array.from(e.dataTransfer.files).map(droppedFilePath).filter(Boolean);
    // 경로를 모르는 그림(다른 앱에서 끌어온 그림·폰)은 올려서 경로를 만든다.
    if (paths.length > 0) opts.onPaths(paths);
    else opts.onImages(imageFiles(e.dataTransfer));
  };
  host.addEventListener('paste', onPaste, true);
  host.addEventListener('dragover', onDragOver);
  host.addEventListener('drop', onDrop);

  return () => {
    clipboard.dispose();
    host.removeAttribute('title');
    host.removeEventListener('paste', onPaste, true);
    host.removeEventListener('dragover', onDragOver);
    host.removeEventListener('drop', onDrop);
  };
}
