/** 디버그·실행 런처 — 런타임별 붙는 법과 출력에서 문제 줄 뽑기(§5.5 #17-20). */
import type { RunRuntime, RunConfig, McpServerPreset, DebugAdapterSpec, ProblemMatch, ProblemSeverity } from './types.js';

// §5.5 #17-20 디버그·실행 런처

/** 한 프로젝트에서 목록에 올릴 실행 구성 상한(스캔 폭주 가드). */
export const RUN_CONFIG_MAX = 60;

/** 실패한 실행을 에이전트에게 넘길 때 함께 보낼 스크롤백 꼬리 줄 수. */
export const RUN_FAILURE_TAIL_LINES = 80;

/** 출력 패널이 보여 줄 수 있는 최대 줄 수(이보다 오래된 줄은 앞에서 버린다). */
export const RUN_OUTPUT_BUFFER_LINES = 2000;

/** 출력이 쏟아질 때 화면 갱신 간격(ms) — 바이트마다 리렌더하지 않기 위한 목. */
export const RUN_OUTPUT_FLUSH_MS = 150;

/** 디버거가 붙을 포트를 고르기 시작하는 자리. 쓰는 중이면 하나씩 올린다. */
export const DEBUG_PORT_BASE = 9229;

/** `DEBUG_PORT_BASE` 부터 이 개수까지만 훑는다(무한 탐색 방지). */
export const DEBUG_PORT_SCAN_MAX = 40;

/** §5.5 #17-20 ③ — 런타임별 디버그 실행 변환 규칙(`match` 로 알아보고 `apply` 가 인자를 얹는다). 런타임 추가는 한 줄(§3.3). */
export interface DebugLaunchRecipe {
  runtime: RunRuntime;
  /** 명령 문자열을 보고 이 런타임인지 판정. */
  match: (command: string) => boolean;
  /**
   * 디버그로 켜는 방법. 얹을 수 없으면 null(그대로 실행하고 화면에 그 사실을 적는다).
   * 환경변수는 셸 문법 대신 `env` 로 돌려준다(PTY spawn env 라 Windows·POSIX 공통). shared 라 `process.platform` 을 읽지 않는다.
   */
  apply: (command: string, port: number) => { command?: string; env?: Record<string, string> } | null;
  /** 화면에 뜨는 설명 i18n 키. */
  noteKey: string;
}

/** 첫 토큰(실행 파일) 바로 뒤에 인자를 끼워 넣는다 — `node app.js` → `node --inspect app.js`. */
function insertAfterFirstToken(command: string, injected: string): string {
  const trimmed = command.trimStart();
  const lead = command.slice(0, command.length - trimmed.length);
  const spaceAt = trimmed.search(/\s/);
  if (spaceAt < 0) return `${lead}${trimmed} ${injected}`;
  return `${lead}${trimmed.slice(0, spaceAt)} ${injected}${trimmed.slice(spaceAt)}`;
}

export const DEBUG_LAUNCH_RECIPES: readonly DebugLaunchRecipe[] = [
  {
    runtime: 'node',
    // `node x.js` 는 물론 npm/pnpm/yarn 스크립트도 포함 — 후자는 NODE_OPTIONS 로 자식까지 닿는다.
    match: (c) => /\b(node|npm|pnpm|yarn|bun|npx|tsx|vite|next|nest)\b/i.test(c),
    apply: (c, port) => {
      if (/^\s*node\b/i.test(c)) return { command: insertAfterFirstToken(c, `--inspect-brk=${port}`) };
      // 패키지 매니저 경유는 실행 파일이 우리 손에 없으므로 환경변수로 자식 node 에 건다.
      return { env: { NODE_OPTIONS: `--inspect-brk=${port}` } };
    },
    noteKey: 'ide.debug.note.node',
  },
  {
    runtime: 'python',
    match: (c) => /\b(python|python3|py|uvicorn|flask|manage\.py)\b/i.test(c),
    apply: (c, port) => {
      if (!/^\s*(python3?|py)\b/i.test(c)) return null;
      return { command: insertAfterFirstToken(c, `-m debugpy --listen ${port} --wait-for-client`) };
    },
    noteKey: 'ide.debug.note.python',
  },
  {
    runtime: 'go',
    match: (c) => /\bgo\s+(run|test|build)\b/i.test(c),
    apply: (c, port) => {
      const target = c.replace(/^\s*go\s+(run|test|build)\s*/i, '').trim();
      return { command: `dlv debug --headless --listen=:${port} --api-version=2 ${target}`.trim() };
    },
    noteKey: 'ide.debug.note.go',
  },
  {
    runtime: 'rust',
    match: (c) => /\bcargo\s+(run|test)\b/i.test(c),
    // rust 는 실행 파일을 먼저 만들어야 디버거가 붙는다 — 명령 변환으로는 못 하므로 위임한다.
    apply: () => null,
    noteKey: 'ide.debug.note.rust',
  },
  {
    runtime: 'dotnet',
    match: (c) => /\bdotnet\b/i.test(c),
    apply: () => null,
    noteKey: 'ide.debug.note.dotnet',
  },
  {
    runtime: 'java',
    match: (c) => /\b(java|gradlew?|mvn)\b/i.test(c),
    apply: (c, port) => {
      if (!/^\s*java\b/i.test(c)) return null;
      return { command: insertAfterFirstToken(c, `-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=${port}`) };
    },
    noteKey: 'ide.debug.note.java',
  },
  {
    runtime: 'unreal',
    match: (c) => /(UnrealEditor|UE4Editor|\.uproject|UnrealBuildTool|Build\.bat|RunUAT)/i.test(c),
    /**
     * `cppvsdbg` 는 재배포 불가(⑦) — 붙을 수 있게 띄우기까지만 하고, 붙이기는 서버가 에디터 pid 를 JIT 디버거에 넘긴다(`port` 없음).
     * `-WaitForDebugger` = 붙을 때까지 초기화 직전 대기(시작 코드 중단점용) · `-stdout -FullStdOutLogOutput` = 로그를 우리 출력 패널로.
     */
    apply: (c) => {
      const flags = ['-WaitForDebugger', '-stdout', '-FullStdOutLogOutput', '-log'];
      const missing = flags.filter((f) => !new RegExp(`\\s${f}\\b`, 'i').test(c));
      return { command: missing.length > 0 ? `${c} ${missing.join(' ')}` : c };
    },
    noteKey: 'ide.debug.note.unreal',
  },
];

/** 명령을 보고 런타임을 고른다. 표에 없으면 'other'. */
export function detectRunRuntime(command: string): RunRuntime {
  for (const recipe of DEBUG_LAUNCH_RECIPES) {
    if (recipe.match(command)) return recipe.runtime;
  }
  return 'other';
}

/** §5.5 #17-20 ③ — `config.debugCommand`(사용자·launch.json)가 최우선. 변환 못 하면 `note: 'unsupported'` 로 원본을 돌려주고 화면이 그렇게 적는다(디버그인 척하지 않는다). */
export function buildDebugCommand(
  config: Pick<RunConfig, 'command' | 'debugCommand' | 'runtime'>,
  port: number,
): { command: string; env?: Record<string, string>; noteKey: string | null; applied: boolean } {
  const explicit = config.debugCommand?.trim();
  if (explicit) return { command: explicit, noteKey: null, applied: true };
  const recipe = DEBUG_LAUNCH_RECIPES.find((r) => r.runtime === config.runtime);
  if (!recipe) return { command: config.command, noteKey: 'ide.debug.note.unsupported', applied: false };
  const applied = recipe.apply(config.command, port);
  if (!applied) return { command: config.command, noteKey: recipe.noteKey, applied: false };
  return {
    command: applied.command ?? config.command,
    ...(applied.env ? { env: applied.env } : {}),
    noteKey: recipe.noteKey,
    applied: true,
  };
}

// ─── §5.5 #17-20 ⑩ — 공통 디버그 층: 런타임 → 붙는 법 ───
// 띄우는 표(`DEBUG_LAUNCH_RECIPES`, 셸 명령)와 축이 달라(프로토콜) 갈라 둔다. 한 줄 더하면 그 런타임이 같은 디버그 화면을 얻는다.

/** DAP 어댑터 인자의 자리 표시자 — 매니저가 실제로 고른 포트로 바꿔 넣는다. */
export const DEBUG_ADAPTER_PORT_TOKEN = '{{adapterPort}}';

/** TCP 어댑터를 띄울 때 포트를 고르기 시작하는 자리(디버기 포트대와 겹치지 않게 위쪽). */
export const DEBUG_ADAPTER_PORT_BASE = 9430;

/** 어댑터가 응답할 때까지 기다리는 한계(ms). 넘으면 "어댑터가 뜨지 않았다"고 그대로 적는다. */
export const DEBUG_ADAPTER_READY_TIMEOUT_MS = 8_000;

/** 요청 한 건(DAP/CDP 공통)의 응답 대기 한계(ms). */
export const DEBUG_REQUEST_TIMEOUT_MS = 10_000;

/** §5.5 #17-20 ⑩ — 런타임별 연결법. 상업적 사용이 가능한 어댑터만 올린다(`vsdbg`·`cppvsdbg` 는 MS IDE 전용 → `delegated`, ⑦). */
export const DEBUG_ADAPTERS: readonly DebugAdapterSpec[] = [
  {
    // Node 는 런타임 자체가 인스펙터를 갖고 있다 — 설치할 것이 없고 라이선스 위험이 0.
    runtime: 'node',
    backend: 'cdp',
    attach: 'port',
    licence: 'Node.js (MIT)',
    installKey: 'ide.debug.adapter.node',
    docsUrl: 'https://nodejs.org/api/debugger.html',
  },
  {
    runtime: 'python',
    backend: 'dap',
    adapter: { command: 'python', args: ['-m', 'debugpy.adapter'], transport: 'stdio' },
    attach: 'port',
    licence: 'debugpy (MIT)',
    installKey: 'ide.debug.adapter.python',
    docsUrl: 'https://github.com/microsoft/debugpy',
  },
  {
    runtime: 'go',
    backend: 'dap',
    adapter: { command: 'dlv', args: ['dap', `--listen=127.0.0.1:${DEBUG_ADAPTER_PORT_TOKEN}`], transport: 'tcp' },
    attach: 'port',
    licence: 'Delve (MIT)',
    installKey: 'ide.debug.adapter.go',
    docsUrl: 'https://github.com/go-delve/delve',
  },
  {
    // .NET 은 Microsoft `vsdbg` 가 막힌 것이지 .NET 디버깅이 막힌 게 아니다 — netcoredbg 는 MIT.
    runtime: 'dotnet',
    backend: 'dap',
    adapter: { command: 'netcoredbg', args: ['--interpreter=vscode'], transport: 'stdio' },
    attach: 'pid',
    licence: 'netcoredbg (MIT)',
    installKey: 'ide.debug.adapter.dotnet',
    docsUrl: 'https://github.com/Samsung/netcoredbg',
  },
  {
    runtime: 'rust',
    backend: 'dap',
    adapter: { command: 'codelldb', args: ['--port', DEBUG_ADAPTER_PORT_TOKEN], transport: 'tcp' },
    attach: 'pid',
    licence: 'CodeLLDB (MIT)',
    installKey: 'ide.debug.adapter.rust',
    docsUrl: 'https://github.com/vadimcn/codelldb',
  },
  {
    // JDWP 로 멈춰 세우는 것까지는 ③ 이 하고, 그 포트에 붙는 어댑터는 사용자 것을 쓴다.
    runtime: 'java',
    backend: 'dap',
    attach: 'port',
    licence: 'java-debug (EPL-1.0)',
    installKey: 'ide.debug.adapter.java',
    docsUrl: 'https://github.com/microsoft/java-debug',
  },
  {
    // 유일하게 라이선스로 막힌 자리 — 흉내 내지 않고 ⑦ 로 넘긴다.
    runtime: 'unreal',
    backend: 'delegated',
    attach: 'pid',
    licence: 'cppvsdbg (재배포 불가)',
    installKey: 'ide.debug.adapter.unreal',
    docsUrl: 'https://dev.epicgames.com/documentation/en-us/unreal-engine/debugging-unreal-engine',
  },
];

/** 이 런타임을 어떻게 붙이는지. 표에 없으면 null(화면이 "붙는 법을 모른다"고 적는다). */
export function findDebugAdapter(runtime: RunRuntime): DebugAdapterSpec | null {
  return DEBUG_ADAPTERS.find((a) => a.runtime === runtime) ?? null;
}

// ─── §5.5 #17-20 ⑪ — 출력 한 줄에서 문제를 뽑는 공통 매처(런타임마다 한 줄) ───
// 안 걸리면 `null` — 평문으로 둔다(모르는 것을 칠하지 않는다).

/** 매처 한 개. 캡처 그룹 번호로 무엇을 뽑을지 지정한다(정규식마다 그룹 순서가 다르므로). */
export interface ProblemMatcher {
  id: string;
  pattern: RegExp;
  /** 고정 심각도. `null` 이면 `groups.severity` 가 가리키는 캡처에서 읽는다. */
  severity: ProblemSeverity | null;
  groups: {
    file?: number;
    line?: number;
    column?: number;
    message?: number;
    severity?: number;
  };
}

/** 캡처한 단어 → 심각도. 모르는 말이면 error 로 올리지 않고 info 로 둔다. */
function toSeverity(word: string | undefined): ProblemSeverity {
  const w = (word ?? '').toLowerCase();
  if (w.startsWith('fatal') || w.startsWith('error') || w.startsWith('err')) return 'error';
  if (w.startsWith('warn')) return 'warning';
  return 'info';
}

/**
 * 위에서부터 첫 일치가 이긴다 — **구체적인 것을 먼저** 둔다.
 * (예: `a.ts(3,5): error TS2304:` 는 tsc 와 MSVC 모양이 같으므로 tsc 가 위에 있어야 한다.)
 */
export const PROBLEM_MATCHERS: readonly ProblemMatcher[] = [
  {
    // TypeScript — `src/a.ts(3,5): error TS2304: Cannot find name 'x'.`
    id: 'tsc',
    pattern: /^\s*(.+?)\((\d+),(\d+)\):\s*(error|warning)\s+TS\d+:\s*(.+)$/,
    severity: null,
    groups: { file: 1, line: 2, column: 3, severity: 4, message: 5 },
  },
  {
    // MSVC(언리얼 C++ 빌드 포함) — `Foo.cpp(12): error C2065: ...`
    id: 'msvc',
    pattern: /^\s*(.+?)\((\d+)(?:,\d+)?\)\s*:\s*(fatal error|error|warning)\s+([A-Z]+\d+\s*:\s*.+)$/,
    severity: null,
    groups: { file: 1, line: 2, severity: 3, message: 4 },
  },
  {
    // gcc/clang — `src/a.c:12:5: error: expected ';'`
    id: 'gcc-clang',
    pattern: /^\s*(.+?):(\d+):(\d+):\s*(fatal error|error|warning|note):\s*(.+)$/,
    severity: null,
    groups: { file: 1, line: 2, column: 3, severity: 4, message: 5 },
  },
  {
    // Go — `./main.go:10:2: undefined: foo` (심각도 단어가 없다)
    id: 'go',
    pattern: /^\s*(\S+\.go):(\d+):(\d+):\s*(.+)$/,
    severity: 'error',
    groups: { file: 1, line: 2, column: 3, message: 4 },
  },
  {
    // Rust 진단 머리 — `error[E0425]: cannot find value` / `warning: unused variable`
    id: 'rust-head',
    pattern: /^(error|warning)(?:\[[A-Z]\d+\])?:\s*(.+)$/,
    severity: null,
    groups: { severity: 1, message: 2 },
  },
  {
    // Rust 위치 줄 — `  --> src/main.rs:5:9`
    id: 'rust-loc',
    pattern: /^\s*-->\s+(.+?):(\d+):(\d+)\s*$/,
    severity: 'info',
    groups: { file: 1, line: 2, column: 3, message: 1 },
  },
  {
    // ESLint stylish 본문 — `  3:5  error  'x' is not defined  no-undef` (파일은 위 줄에 있다)
    id: 'eslint',
    pattern: /^\s+(\d+):(\d+)\s+(error|warning)\s{2,}(.+?)\s{2,}\S+\s*$/,
    severity: null,
    groups: { line: 1, column: 2, severity: 3, message: 4 },
  },
  {
    // Node 스택 프레임 — `    at foo (C:/p/a.js:12:5)` / `    at C:/p/a.js:12:5`
    id: 'node-stack',
    pattern: /^\s*at\s+(?:.*?\()?(.+?):(\d+):(\d+)\)?\s*$/,
    severity: 'info',
    groups: { file: 1, line: 2, column: 3, message: 1 },
  },
  {
    // Python 트레이스백 프레임 — `  File "app.py", line 12, in <module>`
    id: 'python-frame',
    pattern: /^\s*File\s+"(.+?)",\s*line\s+(\d+)/,
    severity: 'info',
    groups: { file: 1, line: 2, message: 1 },
  },
  {
    // Java 스택 프레임 — `\tat com.foo.Bar.run(Bar.java:42)`
    id: 'java-frame',
    pattern: /^\s*at\s+[\w.$]+\((\w+\.java):(\d+)\)\s*$/,
    severity: 'info',
    groups: { file: 1, line: 2, message: 1 },
  },
  {
    // 언리얼 로그 — `[2026.08.06-12.00.00:000][ 0]LogTemp: Error: 메시지` / `LogTemp: Warning: 메시지`
    id: 'unreal-log',
    pattern: /^(?:\[[^\]]*\])*\s*([A-Za-z]\w*):\s*(Error|Warning|Fatal):\s*(.+)$/,
    severity: null,
    groups: { severity: 2, message: 3 },
  },
  {
    // 예외 이름으로 끝나는 마지막 줄 — `TypeError: x is not a function`
    id: 'exception',
    pattern: /^\s*([A-Z]\w*(?:Error|Exception))(?::\s*(.+))?\s*$/,
    severity: 'error',
    groups: { message: 2 },
  },
  {
    // 마지막 그물 — 어느 형식도 아니지만 심각도 단어가 분명한 줄.
    id: 'bare-severity',
    pattern: /(?:^|[\s[(])(FATAL|ERROR|WARN(?:ING)?)(?:[\s\]):]|$)/,
    severity: null,
    groups: { severity: 1 },
  },
];

/**
 * 출력 한 줄 → 문제 하나(없으면 null). **순수 함수** 라 클라·서버·테스트가 같은 답을 본다.
 * 빈 줄과 아주 긴 줄은 보지 않는다(로그 폭주 시 정규식 비용이 곱해지는 것을 막는다).
 */
export function matchProblemLine(line: string): ProblemMatch | null {
  if (!line || line.length > 2000) return null;
  for (const matcher of PROBLEM_MATCHERS) {
    const m = matcher.pattern.exec(line);
    if (!m) continue;
    const pick = (idx: number | undefined): string | undefined =>
      idx === undefined ? undefined : m[idx];
    const severity = matcher.severity ?? toSeverity(pick(matcher.groups.severity));
    const lineNo = Number(pick(matcher.groups.line));
    const colNo = Number(pick(matcher.groups.column));
    const message = pick(matcher.groups.message)?.trim() ?? line.trim();
    const file = pick(matcher.groups.file)?.trim();
    return {
      severity,
      ...(file ? { file } : {}),
      ...(Number.isFinite(lineNo) && lineNo > 0 ? { line: lineNo } : {}),
      ...(Number.isFinite(colNo) && colNo > 0 ? { column: colNo } : {}),
      message,
      matcher: matcher.id,
    };
  }
  return null;
}

/** §5.5 #17-20 ⑥ — MCP 서버 프리셋(남이 만든 것, 실행법만 안다). 한 줄 더하면 체크박스가 되고, 켜면 `--mcp-config` 로 스폰 세션에 실린다. */
export const MCP_SERVER_PRESETS: readonly McpServerPreset[] = [
  {
    id: 'debugger',
    labelKey: 'ide.debug.mcp.debugger',
    name: '@debugmcp/mcp-debugger',
    command: 'npx',
    args: ['-y', '@debugmcp/mcp-debugger'],
    category: 'debug',
    docsUrl: 'https://github.com/debugmcp/mcp-debugger',
  },
  {
    id: 'chrome-devtools',
    labelKey: 'ide.debug.mcp.chromeDevtools',
    name: 'chrome-devtools-mcp',
    command: 'npx',
    args: ['-y', 'chrome-devtools-mcp@latest'],
    category: 'browser',
    docsUrl: 'https://github.com/ChromeDevTools/chrome-devtools-mcp',
    requiresKey: 'ide.debug.mcp.chromeDevtoolsRequires',
  },
  {
    id: 'unreal',
    labelKey: 'ide.debug.mcp.unreal',
    name: 'mcp-unreal',
    command: 'npx',
    args: ['-y', 'mcp-unreal'],
    category: 'engine',
    docsUrl: 'https://github.com/remiphilippe/mcp-unreal',
    requiresKey: 'ide.debug.mcp.unrealRequires',
  },
  {
    id: 'lldb',
    labelKey: 'ide.debug.mcp.lldb',
    name: 'lldb (MCP)',
    command: 'lldb',
    args: ['--mcp'],
    category: 'native',
    docsUrl: 'https://lldb.llvm.org/use/mcp.html',
    requiresKey: 'ide.debug.mcp.lldbRequires',
  },
];

/** id → 프리셋. 알 수 없는 id 는 무시(설정에 남은 옛 id 가 스폰을 깨뜨리지 않게). */
export function findMcpPreset(id: string): McpServerPreset | undefined {
  return MCP_SERVER_PRESETS.find((p) => p.id === id);
}
