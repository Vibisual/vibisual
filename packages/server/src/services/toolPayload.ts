/** 훅이 실어 온 도구 입력·응답에서 파일 경로와 출력을 꺼내는 함수들, 그리고 버블로 바꿀 때 쓰는 도구 이름. */
import path from 'node:path';
import fs from 'node:fs';
import { HOST_PLATFORM } from './pathKey.js';
import { EXTERNAL_NODE_KEY_MARK, isPreviewBundleFile } from '@vibisual/shared';
import type { BubbleType, HookEventPayload } from '@vibisual/shared';
import { MAX_WRITE_DIFF_BYTES } from '@vibisual/shared';
import os from 'node:os';
import { normalize } from './projectLocation.js';

export function hashString(str: string): number {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) >>> 0;
  }
  return hash;
}

/**
 * diff 한 쪽을 디스크에서 읽는다(`Write` 사전 본문·§2.1 #3 공용). 거대 파일은 앞부분만(훅 경로가 막히지 않게 — `clampDiffSide` 가 어차피 자른다), 못 읽으면 `null`.
 * `rejectBinary` 면 NUL 이 보이면 `null` — 리다이렉트가 바이너리를 향해도 이력에 쓰레기가 안 남게(`Write` 는 안 켠다).
 */
export function readDiffSideFromDisk(rawPath: string, opts?: { rejectBinary?: boolean }): string | null {
  try {
    const fsPath = rawPath.replace(/[\\/]/g, path.sep);
    const st = fs.existsSync(fsPath) ? fs.statSync(fsPath) : null;
    if (!st || !st.isFile()) return null;
    const cap = MAX_WRITE_DIFF_BYTES + 64;
    let text: string;
    if (st.size <= cap) {
      text = fs.readFileSync(fsPath, 'utf8');
    } else {
      const fd = fs.openSync(fsPath, 'r');
      try {
        const buf = Buffer.allocUnsafe(cap);
        const read = fs.readSync(fd, buf, 0, cap, 0);
        text = buf.toString('utf8', 0, read);
      } finally {
        fs.closeSync(fd);
      }
    }
    if (opts?.rejectBinary && text.includes('\0')) return null;
    return text;
  } catch {
    return null; // 바이너리/권한/인코딩 실패 → 판정 불가
  }
}

/**
 * §3.6 — 사후 이벤트인가. `PostToolUseFailure` 도 사후다(끝난 도구이고 파일은 중간까지 바뀌었을 수 있다).
 * 판정은 이 한 곳 — 흩어지면 새 종료류 이벤트가 늘 때 한쪽만 고쳐진다.
 */
export function isPostToolPhase(payload: HookEventPayload): boolean {
  return payload.hook_event_name === 'PostToolUse' || payload.hook_event_name === 'PostToolUseFailure';
}

/** 도구별 파일 경로 추출 — 이 표에 없는 도구는 캔버스에 없다. §2.1 #3 — `AUDIT_WRITE_TOOLS`·`DIFF_INPUT_TOOLS` 와 도구를 맞춘다(빠지면 감사엔 남고 지도엔 안 그려진다). */
const FILE_PATH_KEYS: Record<string, readonly string[]> = {
  Read: ['file_path'],
  Write: ['file_path'],
  Edit: ['file_path'],
  MultiEdit: ['file_path'],
  // 후보가 둘인 유일한 도구 — 정규 칸은 `notebook_path` 지만 `file_path` 로 오는 호출도 있다.
  // 후보 목록을 두는 이유가 이것 하나다(shared `parseEditToolObject` 의 폴백과 같은 순서).
  NotebookEdit: ['notebook_path', 'file_path'],
  Grep: ['path'],
  Glob: ['path'],
};

/** Grep/Glob의 path는 보통 디렉토리 — 파일 취급하면 (ext) 레이블/타입이 꼬인다. */
export const DIRECTORY_PATH_TOOLS = new Set(['Grep', 'Glob']);

export function extractFilePath(
  toolInput: Record<string, unknown>,
  toolName: string,
): string | null {
  const keys = FILE_PATH_KEYS[toolName];
  if (!keys) return null;
  for (const key of keys) {
    const raw = toolInput[key];
    if (typeof raw === 'string') return normalize(raw);
  }
  return null;
}

/** tool_response에서 Bash 출력 텍스트 추출 */
export function extractBashOutput(response: Record<string, unknown> | undefined): string {
  if (!response) return '';
  // content 배열 형태: [{ type: 'text', text: '...' }]
  const content = response['content'];
  if (Array.isArray(content)) {
    const texts: string[] = [];
    for (const item of content) {
      if (typeof item === 'object' && item !== null && 'text' in item) {
        const text = (item as Record<string, unknown>)['text'];
        if (typeof text === 'string') texts.push(text);
      }
    }
    if (texts.length > 0) return texts.join('\n');
  }
  // stdout/stderr 형태
  const stdout = response['stdout'];
  const stderr = response['stderr'];
  const parts: string[] = [];
  if (typeof stdout === 'string' && stdout) parts.push(stdout);
  if (typeof stderr === 'string' && stderr) parts.push(`[stderr] ${stderr}`);
  if (parts.length > 0) return parts.join('\n');
  // 단순 문자열
  if (typeof response['output'] === 'string') return response['output'];
  return '';
}

/** tool_response 에서 텍스트 본문을 관대하게 추출 (Grep/Glob 등 — content 가 string 인 경우 포함). */
function extractToolText(response: Record<string, unknown> | undefined): string {
  if (!response) return '';
  const content = response['content'];
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const texts: string[] = [];
    for (const item of content) {
      if (typeof item === 'string') { texts.push(item); continue; }
      if (typeof item === 'object' && item !== null && 'text' in item) {
        const text = (item as Record<string, unknown>)['text'];
        if (typeof text === 'string') texts.push(text);
      }
    }
    if (texts.length > 0) return texts.join('\n');
  }
  for (const key of ['stdout', 'output', 'text', 'result']) {
    const v = response[key];
    if (typeof v === 'string' && v) return v;
  }
  return '';
}

/**
 * Grep/Glob 폴더 호출의 tool_response 에서 결과 파일 절대경로를 뽑는다(§2.1 — 줄당 경로 또는 줄 앞 path 토큰).
 * 경로는 cwd 또는 `folderAbs` 기준이라 두 base 로 풀되, 디스크에 실재하고 `folderAbs` 하위인 파일만 받는다(잘못된 base 의 가짜 경로 배제).
 */
export function extractDirToolFiles(
  toolResponse: Record<string, unknown> | undefined,
  cwd: string | undefined,
  folderAbs: string,
  limit: number,
): string[] {
  if (limit <= 0) return [];
  const folderNorm = normalize(folderAbs);
  const bases = [folderAbs, cwd].filter((b): b is string => !!b);
  if (bases.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  let documentCount = 0;

  // Claude Code Grep `files_with_matches` / Glob 의 실제 tool_response 는
  // `{filenames: string[], numFiles, mode?, truncated?, durationMs?}` 구조 — 텍스트 파싱 전에 우선 사용.
  // 절대경로(또는 cwd 기준 상대경로)로 들어오므로 text 파싱과 동일한 검증(폴더 하위 + 실존)을 거친다.
  const structured = toolResponse?.['filenames'];
  if (Array.isArray(structured)) {
    for (const raw of structured) {
      if (typeof raw !== 'string' || !raw) continue;
      const candidate = raw.replace(/\\/g, '/');
      const preview = isPreviewBundleFile(candidate);
      if (!preview && documentCount >= limit) continue;
      for (const base of bases) {
        let resolved: string;
        try { resolved = path.resolve(base, candidate); } catch { continue; }
        const norm = normalize(resolved);
        if (norm === folderNorm || !norm.startsWith(`${folderNorm}/`)) continue;
        if (seen.has(norm)) break;
        let isFile = false;
        try { isFile = fs.statSync(resolved).isFile(); } catch { isFile = false; }
        if (!isFile) continue;
        seen.add(norm);
        out.push(norm);
        if (!preview) documentCount += 1;
        break;
      }
    }
    return out;
  }

  // 텍스트 fallback — Grep `content`/`count` 모드 또는 legacy `content: string` 응답.
  const text = extractToolText(toolResponse);
  if (!text) return [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^Found \d+ (files?|matches?)$/i.test(line)) continue;
    if (/^No files found$/i.test(line)) continue;
    // content(`path:line:text`) / count(`path:count`) 모드 → 선두 path 토큰만
    let candidate = line;
    const contentM = line.match(/^(.+?):\d+:/);
    const countM = line.match(/^(.+?):\d+$/);
    if (contentM) candidate = contentM[1]!;
    else if (countM) candidate = countM[1]!;
    candidate = candidate.trim().replace(/\\/g, '/');
    if (!candidate) continue;
    const preview = isPreviewBundleFile(candidate);
    if (!preview && documentCount >= limit) continue;
    // 두 base 로 해석 → folderAbs 하위 + 실존 파일인 첫 결과 채택
    for (const base of bases) {
      let resolved: string;
      try {
        resolved = path.resolve(base, candidate);
      } catch {
        continue;
      }
      const norm = normalize(resolved);
      if (norm === folderNorm || !norm.startsWith(`${folderNorm}/`)) continue;
      if (seen.has(norm)) break;
      let isFile = false;
      try {
        isFile = fs.statSync(resolved).isFile();
      } catch {
        isFile = false;
      }
      if (!isFile) continue;
      seen.add(norm);
      out.push(norm);
      if (!preview) documentCount += 1;
      break;
    }
  }
  return out;
}

/** §2.1 #3 — Bash 로 읽은 경로에 붙일 도구 이름. `READ_TOOLS` 에 속해야 엣지가 읽기 방향으로 선다. */
export const BASH_READ_TOOL_NAME = 'Read';

/** §2.1 #3 쓰기 축 — Bash 로 고친 경로에 붙일 도구 이름. `READ_TOOLS` **밖**이라 엣지가 쓰기 방향으로 선다. */
export const BASH_WRITE_TOOL_NAME = 'Write';

/** §5.1 #1-1 (E) — 폴더를 준 셸 검색(`grep -r`·`rg`·`Select-String`)에 붙일 도구 이름. Grep 도구와 같은 길(읽기 방향 · 폴더 읽기). */
export const BASH_SEARCH_TOOL_NAME = 'Grep';

/** §5.25 (O) — 세션이 대화에 내건 파일에 붙일 도구 이름. 셸 읽기와 같이 읽기 방향이다. */
export const PRESENTED_TOOL_NAME = 'Read';

/** §5.25 (O) — 내건 파일의 주인. 훅 라우트는 본문을, 스트림 경로는 세션·sub 만 넘긴다. */
export type PresentedFileOwner = Pick<HookEventPayload, 'session_id'>
  & Partial<Pick<HookEventPayload, 'cwd' | '_vibisualSubAgentId' | '_vibisualOwnerTermId'>>;

/**
 * 외부 노드 키의 표식 — `<wtPrefix>__ext__<절대경로>`. 키 조립·해체가 한 자리에서 나오게 한다. 값은 shared 가 정본이다 —
 * §5.1 #2-1 (D) 같은 종류 묶음(`planKindBundles`)이 이 키와 화면의 경로를 같은 자로 잰다.
 */
export const EXT_KEY_MARK = EXTERNAL_NODE_KEY_MARK;

/** §5.23 — 도메인 버블에 붙일 도구 이름. `READ_TOOLS` 에 속해야 엣지가 읽기 방향(도메인 → 에이전트)으로 선다. */
export const WEB_READ_TOOL_NAME = 'Read';

/** 접합(junction) 외부 폴더에 찍힐 도구 이름 — 에이전트가 직접 만진 자리가 아니다. */
export const EXTERNAL_JUNCTION_TOOL = 'Folder';

/**
 * §2.1 (D) — 알려진 자리 사전의 바깥 사실(홈·임시·플랫폼). shared 순수 모듈엔 인자로 넘긴다(함수 안에서 플랫폼을 읽으면 그 분기는 검증되지 않는다).
 * 프로세스 수명 동안 불변이라 한 번만 읽는다(rebuild 는 훅 경로다).
 */
export const EXTERNAL_PLACE_CTX = {
  home: os.homedir().replace(/\\/g, '/'),
  temp: os.tmpdir().replace(/\\/g, '/'),
  platform: HOST_PLATFORM,
} as const;

/**
 * §5.1 #1-1 (A) — 셸 도구는 `Bash`·`PowerShell` 둘(shared `SHELL_TOOL_NAMES` 와 같은 목록). Windows 는 PowerShell 이 주 셸이라(공식 문서)
 * 빠지면 그 명령의 이력·버블·서버 감지·보험 사본이 다 사라진다. 새 버블 종류 없이 같은 `bash` 위성(숨김)·이력에 남는다.
 */
export const SPECIAL_TOOL_TYPES: Record<string, BubbleType> = {
  Bash: 'bash',
  PowerShell: 'bash',
};
