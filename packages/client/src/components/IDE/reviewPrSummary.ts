import type { AgentReview, PlatformName } from '@vibisual/shared';
import { normalizePathShape, pathKey, projectRelativePath, redactSecrets } from '@vibisual/shared';

export interface ReviewPrContext {
  root?: string;
  laneFiles?: readonly string[];
  platform: PlatformName;
}

type Translate = (key: string, options?: { code: number }) => string;

function containsCredential(value: string): boolean {
  return redactSecrets(value) !== value || /\b(?:gh[pousr]_|github_pat_|AKIA)[\w-]{12,}/.test(value);
}

// Public summaries accept one line of prose. Drop the entire line for assignments
// and quoted output, since a value may include spaces or imitate Markdown.
function publicLine(value: string | undefined, review: AgentReview): string | null {
  if (typeof value !== 'string' || !value.trim() || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}=$`<>\\"“”「」『』]/u.test(value) || containsCredential(value)) return null;
  if ([review.instruction, review.note].some((privateText) => privateText?.trim() && value.includes(privateText.trim()))) return null;
  if (/(?:^|[^\w./])(?:\/|~\/)|[A-Za-z]:\/|\.\.\/|:\/\/|%[A-Za-z_][\w()]*%/.test(value)) return null;
  if (/(?:^|\s)(?:setx?|export|printenv|set-item|new-item)\s+\S|\b(?:env:|bearer\s+\S)|(?:[\w.-]+|사용자|어시스턴트|시스템)\s*[:：]/iu.test(value)) return null;
  return value.trim().replace(/[\\`*_{}[\]()<>#!|~]/g, '\\$&');
}

function relativeFile(value: string, { root, platform }: ReviewPrContext): string | null {
  if (typeof value !== 'string' || !value.trim() || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}=$`<>|]/u.test(value) || containsCredential(value)) return null;
  if (/^(?:setx?|export|printenv)\s|\s[/\\~]/i.test(value.trim())) return null;
  const path = normalizePathShape(value.trim());
  if (path.startsWith('~') || path.includes('://') || /%[A-Za-z_][\w()]*%/.test(path)) return null;
  const absolute = /^(?:\/|[A-Za-z]:\/)/.test(path);
  const rel = absolute ? projectRelativePath(root ?? '', path, platform) : path;
  if (!rel || rel.includes(':') || rel.split('/').includes('..')) return null;
  return rel.split('/').filter((part) => part && part !== '.').join('/') || null;
}

// A check can contain an entire shell script, a prompt or arguments from the
// environment. Only publish known tool invocations; the status still survives.
const RUNNER = /^(?:pnpm|npm|npx|yarn|bun|vitest|jest|tsc|pytest|cargo|go|dotnet|gradle|mvn|ruff|eslint|node|python3?)$/;
const CHECK_WORD = /^(?:run|test(?::(?:unit|integration|e2e))?|tests|e2e|typecheck|build|check|lint|vitest|jest|pytest|tsc|tsgo|exec|cargo|clippy|fmt|all|--run|--noEmit|--test|--workspace|--all|--if-present|-r|-b|-m)$/;

function commandLabel(command: string, files: ReadonlyMap<string, string>, context: ReviewPrContext): string | null {
  const words = command.trim().split(/\s+/);
  const runner = words.shift();
  if (!runner || !RUNNER.test(runner)) return null;
  const safe = [runner];
  // Workspace selectors may name a private package or an absolute directory.
  while (/^(?:-C|-F|--dir|--filter|--workspace)$/.test(words[0] ?? '')) {
    words.splice(0, 2);
    if (safe.length === 1) safe.push('…');
  }
  for (const word of words) {
    if (CHECK_WORD.test(word)) {
      safe.push(word);
    } else {
      const file = relativeFile(word, context);
      const known = file && files.get(pathKey(file, context.platform));
      if (!known) {
        safe.push('…');
        break;
      }
      safe.push(known);
    }
  }
  return '`' + safe.join(' ') + '`';
}

export function formatReviewPrSummary(review: AgentReview, context: ReviewPrContext, t: Translate): string {
  const label = (key: string): string => t('ide.review.prSummary.' + key);
  const files = new Map<string, string>();
  for (const path of [...(review.changedFiles ?? []), ...(context.laneFiles ?? [])]) {
    const rel = relativeFile(path, context);
    if (rel) files.set(pathKey(rel, context.platform), rel);
  }

  const results: string[] = [];
  const pending = new Set<string>();
  const matched = new Set<string>();
  for (const check of review.evidence?.checks ?? []) {
    matched.add(check.command);
    const name = commandLabel(check.command, files, context) ??
      t(check.source === 'app' ? 'ide.review.evidence.app' : 'ide.review.evidence.shell');
    if (check.status === 'passed' || check.status === 'failed') {
      const code = check.exitCode;
      const exit = typeof code === 'number' && Number.isInteger(code)
        ? ' (' + t('ide.runningSubagents.exitCode', { code }) + ')' : '';
      results.push(name + ' — ' + label(check.status) + exit);
    } else {
      pending.add(name + ' — ' + (check.status === 'interrupted' ? t('ide.turnStop.interrupted') : label('unverified')));
    }
  }
  for (const command of review.reportedChecks ?? []) {
    if (!matched.has(command)) pending.add(commandLabel(command, files, context) ?? label('unverified'));
  }
  for (const gap of review.unverified ?? []) pending.add(publicLine(gap, review) ?? label('unverified'));
  // Old checkpoints are requests to inspect something. Preserve their count
  // without publishing a user's original words or treating them as test runs.
  if (review.checkpoints.length) pending.add(t('ide.review.checkpointsTitle') + ' (' + review.checkpoints.length + ')');

  const section = (heading: string, entries: readonly string[]): string =>
    '## ' + label(heading) + '\n\n' + entries.map((entry) => '- ' + entry).join('\n');
  return [
    section('purpose', [publicLine(review.purpose, review) ?? label('notRecorded')]),
    section('files', files.size ? Array.from(files.values(), (file) => '`' + file + '`') : [label('notRecorded')]),
    section('tests', results.length ? results : [label('unverified')]),
    section('unverifiedItems', pending.size ? [...pending] : [label('notRecorded')]),
  ].join('\n\n');
}
