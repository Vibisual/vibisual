import {
  COMMAND_ACTIVITY_LIMITS, MAX_BASH_HISTORY, REVIEW_FILES_MAX, REVIEW_REASON_MAX,
  normalizeReviewPurpose, normalizeShellCommandName, readShellInvocation, tokenizeShellCommand,
  type AgentReview, type BashEntry, type ReviewCheckRecord, type ShellDialect,
} from '@vibisual/shared';

const TASK = /^(?:test|lint|check|typecheck|build|verify)(?::[\w.-]+)?$/;
const RUNNERS = new Set(['vitest', 'jest', 'pytest', 'tsc', 'eslint', 'ruff', 'mypy', 'ctest']);
const PACKAGE_RUNNERS = new Set(['pnpm', 'npm', 'yarn', 'bun']);
const OUTPUT_ONLY = new Set(['echo', 'printf', 'true', 'false', 'write-output', 'write-host', 'out-host',
  'cat', 'type', 'get-content', 'ls', 'dir', 'pwd', 'get-childitem', 'get-location']);

/** A transparent one-script adapter invocation can corroborate an exact command declared without its shell. */
export function wrappedReviewCommand(command: string): string | undefined {
  if (/[#;&|$^\x60<>%!?\r\n()]/.test(command)) return undefined;
  const tokens = tokenizeShellCommand(command);
  if (tokens.length < 3) return undefined;
  const shell = normalizeShellCommandName(tokens[0]!);
  const flag = tokens[tokens.length - 2]!;
  const options = tokens.slice(1, -2);
  if (/^(?:bash|sh|zsh)$/.test(shell)) {
    if (options.length || (flag !== '-lc' && flag !== '-c')) return undefined;
  } else if (/^(?:pwsh|powershell)$/.test(shell)) {
    if (!/^-(?:command|c)$/i.test(flag) || !options.every((arg) => /^-(?:nologo|noprofile|noninteractive)$/i.test(arg))) return undefined;
  } else if (shell !== 'cmd' || options.length || !/^\/c$/i.test(flag)) {
    return undefined;
  }
  return readShellInvocation(tokens)?.script;
}

/** Classify the command that returned this result. A pipeline's exit code cannot attest to its members. */
function simpleCheck(command: string, reported: boolean, dialect: ShellDialect = 'posix', wrapped = false): boolean {
  if (/[#;&|$^\x60<>\r\n()]/.test(command)) return false;
  const tokens = tokenizeShellCommand(command, dialect);
  if (!tokens.length || tokens.some((token) => /^(?:-h|--help|-v|--version|--listTests|--collect-only|--dry-run|--if-present|--passWithNoTests)$/.test(token))) return false;
  const name = normalizeShellCommandName(tokens[0]!);
  if (OUTPUT_ONLY.has(name)) return false;
  if (!wrapped && /^(?:sh|bash|zsh|pwsh|powershell|cmd)$/.test(name)) {
    const invocation = readShellInvocation(tokens);
    if (invocation) return simpleCheck(invocation.script, reported, invocation.dialect, true);
  }
  const args = tokens.slice(1);
  if (PACKAGE_RUNNERS.has(name)) {
    while (args[0]?.startsWith('-')) {
      if (name === 'pnpm' && ['-w', '--workspace-root', '-r', '--recursive'].includes(args[0])) args.shift();
      else if (name === 'pnpm' && ['--filter', '-F', '-C', '--dir'].includes(args[0])) args.splice(0, 2);
      else if (name === 'npm' && ['--workspace', '-w'].includes(args[0])) args.splice(0, 2);
      else return false;
    }
    if (args[0] === 'run' || args[0] === 'run-script') {
      args.shift();
      if (reported && /^[\w@][\w@.:/-]*$/.test(args[0] ?? '')) return true;
    }
    if (args[0] === 'exec') {
      const target = args[1] === '--' ? args[2] : args[1];
      return !!target && (RUNNERS.has(target) || (reported && target === 'playwright' && args.includes('test')));
    }
    return TASK.test(args[0] ?? '');
  }
  const script = args[0];
  const reportedScript = reported && (
    (!!script && !script.startsWith('-') && /^(?:node|python3?|bash|sh|ruby)$/.test(name) && /\.(?:[cm]?js|py|sh|rb)$/i.test(script))
    || (/^(?:pwsh|powershell)$/.test(name) && script?.toLowerCase() === '-file' && /\.ps1$/i.test(args[1] ?? ''))
    || /(?:^|[/\\])[\w.-]+\.(?:[cm]?js|py|sh|ps1|cmd|bat)$/i.test(tokens[0]!)
    || /^(?:\.[/\\]|\.\.[/\\])[^;&|]+$/.test(tokens[0]!)
  );
  return reportedScript || RUNNERS.has(name)
    || (name === 'npx' && RUNNERS.has(args[0] ?? ''))
    || (name === 'git' && args[0] === 'diff' && args.includes('--check'))
    || (name === 'node' && args[0] === '--test')
    || ((name === 'python' || name === 'python3') && args[0] === '-m' && ['pytest', 'unittest', 'mypy'].includes(args[1] ?? ''))
    || (['cargo', 'go', 'dotnet', 'make'].includes(name) && TASK.test(args[0] ?? ''));
}

function strings(raw: unknown, maxItems: number, maxChars: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string' && !!v.trim() && v.length <= maxChars)
    .slice(0, maxItems).map((v) => v.trim());
}

export function reportedReviewFields(input: Partial<AgentReview>): Pick<AgentReview, 'purpose' | 'changedFiles' | 'reportedChecks' | 'unverified'> {
  const purpose = normalizeReviewPurpose(input.purpose);
  const changedFiles = strings(input.changedFiles, REVIEW_FILES_MAX, COMMAND_ACTIVITY_LIMITS.pathChars);
  const reportedChecks = strings(input.reportedChecks, MAX_BASH_HISTORY, COMMAND_ACTIVITY_LIMITS.commandChars);
  const unverified = strings(input.unverified, REVIEW_FILES_MAX, REVIEW_REASON_MAX);
  return {
    ...(purpose ? { purpose } : {}),
    ...(changedFiles.length ? { changedFiles } : {}),
    ...(reportedChecks.length ? { reportedChecks } : {}),
    ...(unverified.length ? { unverified } : {}),
  };
}

export function reviewShellChecks(
  history: readonly BashEntry[], subAgentId: string, turnId: string, reportedChecks: readonly string[] = [],
): ReviewCheckRecord[] {
  const reported = new Set(reportedChecks);
  const checks: ReviewCheckRecord[] = [];
  for (const entry of history) {
    if (!turnId || !subAgentId || entry.turnId !== turnId || entry.subAgentId !== subAgentId || entry.commandTruncated) continue;
    const command = entry.command.trim();
    const script = wrappedReviewCommand(command);
    if (!simpleCheck(command, reported.has(command) || (script !== undefined && reported.has(script)))) continue;
    const status = entry.interrupted ? 'interrupted' : entry.declined ? 'unverified'
      : entry.status === 'success' ? 'passed' : entry.status === 'error' ? 'failed' : 'unverified';
    checks.push({
      source: 'shell', recordId: entry.id, command, status, at: entry.endedAt ?? entry.timestamp,
      ...(entry.exitCode !== undefined ? { exitCode: entry.exitCode } : {}),
    });
  }
  return checks;
}

/** Retain earlier observations if the bounded shell history rotated before the merge card was built. */
export function mergeReviewChecks(prior: readonly ReviewCheckRecord[], current: readonly ReviewCheckRecord[]): ReviewCheckRecord[] {
  const byRecord = new Map<string, ReviewCheckRecord>();
  for (const record of [...prior, ...current]) byRecord.set(record.source + '/' + record.recordId, record);
  return [...byRecord.values()].sort((a, b) => a.at - b.at);
}
