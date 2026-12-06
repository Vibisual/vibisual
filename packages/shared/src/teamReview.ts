export const TEAM_REVIEW_MAX_BYTES = 256 * 1024;

export interface TeamReviewLocation {
  repository: string;
  pullNumber: number;
  commit: string;
  roomOrigin?: string;
}

export function isTeamReviewRepository(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9-]{1,39}\/[a-z0-9_.-]{1,100}$/i.test(value)
    && !['.', '..'].includes(value.split('/')[1]!);
}

export function teamReviewOrigin(input: string): string | undefined {
  try {
    const url = new URL(input);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local))
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

export function isTeamReviewLocation(value: unknown): value is TeamReviewLocation {
  if (!value || typeof value !== 'object') return false;
  const { repository, pullNumber, commit, roomOrigin } = value as Partial<TeamReviewLocation>;
  return isTeamReviewRepository(repository)
    && typeof pullNumber === 'number' && Number.isSafeInteger(pullNumber) && pullNumber > 0
    && typeof commit === 'string' && /^[a-f0-9]{40}$/.test(commit)
    && (roomOrigin === undefined || (typeof roomOrigin === 'string' && roomOrigin.length <= 512 && teamReviewOrigin(roomOrigin) === roomOrigin));
}

export interface TeamReviewPublishInput {
  repository: string;
  summary: string;
}

export type TeamReviewPublishError = 'invalid-input' | 'desktop-only' | 'gh-unavailable'
  | 'repository-unavailable' | 'private-repository-required' | 'publish-failed' | 'snapshot-conflict';

export type TeamReviewPublishResult =
  | { ok: true; repository: string; pullNumber: number; commit: string; githubUrl: string; snapshotUrl: string }
  | { ok: false; error: TeamReviewPublishError };
