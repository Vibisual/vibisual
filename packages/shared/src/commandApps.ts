/**
 * Command-derived application hints, not proof that a process ran. Pure/bounded:
 * no PATH lookup, filesystem access, process enumeration or command execution.
 * Unknown syntax stays in the original command history without an invented app.
 */
import {
  expandShellHome, isShellControlWord, normalizeShellCommandName, shellCommandIndex, toNativeDriveShellPath,
} from './bashCommandPaths.js';
import { normalizePathShape, pathKey, type PlatformName } from './pathCase.js';

export interface CommandAppTarget {
  id: string;
  name: string;
  executable?: string;
  /** Grounded managed app path for icon lookup; executable stays the real runtime. */
  iconSource?: string;
  projectPath?: string;
  detection: 'command';
}

interface DetectOptions {
  cwd?: string;
  platform?: PlatformName;
  /** Home directory with forward slashes; without it `~` stays unresolved. */
  home?: string;
}

/** Shared storage/render bounds; command/output history reuses existing Bash entries. */
export const COMMAND_ACTIVITY_LIMITS = {
  appsPerProject: 24,
  historyEntries: 500,
  historySessions: 128,
  historyBytes: 4 * 1024 * 1024,
  commandChars: 16_384,
  outputChars: 16_384,
  pathChars: 4096,
  targetsPerCommand: 4,
} as const;

// Limits bound both malicious input and routine commands embedding large scripts.
const LIMITS = {
  chars: 65_536, segments: 128, tokens: 256, depth: 4, cwdStates: 8, directoryStack: 8,
  targets: COMMAND_ACTIVITY_LIMITS.targetsPerCommand, path: COMMAND_ACTIVITY_LIMITS.pathChars,
} as const;
type Shell = 'generic' | 'posix' | 'cmd' | 'powershell';
/** `group` holds the inner source of a token that opens with an unquoted `(` or `{`. */
interface Token { value: string; start: number; end: number; quoted: boolean; group?: string }
type Separator = '&&' | '||' | '|' | '&' | ';' | 'end';
interface Segment { tokens: Token[]; end: number; separator: Separator }
/** `key` identifies cwd and stack under the platform's case rules; states differing only in `success` share it. */
interface DirectoryState { cwd: string | undefined; stack: Array<string | undefined>; success: boolean; key: string }

const SHELLS: Readonly<Record<string, Shell>> = {
  cmd: 'cmd', powershell: 'powershell', pwsh: 'powershell',
  bash: 'posix', sh: 'posix', zsh: 'posix', dash: 'posix', ksh: 'posix',
};

const APP_NAMES: Readonly<Record<string, string>> = {
  blender: 'Blender', unity: 'Unity', unityhub: 'Unity Hub', godot: 'Godot',
  photoshop: 'Adobe Photoshop', illustrator: 'Adobe Illustrator', afterfx: 'Adobe After Effects',
  ffmpeg: 'FFmpeg', ffprobe: 'FFmpeg', magick: 'ImageMagick', inkscape: 'Inkscape',
  code: 'Visual Studio Code', cursor: 'Cursor', rider: 'Rider', devenv: 'Visual Studio',
  git: 'Git', node: 'Node.js', nodejs: 'Node.js', npm: 'npm', npx: 'npm', pnpm: 'pnpm', yarn: 'Yarn',
  bun: 'Bun', deno: 'Deno', dotnet: '.NET', java: 'Java', javac: 'Java', cargo: 'Cargo',
  rustc: 'Rust', rustdoc: 'Rust', rustup: 'Rust', go: 'Go', cmake: 'CMake', ninja: 'Ninja', make: 'Make', msbuild: 'MSBuild',
  docker: 'Docker', podman: 'Podman', curl: 'curl', wget: 'wget', python: 'Python', py: 'Python', pyw: 'Python',
  ruby: 'Ruby', perl: 'Perl', php: 'PHP', sqlite3: 'SQLite', psql: 'PostgreSQL',
  // Commands that gained a bundled mark (COMMAND_APP_BRANDS) are recognized by bare name too.
  bunx: 'Bun', vite: 'Vite', vitest: 'Vitest', esbuild: 'esbuild', prettier: 'Prettier', nx: 'Nx',
  uv: 'uv', uvx: 'uv', ruff: 'Ruff', pdm: 'PDM', pytest: 'pytest', 'py.test': 'pytest', rscript: 'R',
  zig: 'Zig', ocaml: 'OCaml', ocamlc: 'OCaml', ocamlopt: 'OCaml', ocamlfind: 'OCaml', lua: 'Lua', luac: 'Lua',
  composer: 'Composer', stack: 'Stack', erl: 'Erlang', erlc: 'Erlang', escript: 'Erlang',
  brew: 'Homebrew', scoop: 'Scoop', choco: 'Chocolatey', netlify: 'Netlify CLI', ntl: 'Netlify CLI',
  ollama: 'Ollama', nix: 'Nix', 'nix-shell': 'Nix', 'nix-build': 'Nix', 'nix-env': 'Nix', adb: 'adb',
  emcc: 'Emscripten', 'em++': 'Emscripten', emcmake: 'Emscripten', emmake: 'Emscripten', emconfigure: 'Emscripten',
};

/**
 * Commands drawn with a bundled mark — most executables carry no OS icon, and shims may carry their runtime's (pnpm.exe → Node.js).
 * Only marks whose owner licenses this use; sources and licenses: client `assets/command-app-icons/README.md`. Keyed like APP_NAMES.
 */
export type CommandAppBrand = 'git' | 'curl' | 'php' | 'ruby' | 'perl' | 'yarn' | 'pnpm' | 'godot'
  | 'bun' | 'vite' | 'vitest' | 'esbuild' | 'prettier' | 'nx' | 'uv' | 'ruff' | 'pdm' | 'pytest' | 'r' | 'zig'
  | 'ocaml' | 'lua' | 'composer' | 'stack' | 'erlang' | 'homebrew' | 'scoop' | 'chocolatey' | 'netlify'
  | 'ollama' | 'nix' | 'wget' | 'adb' | 'emscripten' | 'python' | 'node' | 'go' | 'rust';
const COMMAND_APP_BRANDS: Readonly<Record<string, CommandAppBrand>> = {
  python: 'python', py: 'python', pyw: 'python',
  node: 'node', nodejs: 'node', go: 'go', rustc: 'rust', rustdoc: 'rust', rustup: 'rust', cargo: 'rust',
  git: 'git', curl: 'curl', php: 'php', ruby: 'ruby', irb: 'ruby', perl: 'perl',
  yarn: 'yarn', pnpm: 'pnpm', pnpx: 'pnpm', godot: 'godot',
  bun: 'bun', bunx: 'bun', vite: 'vite', vitest: 'vitest', esbuild: 'esbuild', prettier: 'prettier', nx: 'nx',
  uv: 'uv', uvx: 'uv', ruff: 'ruff', pdm: 'pdm', pytest: 'pytest', 'py.test': 'pytest',
  // Bare `r` stays out of APP_NAMES (zsh builtin, PowerShell alias of Invoke-History) — only R.exe paths reach here.
  r: 'r', rscript: 'r', zig: 'zig', ocaml: 'ocaml', ocamlc: 'ocaml', ocamlopt: 'ocaml', ocamlfind: 'ocaml',
  lua: 'lua', luac: 'lua', composer: 'composer', stack: 'stack', erl: 'erlang', erlc: 'erlang', escript: 'erlang',
  brew: 'homebrew', scoop: 'scoop', choco: 'chocolatey', netlify: 'netlify', ntl: 'netlify', ollama: 'ollama',
  nix: 'nix', 'nix-shell': 'nix', 'nix-build': 'nix', 'nix-env': 'nix', wget: 'wget', adb: 'adb',
  emcc: 'emscripten', 'em++': 'emscripten', emcmake: 'emscripten', emmake: 'emscripten', emconfigure: 'emscripten',
};

// Windows windowed launchers and versioned/free-threaded interpreters name the same program.
const PYTHON_EXECUTABLE = /^python(?:w|\d+(?:\.\d+)*(?:t|w)?)?$/;

/** Bundled-mark key for an executable path or command name; undefined → ask the OS for its icon. */
export function commandAppBrandOf(executable: string | undefined): CommandAppBrand | undefined {
  if (!executable || executable.length > COMMAND_ACTIVITY_LIMITS.pathChars) return undefined;
  const base = normalizeShellCommandName(executable).replace(/\.(?:com|ps1|sh)$/, '');
  if (Object.prototype.hasOwnProperty.call(COMMAND_APP_BRANDS, base)) return COMMAND_APP_BRANDS[base];
  if (PYTHON_EXECUTABLE.test(base)) return 'python';
  if (/^luac?(?:5\d|5\.\d)$/.test(base)) return 'lua';
  return /^godot(?:\d+|_v\d[^\\/]*)$/.test(base) ? 'godot' : undefined;
}

// File utilities already feed file bubbles; shell syntax/cmdlets are not apps.
const NON_APPS: ReadonlySet<string> = new Set([
  'echo', 'printf', 'cat', 'head', 'tail', 'less', 'more', 'nl', 'wc', 'rg', 'grep', 'egrep', 'fgrep',
  'find', 'fd', 'ls', 'dir', 'pwd', 'cd', 'chdir', 'pushd', 'popd', 'type', 'which', 'where', 'whereis',
  'sed', 'awk', 'gawk', 'cut', 'sort', 'uniq', 'tr', 'tee', 'touch', 'cp', 'copy', 'mv', 'move', 'rm',
  'del', 'erase', 'mkdir', 'md', 'rmdir', 'rd', 'ln', 'readlink', 'realpath', 'stat', 'test', '[',
  'true', 'false', 'exit', 'return', 'break', 'continue', 'set', 'unset', 'export', 'source', '.',
  'alias', 'unalias', 'read', 'readarray', 'mapfile', 'rem', 'if', 'then', 'else', 'elif', 'fi',
  'for', 'while', 'until', 'do', 'done', 'case', 'esac', 'function', 'select', 'switch', 'foreach',
  'try', 'catch', 'finally', 'trap', 'wait', 'sleep', 'timeout', 'ping', 'clear', 'cls', 'pause',
]);

/** A small lexer rather than a shell evaluator. Retain raw offsets for wrappers.
 * Unlike file-path tokenization, quoted separators must never become commands.
 * Heredoc/here-string bodies and comments are skipped before command splitting.
 */
function lex(source: string, shell: Shell): Segment[] {
  const segments: Segment[] = [];
  let tokens: Token[] = [];
  let value = '';
  let start = -1;
  let quoted = false;
  let group: string | undefined;
  let quote = '';
  let overflow = false;
  let expectHeredoc = false;
  let stripTabs = false;
  const heredocs: { delimiter: string; stripTabs: boolean }[] = [];
  const push = (end: number): void => {
    if (start < 0) return;
    if (tokens.length < LIMITS.tokens) tokens.push(group === undefined ? { value, start, end, quoted } : { value, start, end, quoted, group });
    else overflow = true;
    if (expectHeredoc) {
      heredocs.push({ delimiter: value, stripTabs });
      expectHeredoc = false;
    } else if (!quoted && (value === '<<' || value === '<<-')) {
      expectHeredoc = true;
      stripTabs = value === '<<-';
    }
    start = -1;
    value = '';
    quoted = false;
    group = undefined;
  };
  const finish = (end: number, separator: Separator): void => {
    push(end);
    if (!overflow && tokens.length) segments.push({ tokens, end, separator });
    tokens = [];
    overflow = false;
  };

  for (let i = 0; i < source.length && segments.length < LIMITS.segments; i++) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (quote) {
      if (ch === quote) {
        if (shell === 'powershell' && quote === "'" && next === "'") { value += "'"; i++; }
        else quote = '';
      } else if (quote === '"' && ((ch === '\\' && shell === 'posix' && /["\\$`\n]/.test(next ?? ''))
        || (ch === '`' && shell === 'powershell'))) {
        if (next && next !== '\n') value += next;
        i++;
      } else value += ch;
      continue;
    }
    if (ch === '#' && start < 0 && shell !== 'cmd') {
      while (i < source.length && source[i] !== '\n') i++;
      i--;
      continue;
    }
    if (ch === '<' && next === '#' && shell !== 'posix' && shell !== 'cmd') {
      const end = source.indexOf('#>', i + 2);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    // PowerShell here-strings are literal data, even if they contain shell operators.
    if (ch === '@' && (next === "'" || next === '"') && /[\r\n]/.test(source[i + 2] ?? '')) {
      if (start < 0) start = i;
      quoted = true;
      const terminator = `${next}@`;
      let lineStart = source.indexOf('\n', i + 2) + 1;
      let end = -1;
      while (lineStart > 0 && lineStart < source.length) {
        if (source.startsWith(terminator, lineStart)) { end = lineStart + 2; break; }
        lineStart = source.indexOf('\n', lineStart) + 1;
      }
      if (end < 0) break;
      i = end - 1;
      continue;
    }
    // Kept as one token: only a group in command position runs (visit() decides); substitutions and script-block arguments stay data.
    if (ch === '(' || ch === '{') {
      const bodyStart = start < 0 ? i + 1 : -1;
      if (start < 0) start = i;
      const close = ch === '(' ? ')' : '}';
      let nesting = 1;
      let innerQuote = '';
      value += ch;
      while (++i < source.length && nesting) {
        const inner = source[i]!;
        value += inner;
        if (innerQuote) { if (inner === innerQuote && source[i - 1] !== '\\') innerQuote = ''; }
        else if (inner === '"' || inner === "'") innerQuote = inner;
        else if (inner === ch) nesting++;
        else if (inner === close) nesting--;
      }
      if (bodyStart > 0) group = source.slice(bodyStart, nesting ? i : i - 1);
      i--;
      continue;
    }
    if (ch === '`' && shell === 'posix') {
      if (start < 0) start = i;
      value += '`';
      while (++i < source.length) {
        value += source[i];
        if (source[i] === '`' && source[i - 1] !== '\\') break;
      }
      continue;
    }
    const escape = (ch === '\\' && shell === 'posix') || (ch === '^' && shell === 'cmd')
      || (ch === '`' && (shell === 'powershell' || shell === 'generic'));
    if (escape && next) {
      if (start < 0) start = i;
      if (next !== '\n') value += next;
      i++;
      continue;
    }
    if (ch === '"' || (ch === "'" && shell !== 'cmd')) {
      if (start < 0) start = i;
      quote = ch;
      quoted = true;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') { push(i); continue; }
    if (ch === '<' || ch === '>') {
      push(i);
      start = i;
      value = ch;
      while (source[i + 1] === ch) value += source[++i];
      if (value === '<<' && source[i + 1] === '-') value += source[++i];
      if (ch === '>' && source[i + 1] === '&') {
        value += source[++i];
        if (/\d/.test(source[i + 1] ?? '')) value += source[++i];
      } else if (ch === '>' && source[i + 1] === '|') value += source[++i];
      push(i + 1);
      continue;
    }
    if (ch === '\n' || ch === '|' || ch === '&' || (ch === ';' && shell !== 'cmd')) {
      // PowerShell's leading & invokes the following quoted executable.
      if (ch === '&' && start < 0 && !tokens.length && next !== '&') continue;
      const separator: Separator = ch === '&' ? (next === '&' ? '&&' : '&')
        : ch === '|' ? (next === '|' ? '||' : '|') : ';';
      finish(i, separator);
      if ((ch === '&' || ch === '|') && next === ch) i++;
      if (ch === '\n') {
        for (const doc of heredocs.splice(0)) {
          let found = false;
          while (i < source.length) {
            const lineStart = i + 1;
            const lineEnd = source.indexOf('\n', lineStart);
            const end = lineEnd < 0 ? source.length : lineEnd;
            let line = source.slice(lineStart, end).replace(/\r$/, '');
            if (doc.stripTabs) line = line.replace(/^\t+/, '');
            i = end;
            if (line === doc.delimiter) { found = true; break; }
          }
          if (!found) break;
        }
      }
      continue;
    }
    if (start < 0) start = i;
    value += ch;
  }
  // An unterminated quote is incomplete input; do not invent an executable from it.
  if (!quote && segments.length < LIMITS.segments) finish(source.length, 'end');
  return segments;
}

function absolutePath(value: string): boolean {
  return /^(?:[A-Za-z]:[\\/]|[\\/]{2}|\/)/.test(value);
}

function literalPath(value: string): boolean {
  return value.length > 0 && value.length <= LIMITS.path && !/[\x00-\x1f$%*?`<>|]/.test(value)
    && !value.startsWith('~') && !/^[A-Za-z]:[^\\/]/.test(value);
}

/** Forward slashes match the project's shared path convention; no OS I/O needed. */
function resolvePath(value: string, cwd: string | undefined, platform: NonNullable<DetectOptions['platform']>): string | undefined {
  if (!literalPath(value)) return undefined;
  let path = platform === 'win32' ? toNativeDriveShellPath(value) : value;
  if (platform === 'win32' && /^\\(?!\\)/.test(value)) {
    // A single leading backslash is rooted on cwd's drive/share, not in cwd.
    const root = cwd && normalizePathShape(cwd).match(/^(?:[A-Za-z]:|\/\/[^/]+\/[^/]+)(?=\/|$)/)?.[0];
    if (!root) return undefined;
    path = `${root}/${value.slice(1)}`;
  }
  if (!absolutePath(path)) {
    if (!cwd || !absolutePath(cwd) || !literalPath(cwd)) return undefined;
    path = `${cwd}/${path}`;
  }
  path = normalizePathShape(path);
  const root = path.match(/^(?:[A-Za-z]:\/|\/\/[^/]+\/[^/]+\/?|\/)/)?.[0] ?? '';
  const parts: string[] = [];
  for (const part of path.slice(root.length).split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return root.replace(/\/?$/, '/') + parts.join('/');
}

function projectArgument(args: readonly Token[], cwd: string | undefined, platform: NonNullable<DetectOptions['platform']>): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (/^[<>]/.test(arg.value)) { i++; continue; }
    const match = arg.value.match(/^(?:-{1,2}(?:project|uproject)=)?(.+\.uproject)$/i);
    if (match?.[1] && !match[1].startsWith('-')) return resolvePath(match[1], cwd, platform);
  }
  return undefined;
}

function stableId(identity: string): string {
  // Two independent 32-bit lanes keep IDs short without retaining raw path text.
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < identity.length; i++) {
    a = Math.imul(a ^ identity.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ identity.charCodeAt(i), 0x85ebca6b);
  }
  return `command-app-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

function identify(exe: string, args: readonly Token[], options: DetectOptions): CommandAppTarget | undefined {
  if (!literalPath(exe) || exe.startsWith('-') || /^[:@()[\]{}]/.test(exe)) return undefined;
  // A whole command line glued into one token (`-Filter \"Name='UnrealEditor.exe'\"`) is not a path: a switch after whitespace gives it away.
  if (/\s-{1,2}[A-Za-z]/.test(exe)) return undefined;
  const platform = options.platform ?? 'win32';
  const base = normalizeShellCommandName(exe);
  if (!base || NON_APPS.has(base) || SHELLS[base]) return undefined;
  const hasPath = /[\\/]/.test(exe);
  const executable = hasPath ? resolvePath(exe, options.cwd, platform) : exe;
  // An unresolved relative path cannot safely be handed to an icon resolver.
  if (!executable) return undefined;
  const projectPath = projectArgument(args, options.cwd, platform);
  // dotnet runs a managed program. Only the explicit assembly position, with an
  // Engine installation path, grounds Unreal; a DLL mentioned later is just data.
  const assemblyArg = base === 'dotnet' ? args[args[0]?.value === 'exec' ? 1 : 0]?.value : undefined;
  const assembly = assemblyArg && /(?:^|[\\/])(?:AutomationTool|UnrealBuildTool)\.dll$/i.test(assemblyArg)
    ? resolvePath(assemblyArg, options.cwd, platform) : undefined;
  const engineRoot = (assembly ?? executable).match(/^(.*?\/Engine)\/(?:Binaries|Build)\//i)?.[1];
  const unreal = /^(?:unrealeditor(?:-cmd)?|ue4editor(?:-cmd)?|unrealbuildtool)$/.test(base)
    || (/^(?:runuat|runubt|build)$/.test(base) && !!(engineRoot || projectPath))
    || !!(assembly && engineRoot);
  const knownName = APP_NAMES[base] ?? (PYTHON_EXECUTABLE.test(base) ? 'Python' : undefined)
    ?? (/^godot(?:_v\d[^\\/]*)?$/.test(base) ? 'Godot' : undefined)
    ?? (/^luac?(?:5\d|5\.\d)$/.test(base) ? 'Lua' : undefined);
  // Only explicit executable/script filenames or recognized CLI names. Arbitrary
  // PowerShell cmdlets and strings are not guessed to be installed applications.
  if (!unreal && !knownName && !/\.(?:exe|com|cmd|bat|sh|ps1)$/i.test(exe)) return undefined;
  const name = unreal ? 'Unreal Engine' : knownName ?? exe.split(/[\\/]/).pop()!.replace(/\.(exe|com|cmd|bat|sh|ps1)$/i, '');
  const appIdentity = unreal ? `unreal:${engineRoot ?? (hasPath ? executable : 'path')}` : `app:${hasPath ? executable : name}`;
  const id = stableId(`${pathKey(appIdentity, platform)}\n${unreal && projectPath ? pathKey(projectPath, platform) : ''}`);
  return {
    id, name, executable,
    ...(unreal && assembly ? { iconSource: assembly } : {}),
    ...(unreal && projectPath ? { projectPath } : {}),
    detection: 'command',
  };
}

/**
 * §5.1 — one bubble per app name in a tab. Target ids carry the engine root, `.uproject` and bare-vs-full path,
 * so one Unreal Engine split by launcher (Build.bat · UnrealEditor.exe) or project argument; grouping is by name.
 */
export function commandAppGroupKey(target: Pick<CommandAppTarget, 'name'>): string {
  return target.name;
}

/** How grounded an icon source is: 0 none · 1 bare name (PATH-dependent) · 2 script path (scripts carry no icon) · 3 executable/assembly path. */
function iconGrounding(source: string | undefined): number {
  if (!source) return 0;
  if (!absolutePath(source)) return 1;
  return /\.(?:bat|cmd|ps1|sh)$/i.test(source) ? 2 : 3;
}

/**
 * §5.1 — fold a new command's target into its app bubble. Executable follows the latest command (project kept if it names none);
 * the icon source changes only to a more grounded one, otherwise each launcher would repaint the same bubble with another picture.
 */
export function mergeCommandAppTarget(previous: CommandAppTarget | undefined, next: CommandAppTarget): CommandAppTarget {
  if (!previous) return next;
  const before = previous.iconSource ?? previous.executable;
  const after = next.iconSource ?? next.executable;
  const icon = iconGrounding(after) > iconGrounding(before) ? after : before;
  const projectPath = next.projectPath ?? previous.projectPath;
  return {
    id: previous.id,
    name: next.name,
    ...(next.executable ? { executable: next.executable } : {}),
    ...(icon && icon !== next.executable ? { iconSource: icon } : {}),
    ...(projectPath ? { projectPath } : {}),
    detection: next.detection,
  };
}

/** Detect at most four app targets from executable positions in a shell command.
 * Wrappers are unwrapped to depth four; compound-command work shares one budget.
 */
export function detectCommandApps(command: string, options: DetectOptions = {}): CommandAppTarget[] {
  if (!command || command.length > LIMITS.chars) return [];
  const targets = new Map<string, CommandAppTarget>();
  const platform = options.platform ?? 'win32';
  let budget = LIMITS.segments;
  const dirKey = (dir: string | undefined): string => (dir === undefined ? '?' : pathKey(dir, platform));
  const directory = (cwd: string | undefined, stack: Array<string | undefined>, success: boolean): DirectoryState => (
    { cwd, stack, success, key: stack.length ? [cwd, ...stack].map(dirKey).join('\n') : dirKey(cwd) });

  const compactStates = (states: readonly DirectoryState[]): readonly DirectoryState[] => {
    if (states.length < 2) return states;
    const unique: DirectoryState[] = [];
    for (const state of states) {
      if (unique.some((seen) => seen.success === state.success && seen.key === state.key)) continue;
      unique.push(state);
      if (unique.length > LIMITS.cwdStates) {
        // Exceeding the state budget loses only path inference, never command history.
        return [directory(undefined, [], true), directory(undefined, [], false)];
      }
    }
    return unique;
  };
  const commonCwd = (states: readonly DirectoryState[]): string | undefined => {
    const first = states[0];
    if (first?.cwd === undefined) return undefined;
    // Same key means same cwd; only differing keys need the cwd itself compared.
    return states.every((state) => state.key === first.key || dirKey(state.cwd) === dirKey(first.cwd)) ? first.cwd : undefined;
  };
  const outcomes = (states: readonly DirectoryState[], status?: boolean): readonly DirectoryState[] => {
    // The usual steady state — one directory, either result — is already closed under an unknown outcome.
    if (status === undefined && states.length === 2 && states[0]!.key === states[1]!.key && states[0]!.success !== states[1]!.success) return states;
    return compactStates(states.flatMap((state) => {
      const other = { ...state, success: !state.success };
      return status === undefined ? [state, other] : [state.success === status ? state : other];
    }));
  };

  const visit = (source: string, shell: Shell, depth: number, initial: readonly DirectoryState[]): readonly DirectoryState[] => {
    if (depth > LIMITS.depth || budget <= 0 || targets.size >= LIMITS.targets) return initial;
    const segments = lex(source, shell);
    const runSegment = (segment: Segment, states: readonly DirectoryState[]): readonly DirectoryState[] => {
      if (--budget < 0 || targets.size >= LIMITS.targets) return outcomes(states);
      const cwd = commonCwd(states);
      let args = segment.tokens;
      let current = states;
      let grouped = false;
      // Groups and control words in command position: `{ …; }` keeps its cd, `( … )` does not.
      for (let head = args[0]; head; head = args[0]) {
        if (head.group !== undefined) {
          const inner = visit(head.group, shell, depth + 1, current);
          current = head.value.startsWith('{') ? inner : outcomes(current);
          grouped = true;
        } else if (head.quoted || !isShellControlWord(head.value)) break;
        args = args.slice(1);
      }
      if (grouped || !args.length) return grouped ? current : outcomes(states);
      const first = args[0]!.value.replace(/^@(?=[A-Za-z])/, '');
      const at = shellCommandIndex([first, ...args.slice(1).map((arg) => arg.value)]);
      if (at < 0) return outcomes(states);
      if (at > 0) args = args.slice(at);
      const token = args[0]!;
      if (token.group !== undefined) { // `time ( … )`
        visit(token.group, shell, depth + 1, states);
        return outcomes(states);
      }
      if (at > 0 && token.value.startsWith('-')) return outcomes(states);
      let exe = expandShellHome(at > 0 ? token.value : first, options.home, shell === 'cmd' ? 'cmd' : 'posix');
      const base = normalizeShellCommandName(exe);
      if (['cd', 'chdir', 'set-location', 'pushd', 'push-location', 'popd', 'pop-location'].includes(base)) {
        const dir = args.slice(1).find((arg) => !['/d', '-literalpath', '-path', '--'].includes(arg.value.toLowerCase()));
        const popping = base === 'popd' || base === 'pop-location';
        const pushing = base === 'pushd' || base === 'push-location';
        return compactStates(states.flatMap((state): DirectoryState[] => {
          const nextCwd = popping ? state.stack[0] : dir ? resolvePath(expandShellHome(dir.value, options.home), state.cwd, platform) : undefined;
          const nextStack = popping ? state.stack.slice(1)
            : pushing ? [state.cwd, ...state.stack].slice(0, LIMITS.directoryStack) : state.stack;
          // Only the success arm adopts the new directory. || executes the failure
          // arm; ; may execute either. An unknown/pre-existing directory stack is
          // deliberately not guessed when popd has no locally observed frame.
          return [directory(nextCwd, nextStack, true), { ...state, success: false }];
        }));
      }
      const nestedShell = SHELLS[base];
      if (nestedShell) {
        const flag = args.findIndex((arg, index) => index > 0 && (nestedShell === 'cmd'
          ? /^\/[ck]$/i.test(arg.value)
          : nestedShell === 'powershell' ? /^-(?:command|c)$/i.test(arg.value) : /^-[a-z]*c[a-z]*$/.test(arg.value)));
        if (flag < 0 || !args[flag + 1]) return outcomes(states);
        const payload = args.slice(flag + 1);
        let script = payload.length === 1 && payload[0]!.quoted ? payload[0]!.value
          : source.slice(args[flag]!.end, segment.end).trim();
        if (nestedShell === 'posix') script = payload[0]!.value; // remaining args are $0/$1, not more code
        if (nestedShell === 'cmd' && payload.length === 1 && payload[0]!.quoted
          && /^(?:[A-Za-z]:[\\/]|[\\/]|\.{1,2}[\\/])/.test(payload[0]!.value)
          && !/[&|<>\r\n]/.test(payload[0]!.value) && /\.(?:exe|com|bat|cmd)$/i.test(payload[0]!.value)) {
          script = source.slice(args[flag]!.end, segment.end).trim();
        }
        if (nestedShell === 'cmd' && script.startsWith('""') && script.endsWith('"')) script = script.slice(1, -1);
        visit(script, nestedShell, depth + 1, [directory(cwd, [], true)]);
        return outcomes(states);
      }
      if (base === 'start-process') {
        const fileFlag = args.findIndex((arg) => /^-filepath$/i.test(arg.value));
        const file = args[fileFlag >= 0 ? fileFlag + 1 : 1];
        if (!file || file.value.startsWith('-')) return outcomes(states);
        exe = file.value;
        const workFlag = args.findIndex((arg) => /^-workingdirectory$/i.test(arg.value));
        const workDir = args[workFlag + 1];
        const targetCwd = workFlag >= 0 && workDir ? resolvePath(workDir.value, cwd, platform) : cwd;
        const target = identify(exe, [], { ...options, cwd: targetCwd });
        if (target) targets.set(target.id, target);
        return outcomes(states);
      }
      if (base === 'start' && shell !== 'posix') {
        args = args.slice(1);
        if (args[0]?.quoted) args = args.slice(1); // cmd START's first quoted arg is the window title
        while (args[0] && ['/wait', '/b', '/min', '/max'].includes(args[0].value.toLowerCase())) args = args.slice(1);
        if (!args[0]) return outcomes(states);
        exe = args[0].value;
      }
      const target = identify(exe, args.slice(1), { ...options, cwd });
      if (target) targets.set(target.id, target);
      return outcomes(states, base === 'true' ? true : base === 'false' ? false : undefined);
    };

    let states: readonly DirectoryState[] = initial;
    for (let index = 0; index < segments.length;) {
      if (budget <= 0 || targets.size >= LIMITS.targets) return states;
      // Backgrounding applies to the whole AND/OR list, e.g. `cd dir && app &`.
      let listEnd = index;
      while (listEnd < segments.length - 1 && ['&&', '||', '|'].includes(segments[listEnd]!.separator)) listEnd++;
      const background = segments[listEnd]!.separator === '&' && shell !== 'cmd';
      const beforeList = states;
      let connector: Separator = ';';
      while (index <= listEnd) {
        if (budget <= 0 || targets.size >= LIMITS.targets) return states;
        let pipeEnd = index;
        while (pipeEnd < listEnd && segments[pipeEnd]!.separator === '|') pipeEnd++;
        const executes = (state: DirectoryState): boolean => connector === '&&' ? state.success
          : connector === '||' ? !state.success : true;
        const unconditional = connector !== '&&' && connector !== '||';
        const input = unconditional ? states : states.filter(executes);
        const bypass = unconditional ? [] : states.filter((state) => !executes(state));
        let output = input;
        for (let stage = index; stage <= pipeEnd && input.length; stage++) {
          if (budget <= 0 || targets.size >= LIMITS.targets) return states;
          // POSIX/CMD pipeline stages do not share cwd changes. PowerShell and an
          // unspecified Windows shell have different pipeline rules: carry both
          // possibilities rather than asserting a directory in later stages.
          const stageInput = shell === 'posix' || shell === 'cmd' ? input : compactStates([...input, ...output]);
          output = runSegment(segments[stage]!, stageInput);
        }
        if (pipeEnd > index) {
          output = shell === 'posix' || shell === 'cmd'
            ? compactStates(input.flatMap((state) => output.map((last) => ({ ...state, success: last.success }))))
            : compactStates([...input, ...output]);
        }
        states = bypass.length ? compactStates([...bypass, ...output]) : output;
        connector = segments[pipeEnd]!.separator;
        index = pipeEnd + 1;
      }
      if (background) states = shell === 'generic' ? compactStates([...beforeList, ...states]) : beforeList;
    }
    return states;
  };
  visit(command, options.platform === 'win32' || !options.platform ? 'generic' : 'posix', 0, [directory(options.cwd, [], true)]);
  return [...targets.values()];
}
