/** 컨텍스트 보험 — 압축 감시 · 세션 장부 · 교대 · 되찾기(§5.26). */
import type { AuditBoundaryConfig } from './types.js';
import { type PlatformName } from './pathCase.js';

// ─── 컨텍스트 보험 (§5.26) ───
// 보존 축은 위쪽 보존 정책(§3.2.3)의 `RetentionSettings` 기본값이다. 여기는 조절하지 않는 판정·형식 상수.

/** 저장고 폴더 이름 — `<projectPath>/.vibisual/insurance/`. */
export const INSURANCE_DIR = 'insurance';

/** 내용 주소 지정 blob 이 사는 하위 폴더. */
export const INSURANCE_BLOBS_DIR = 'blobs';

/** 트랜스크립트 미러가 사는 하위 폴더. */
export const INSURANCE_TRANSCRIPTS_DIR = 'transcripts';

/**
 * 트랜스크립트가 **갈아치워졌는지** 판정하려고 해시하는 앞부분 바이트 수.
 * 크기·mtime 만으로는 "같은 경로에 다른 세션 파일이 앉은 경우"를 가리지 못한다.
 */
export const INSURANCE_HEAD_HASH_BYTES = 64 * 1024;

/** 마커에 담는 마지막 assistant 텍스트 꼬리 길이 — 원장이 두 번째 트랜스크립트가 되지 않게. */
export const INSURANCE_TAIL_MAX_CHARS = 400;

/** `workingSet` 의 배열 축 하나가 담는 최대 항목 수(파일·작업·단계·팀원 공통). */
export const INSURANCE_WORKING_SET_MAX = 40;

/**
 * §5.26 (C) — 사본을 뜨는 파일 크기 상한. 넘으면 `skipped: 'too-large'` 로 **남긴다**.
 * 조용히 건너뛰면 화면은 되돌릴 수 있다고 말하는데 실제로는 없다.
 */
export const INSURANCE_PREIMAGE_MAX_BYTES = 2 * 1024 * 1024;

/** §5.26 (D) — 압축 증거(`compact_boundary`·`PostCompact`)는 있고 요약만 못 읽을 때 미루는 시간(요약은 곧 온다). 증거가 없을 때는 `INSURANCE_COMPACT_VERDICT_MS`. */
export const INSURANCE_COMPACT_TIMEOUT_MS = 3 * 60 * 1000;

/**
 * §5.26 (D) — 증거가 없을 때 교착으로 적기까지의 시간. 줄이지 마라 — 2026-09-23 실측: 3분이면 실패 10건 중 7건이 오탐(요약 +2·+9·+28분 도착).
 * 진짜 막힌 세션은 그대로라 늦게 알려도 된다.
 */
export const INSURANCE_COMPACT_VERDICT_MS = 30 * 60 * 1000;

/** §5.26 (D) — 한 스윕의 요약 찾기 총 바이트 상한(§3.2.4 G축) — 마커별 상한만이면 마커 수만큼 곱해진다. 예산이 떨어진 마커는 다음 스윕이 이어 읽는다. */
export const INSURANCE_SCAN_BUDGET_BYTES = 4 * 1024 * 1024;

/** §5.26 (D) — 요약 구간을 읽을 때 한 번에 훑는 최대 바이트(§3.2.4 G축 — 읽기 피크 상한). */
export const INSURANCE_SUMMARY_SCAN_MAX_BYTES = 512 * 1024;
/** §7.23 — 세션 제목용 JSONL 앞 읽기 상한. 서브에이전트 프롬프트는 카드 규약 때문에 7KB 를 넘기 일쑤라(실측) `Task:` 줄까지 들게 32KB. */
export const INSURANCE_TITLE_SCAN_MAX_BYTES = 32 * 1024;

/**
 * §5.26 (F) — 넘었는데 압축이 안 오면 `overdue`. ⚠ 분모는 모델 창이 아니라 CLI 가 접는 창(`cliAutoCompactWindow`)이다((F)(a)) — 모델 창으로 재면 1M 모델이 400K 에서 안 접혀도 모른다.
 * `stalled` 분모는 창이 맞다(CLI 는 창에 닿을 때 멈춘다).
 */
export const INSURANCE_OVERDUE_RATIO = 0.95;

/**
 * §5.26 (F)(b) — `/compact` 뒤 `PreCompact` 대기. 넘으면 `rejected` — CLI 는 거절도 `is_error: false` 라(실측 2.1.263) 시간 초과가 유일한 증거다.
 * 90초는 앞 턴 뒤 큐 대기를 덮는 폭.
 */
export const INSURANCE_COMPACT_SEND_TIMEOUT_MS = 90 * 1000;

/** §5.26 (F) — 이 비율을 넘으면 `stalled`(CLI 가 곧 스스로 멈춘다 — #66144 계열). */
export const INSURANCE_STALL_RATIO = 0.99;

/** §5.26 (F) — 마지막 압축 이후 이만큼 지나야 `overdue` 를 띄운다(막 지난 압축을 고장으로 읽지 않게). */
export const INSURANCE_OVERDUE_MS = 3 * 60 * 1000;

/**
 * §5.26 (F) — 마지막 압축 이후 트랜스크립트가 이만큼 자랐어야 "아직 일하는 중"으로 본다.
 * 이 조건이 없으면 **멈춰 서서 꽉 찬 채로 놀고 있는 세션**까지 경고가 뜬다.
 */
export const INSURANCE_OVERDUE_GROWTH_BYTES = 32 * 1024;

/** §5.26 (E) — 복원 브리핑 블록 길이 상한. 넘치면 최근 것부터 남기고 접는다. */
export const INSURANCE_BRIEF_MAX_CHARS = 1200;

/** §5.26 (G) `fresh` 부활 브리핑 상한 — 빈 문맥의 첫 턴이라 (E) 보다 넉넉하다(작업셋 전량). 넘치면 목록 줄을 뒤에서부터 덜고 기록 위치는 남긴다. */
export const INSURANCE_FRESH_BRIEF_MAX_CHARS = 4000;

/** §5.26 (G) — 이 크기를 넘는 트랜스크립트는 `--resume` 이 깨진다는 보고가 있다(#30302). */
export const INSURANCE_RESUME_RISK_BYTES = 8 * 1024 * 1024;

/**
 * §5.26 (G) — 부활 후 첫 턴 입력이 죽기 전 컨텍스트의 이 비율 미만이면 **문맥이 안 실린 것**으로 본다(#43696).
 * `--resume` 은 성공한 얼굴로 빈 문맥을 주므로 성공/실패 코드로는 가릴 수 없다.
 */
export const INSURANCE_RESUME_SHORTFALL_RATIO = 0.3;

/** §5.26 — 전선에 싣는 마커 줄 수(§9). 전량은 체크포인트와 `GET /api/insurance` 에. */
export const INSURANCE_SNAPSHOT_MARKERS = 30;

/** §5.26 — 전선에 싣는 파일 사본 줄 수(§9). */
export const INSURANCE_SNAPSHOT_PREIMAGES = 60;

/** §5.26 (I) — 보험 팝업이 한 번에 그리는 줄 수(더 보기로 늘린다). */
export const INSURANCE_LIST_PAGE_SIZE = 40;

// ─── §5.26 (K) 세션 장부 · (P) 세션 교대 · (L) 되찾기 ───

/** (K-c) 장부 연산 로그 폴더 — `<save>/insurance/ledger/<lineageId>.jsonl`. */
export const SESSION_LEDGER_DIR = 'ledger';

/** (K-d) 계보당 지시 줄 상한 — 넘친 것은 `retired.directives` 로 수만 남는다. */
export const SESSION_LEDGER_DIRECTIVES_MAX = 400;

/** (K-d) 계보당 결정+금지 줄 상한. */
export const SESSION_LEDGER_DECISIONS_MAX = 120;

/** (K-d) 줄 하나의 글자 상한 — 넘으면 앞부분과 `truncated`. */
export const SESSION_LEDGER_ENTRY_MAX_CHARS = 8000;

/** (K-a) ⓑ 에이전트가 신고하는 결정·금지 한 줄의 글자 상한. */
export const SESSION_LEDGER_DECISION_MAX_CHARS = 400;

/** (K-d) 프로젝트당 계보 수 — 오래 안 움직인 것부터(살아 있는·닫아 둔 탭의 계보는 밀지 않는다). */
export const SESSION_LEDGERS_MAX_PER_PROJECT = 100;

/** (K-e) 재주입 장부 조각 상한(글자). */
export const SESSION_LEDGER_BRIEF_MAX_CHARS = 3000;

/** (K-e) 재주입 블록 안 줄 하나의 상한 — 넘으면 자르고 "원문: 되찾기". */
export const SESSION_LEDGER_BRIEF_ITEM_MAX_CHARS = 300;

/** (K-c) 접은 장부 캐시의 바이트 예산(§3.2.4 F축). */
export const SESSION_LEDGER_CACHE_BYTE_BUDGET = 8 * 1024 * 1024;

/** (K-c) 방송 스냅샷에 싣는 장부 색인 수(최근 움직인 것부터). 전량은 체크포인트·REST. */
export const INSURANCE_SNAPSHOT_LEDGERS = 30;

/** (P) 교대 임계 기본값(MB, 대화록 크기). `--resume` 위험선(`INSURANCE_RESUME_RISK_BYTES`)과 같은 8MB. */
export const SESSION_ROLLOVER_DEFAULT_MB = 8;
export const SESSION_ROLLOVER_MIN_MB = 2;
export const SESSION_ROLLOVER_MAX_MB = 1024;

/** (P) ② 교대 블록에 싣는 압축 요약 원문 상한 — 넘치면 가운데를 접는다. */
export const SESSION_ROLLOVER_SUMMARY_MAX_CHARS = 60_000;

/** (P) ② 교대 블록 전체 상한. */
export const SESSION_ROLLOVER_BRIEF_MAX_CHARS = 72_000;
/**
 * (P) 조건 4-c 요약 뒤 꼬리를 읽는 상한. 명령 사이 압축의 꼬리는 경계·요약 뒤 첨부 몇 줄이라 이보다 훨씬 작다 —
 * 넘으면 읽지 않고 "요약에 없는 대화가 있다"로 본다(턴 도중 압축 뒤 작업이 쌓인 꼬리다).
 */
export const SESSION_ROLLOVER_TAIL_SCAN_MAX_BYTES = 4 * 1024 * 1024;

/** (P) ③ 탭 계보 칸 상한 — 넘치면 오래된 칸을 `sessionLineageRetired` 로 접는다. */
export const SESSION_LINEAGE_MAX_HOPS = 64;

/** (L) 되찾기 질의 낱말 수 상한. */
export const SESSION_RECALL_TERMS_MAX = 6;
/** (L) 되찾기 질의 글자 상한. */
export const SESSION_RECALL_QUERY_MAX_CHARS = 200;
/** (L) 한 답의 최대 건수(최신부터). */
export const SESSION_RECALL_MAX_HITS = 8;
/** (L) 건당 발췌 글자. */
export const SESSION_RECALL_EXCERPT_CHARS = 1200;
/** (L) 발췌 안 도구 결과 본문을 접는 글자. */
export const SESSION_RECALL_TOOL_RESULT_CHARS = 300;
/** (L) 답 전체 글자 상한. */
export const SESSION_RECALL_REPLY_MAX_CHARS = 12_000;
/** (L) 한 번 부를 때 훑는 총 바이트 — 넘으면 그 자리 커서를 돌려준다. */
export const SESSION_RECALL_SCAN_BUDGET_BYTES = 64 * 1024 * 1024;
/** (L) 한 번 부를 때의 시한. */
export const SESSION_RECALL_TIMEOUT_MS = 20_000;

/** 파일 경로를 입력으로 받는 쓰기 도구 — 이 도구가 설정 파일을 향하면 `config` 위험. */
export const AUDIT_WRITE_TOOLS: ReadonlySet<string> = new Set([
  'Write', 'Edit', 'MultiEdit', 'NotebookEdit',
]);

/** 이름만으로 바깥과 말한다고 볼 수 있는 도구. */
export const AUDIT_NETWORK_TOOLS: ReadonlySet<string> = new Set([
  'WebFetch', 'WebSearch',
]);

/** 지우는 명령(셸 명령 문자열 대상). */
export const AUDIT_DELETE_PATTERNS: readonly RegExp[] = [
  /\brm\s+-\w*[rf]/i,
  /\brm\s+["'./~$\\]/i,
  /\brmdir\b/i,
  /\bunlink\s+\S/i,
  /\bshred\b/i,
  /\btruncate\s+-s\s*0/i,
  /\bRemove-Item\b/i,
  /\bdel\s+\/[a-z]/i,
  /\bgit\s+clean\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+checkout\s+--\s/i,
  /\bgit\s+branch\s+-D\b/i,
  /\bgit\s+push\s+.*--force\b/i,
  /\bdd\s+if=/i,
  /\bmkfs\b/i,
  /\bdrop\s+(table|database)\b/i,
];

/** 바깥과 말하는 명령(셸 명령 문자열 대상). 루프백만 가리키면 아래 예외가 걷어낸다. */
export const AUDIT_NETWORK_PATTERNS: readonly RegExp[] = [
  /\bcurl\b/i,
  /\bwget\b/i,
  /\bInvoke-WebRequest\b/i,
  /\bInvoke-RestMethod\b/i,
  /\bssh\b\s+\S/i,
  /\bscp\b\s+\S/i,
  /\brsync\b\s+\S/i,
  /\bnc\s+-\w*\s*\S/i,
  /\btelnet\b/i,
  /\bftp\b/i,
  /\bgit\s+(push|clone|fetch|pull|remote\s+add)\b/i,
  /\bnpm\s+publish\b/i,
  /\bpnpm\s+publish\b/i,
  /\bgh\s+(pr|release|repo|api|issue)\b/i,
  /\bdocker\s+push\b/i,
];

/** 명령·URL 에서 http(s) 주소를 뽑는 패턴(루프백 예외 판정용). */
export const AUDIT_URL_PATTERN = /https?:\/\/[^\s'"`)\\]+/gi;

/** 우리 자신에게 가는 호출은 "바깥으로 나간 것"이 아니다(작업 신고 카드 curl 이 매번 걸리는 것을 막는다). */
export const AUDIT_LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  'localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]',
]);

/** 설정 파일 경로(파일 경로 또는 명령 문자열 대상). */
export const AUDIT_CONFIG_PATH_PATTERNS: readonly RegExp[] = [
  /(^|[\\/])\.claude[\\/]/i,
  /(^|[\\/])settings(\.local)?\.json$/i,
  /(^|[\\/])settings(\.local)?\.json\b/i,
  /(^|[\\/])\.env(\.[\w-]+)?$/i,
  /(^|[\\/])\.env(\.[\w-]+)?\b/i,
  /(^|[\\/])\.mcp\.json\b/i,
  /(^|[\\/])CLAUDE\.md\b/i,
  /(^|[\\/])package\.json\b/i,
  /(^|[\\/])tsconfig([\w.-]+)?\.json\b/i,
  /(^|[\\/])pnpm-workspace\.yaml\b/i,
  /(^|[\\/])\.npmrc\b/i,
  /(^|[\\/])\.gitignore\b/i,
  /(^|[\\/])\.git[\\/]config\b/i,
  /(^|[\\/])\.vscode[\\/]/i,
  /(^|[\\/])hosts$/i,
];

/** 설정을 바꾸는 손짓 — 명령이 설정 경로를 **건드릴 때만** `config` 로 본다(읽기만 하는 grep 은 제외). */
export const AUDIT_CONFIG_MUTATION_PATTERNS: readonly RegExp[] = [
  />>?\s*\S/,
  /\bsed\s+-i\b/i,
  /\b(cp|mv|copy|move)\b/i,
  /\btee\b/i,
  /\bSet-Content\b/i,
  /\bAdd-Content\b/i,
  /\bOut-File\b/i,
  /\b(npm|pnpm|yarn|git)\s+config\s+set\b/i,
  /\bclaude\s+config\b/i,
  /\bsetx?\b\s+\w+=/i,
];

/** 경로 입력 도구 — `outside` 는 읽기도 본다(§5.22 — `AUDIT_WRITE_TOOLS` 와 일부러 따로). 이름 아는 도구로 한정한다(MCP 의 `path` 는 파일 경로가 아닐 수 있다). */
export const AUDIT_PATH_INPUT_TOOLS: ReadonlySet<string> = new Set([
  'Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'NotebookRead', 'Glob', 'Grep', 'LS',
]);

/** 경로가 담겨 오는 입력 칸(도구마다 이름이 다르다). 요약·판정이 같은 목록을 본다. */
export const AUDIT_PATH_INPUT_KEYS: readonly string[] = [
  'file_path', 'notebook_path', 'path', 'target_file',
];

/** §5.22 · §5.25 (H) — 입력이 패치 본문인 도구(코덱스 `apply_patch` — 훅은 `command` 칸에 싣는다). 명령으로 읽으면 본문의 `rm -rf` 가 위험으로 찍힌다. */
export const AUDIT_PATCH_TOOLS: ReadonlySet<string> = new Set(['apply_patch']);

/** 패치 본문이 담겨 오는 입력 칸. */
export const AUDIT_PATCH_INPUT_KEYS: readonly string[] = ['command', 'input', 'patch'];

/** 패치 머리줄 — `*** Add File: <path>` · `*** Update File: <path>` · `*** Delete File: <path>`. */
export const AUDIT_PATCH_FILE_HEADER_PATTERN = /^\*\*\* (Add|Update|Delete) File: (.+)$/;

/** 패치의 이름 바꾸기 머리줄 — `*** Move to: <path>`. */
export const AUDIT_PATCH_MOVE_HEADER_PATTERN = /^\*\*\* Move to: (.+)$/;

/** 절대경로처럼 생긴 낱말(명령에서 뽑은 토큰 하나를 검사한다). */
export const AUDIT_ABSOLUTE_PATH_PATTERNS: readonly RegExp[] = [
  /^[A-Za-z]:[\\/]/,   // C:\… · C:/…
  /^[\\/]{2}[^\\/]/,   // \\server\share (UNC)
  /^[\\/][^\\/]/,      // /etc/hosts
  /^~[\\/]/,           // ~/.claude/… (홈을 모르면 밖으로 본다)
];

/** `~` 앞머리 — 홈으로 편다(`homeDir` 를 받았을 때만). */
export const AUDIT_HOME_PREFIX_PATTERN = /^~[\\/]/;

/**
 * win32 의 msys 경로(`/c/Users/…`)를 드라이브 경로로 되돌린다.
 * Git Bash 로 도는 Bash 도구가 이 모양을 쓰므로, 안 되돌리면 프로젝트 안 경로가 전부 밖으로 찍힌다.
 */
export const AUDIT_MSYS_PATH_PATTERN = /^\/([A-Za-z])(\/|$)/;

/** `..` 로 위를 향하는 상대경로(`cd ..` · `../../other/x`). 절대경로가 아니어도 밖일 수 있다. */
export const AUDIT_RELATIVE_ESCAPE_PATTERN = /(^|[\\/])\.\.([\\/]|$)/;

/** 장치·의사 경로 — 밖으로 세지 않는다(`> /dev/null` 마다 배지가 서면 뜻을 잃는다). */
export const AUDIT_OUTSIDE_IGNORE_PATTERNS: readonly RegExp[] = [
  /^\/dev\//i,
  /^\/proc\//i,
  /^\/sys\//i,
];

/** 명령 낱말에서 경로만 남기려고 걷어내는 껍데기(리다이렉션 앞머리·따옴표·꼬리 문장부호). */
export const AUDIT_TOKEN_WRAPPER_PATTERNS: readonly RegExp[] = [
  /^[0-9]*[<>|&;(]+/,
  /^["'`]+/,
  /["'`,;)]+$/,
];

/** `--out=/tmp/x` 처럼 플래그 값으로 붙어 온 경로. */
export const AUDIT_TOKEN_FLAG_VALUE_PATTERN = /^-[^\s=]*=(.+)$/;

/** 플랫폼을 모를 때 경로 비교에 쓰는 값 — **접는 쪽**이다(`pathCase.ts` 규약: 모르면 안전하게 접는다). */
export const AUDIT_FALLBACK_PATH_PLATFORM: PlatformName = 'win32';

/**
 * 기본은 꺼짐(§5.22) — 이 경계는 사용자가 고른 권한 모드를 되무르므로 기본으로 켜면 `bypassPermissions` 가 설명 없이 무효가 된다. 꺼져도 기록은 계속된다.
 * `kinds` 는 켬 그대로. 기본값은 이 상수에서만 읽는다(서버·체크포인트·클라가 각자 들면 화면마다 달라진다).
 */
export const DEFAULT_AUDIT_BOUNDARY: AuditBoundaryConfig = {
  escalateRisky: false,
  kinds: { delete: true, network: true, config: true, outside: true },
};

export function auditClip(value: string, max: number): string {
  const s = value.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export function auditFirstString(input: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const k of keys) {
    const v = input[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return undefined;
}

export function auditMatches(value: string, patterns: readonly RegExp[]): boolean {
  // 전역 플래그가 없는 패턴만 담으므로 lastIndex 오염 없음.
  return patterns.some((re) => re.test(value));
}

/** URL·호스트 문자열이 우리 자신(루프백)을 가리키는가. */
export function isAuditLoopbackTarget(value: string): boolean {
  const m = value.match(/^(?:[a-z][\w+.-]*:\/\/)?(?:[^@\s/]*@)?([^\s/:?#]+)/i);
  const host = (m?.[1] ?? value).toLowerCase();
  if (AUDIT_LOOPBACK_HOSTS.has(host)) return true;
  return host.endsWith('.localhost');
}

/** 명령 안의 http(s) 주소가 **하나 이상 있고 전부** 루프백인가. */
export function auditLoopbackOnly(command: string): boolean {
  const urls = command.match(AUDIT_URL_PATTERN);
  if (!urls || urls.length === 0) return false;
  return urls.every((u) => isAuditLoopbackTarget(u));
}
