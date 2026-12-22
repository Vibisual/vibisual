/**
 * §4 (CMD ⑫·⑬) — CMD 터미널로 들어가고 나오는 글자의 정책(순수 함수). 지킬 성질은 하나다:
 * 사람이 Enter 를 누르기 전에는 아무것도 실행되지 않는다.
 */

import {
  CMD_COMPOSER_MAX_CHARS,
  CMD_SEND_CONTROL_CHARS,
  CMD_SHELL_PROCESS_NAMES,
  TERMINAL_LINK_SCHEMES,
  TERMINAL_OSC52_MAX_BYTES,
  resolveCmdCliKind,
} from './constants.js';
import type { PlatformName } from './pathCase.js';
import { interactiveShellFamily, quoteShellArg, type InteractiveShellFamily } from './shellQuote.js';

const BRACKETED_PASTE_START = '\u001b[200~';
const BRACKETED_PASTE_END = '\u001b[201~';
/** 붙여넣기 시작·종료열 — 8비트 CSI(`\x9b`) 꼴도 같은 뜻이다. */
const PASTE_MARKERS = /(?:\u001b\[|\u009b)20[01]~/g;
/** 탭·개행을 뺀 C0, DEL, C1(`\x9b` 는 8비트 터미널에서 CSI 다). */
const COMPOSER_CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/** Shift+Enter 가 보낼 바이트. 표에 적히지 않은 CLI 는 `undefined` = xterm 기본 동작 그대로. */
export function cmdShiftEnterBytes(cliKind: string | undefined): string | undefined {
  const row = resolveCmdCliKind(cliKind);
  return 'shiftEnter' in row ? row.shiftEnter : undefined;
}

/**
 * 붙여넣을 글에서 붙여넣기 표지만 걷는다(나머지 글자는 그대로). xterm 5.5 의 `paste` 는 걷지 않아, 본문의 종료열이 괄호를 닫고 뒤의 개행이 실행된다.
 * 걷은 자리가 이어져 새 표지가 될 수 있어(`ESC[20ESC[201~1~`) 더 없을 때까지 되풀이한다.
 */
export function stripPasteMarkers(text: string): string {
  let out = text;
  for (;;) {
    const next = out.replace(PASTE_MARKERS, '');
    if (next === out) return out;
    out = next;
  }
}

/**
 * 작성기 본문을 씻는다 — 개행은 `\n` 하나로, 탭·개행 밖의 제어문자는 걷는다.
 * 끝 개행도 걷는다(입력 줄 끝의 빈 줄은 뜻이 없다).
 */
export function sanitizeComposerText(text: string, max = CMD_COMPOSER_MAX_CHARS): string {
  return stripPasteMarkers(text)
    .replace(/\r\n?/g, '\n')
    .replace(COMPOSER_CONTROL_CHARS, '')
    .slice(0, max)
    .replace(/\n+$/, '');
}

/**
 * 작성기 본문 → PTY 에 한 번에 쓸 글자. 빈 글이면 `''`(아무것도 쓰지 않는다).
 * bracketed paste 가 꺼진 터미널에서는 개행이 곧 실행이고 탭은 셸 자동완성이라 둘 다 공백으로 접는다.
 * 켜진 터미널에서는 xterm 의 붙여넣기처럼 개행을 `\r` 로 싣는다 — 괄호 안이라 실행되지 않는다.
 */
export function frameComposerInsert(text: string, bracketedPaste: boolean): string {
  const body = sanitizeComposerText(text);
  if (!body.trim()) return '';
  if (!bracketedPaste) return body.replace(/[\n\t]+/g, ' ');
  return `${BRACKETED_PASTE_START}${body.replace(/\n/g, '\r')}${BRACKETED_PASTE_END}`;
}

/** 삽입한 경로를 누가 읽는가 — CLI 의 입력창(사람이 읽는 글) 또는 셸의 명령줄. */
export type TerminalInsertTarget =
  | { kind: 'cli' }
  | { kind: 'shell'; family: InteractiveShellFamily | 'powershell' };

export interface TerminalInsertTargetInput {
  cliKind: string | undefined;
  /** PTY 전경 프로세스명(확장자 없는 이름). 모바일 브리지처럼 모르면 `undefined`. */
  foregroundProcess?: string;
  platform: PlatformName;
}

/** 경로를 받을 쪽을 고른다 — 전경 프로세스를 알면 그것이, 모르면 버블의 CLI 종류가 정한다. */
export function terminalInsertTarget(input: TerminalInsertTargetInput): TerminalInsertTarget {
  const proc = (input.foregroundProcess ?? '').trim().toLowerCase();
  const inShell = proc
    ? CMD_SHELL_PROCESS_NAMES.includes(proc)
    : resolveCmdCliKind(input.cliKind).value === 'shell';
  if (!inShell) return { kind: 'cli' };
  if (proc === 'powershell' || proc === 'pwsh') return { kind: 'shell', family: 'powershell' };
  return { kind: 'shell', family: interactiveShellFamily(proc, input.platform) };
}

/** PowerShell 에서 맨몸으로 둬도 뜻이 바뀌지 않는 경로. */
const POWERSHELL_SAFE = /^[A-Za-z0-9_\-.:\\/]+$/;

/** 경로 하나를 받을 쪽 규칙으로 감싼다. 제어문자는 먼저 걷는다 — POSIX 파일 이름에는 개행이 올 수 있고 그것이 곧 실행이다. */
export function quoteTerminalPath(path: string, target: TerminalInsertTarget): string {
  const clean = path.replace(CMD_SEND_CONTROL_CHARS, '');
  if (!clean) return '';
  if (target.kind === 'cli') {
    if (!/[\s"'`]/.test(clean)) return clean;
    return clean.includes('"') ? `'${clean}'` : `"${clean}"`;
  }
  if (target.family === 'powershell') {
    return POWERSHELL_SAFE.test(clean) ? clean : `'${clean.replace(/'/g, "''")}'`;
  }
  // cmd 는 맨 따옴표로 감싸는 첫 토큰 규칙을 쓴다 — `^"` 이스케이프는 `cd`·`dir` 같은 내장 명령이 못 읽고, Windows 경로에는 `"` 가 올 수 없다.
  return quoteShellArg(clean, target.family, target.family === 'cmd');
}

/** 경로 여러 개 → 입력 줄에 넣을 한 토막(끝에 공백 하나, 개행 ❌). 넣을 것이 없으면 `''`. */
export function formatTerminalPathInsert(paths: readonly string[], target: TerminalInsertTarget): string {
  const quoted = paths.map((p) => quoteTerminalPath(p, target)).filter((p) => p.length > 0);
  return quoted.length > 0 ? `${quoted.join(' ')} ` : '';
}

/** PTY 가 도는 기기의 OS — 폰에서 접속하면 클라의 OS 가 아니라 경로 모양이 맞다. */
export function inferTerminalHostPlatform(path: string, clientPlatform: PlatformName): PlatformName {
  if (/^(?:[A-Za-z]:[\\/]|\\\\)/.test(path)) return 'win32';
  return clientPlatform === 'win32' && path.startsWith('/') ? 'linux' : clientPlatform;
}

/**
 * OSC 52 본문(`<선택자>;<base64>`) → 클립보드에 쓸 글자. **쓰기만** 받는다 —
 * 읽기 요청(`?`)에 답하면 터미널 안 프로그램이 클립보드를 훔쳐본다. 비었거나 깨졌거나 크면 `null`.
 */
export function parseOsc52Write(data: string, maxBytes = TERMINAL_OSC52_MAX_BYTES): string | null {
  const sep = data.indexOf(';');
  if (sep < 0 || !/^[cpqs0-7]*$/.test(data.slice(0, sep))) return null;
  const payload = data.slice(sep + 1);
  if (!payload || payload.length > Math.ceil(maxBytes / 3) * 4) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return null;
  try {
    const bin = atob(payload);
    if (bin.length > maxBytes) return null;
    return new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** 터미널 링크를 눌렀을 때 할 일. `file:` 은 열지 않는다 — OS 기본 동작은 실행 파일도 실행한다. */
export type TerminalLinkAction =
  | { kind: 'open'; url: string }
  | { kind: 'copyPath'; path: string }
  | { kind: 'ignore' };

export function terminalLinkAction(uri: string): TerminalLinkAction {
  let url: URL;
  try { url = new URL(uri); } catch { return { kind: 'ignore' }; }
  if (!TERMINAL_LINK_SCHEMES.includes(url.protocol)) return { kind: 'ignore' };
  if (url.protocol !== 'file:') return { kind: 'open', url: url.href };
  try {
    const path = decodeURIComponent(url.pathname)
      .replace(/^\/([A-Za-z]:)/, '$1')
      .replace(CMD_SEND_CONTROL_CHARS, '');
    return path ? { kind: 'copyPath', path } : { kind: 'ignore' };
  } catch {
    return { kind: 'ignore' };
  }
}

/** 스킬·경로를 받을 pane — 마지막으로 초점이 있던 pane, 그것이 닫혔으면 남은 첫 pane. */
export function resolveInsertPaneId(focusedPaneId: string | undefined, paneIds: readonly string[]): string {
  if (focusedPaneId && paneIds.includes(focusedPaneId)) return focusedPaneId;
  return paneIds[0] ?? '0';
}
