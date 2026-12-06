import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isTeamReviewRepository, TEAM_REVIEW_MAX_BYTES, type TeamReviewPublishInput, type TeamReviewPublishResult } from '@vibisual/shared';
import { resolveBinary } from './binLocator.js';

const API_TIMEOUT_MS = 30_000;
const API_RESPONSE_BYTES = 2 * 1024 * 1024;
const COMMIT = /^[0-9a-f]{40}$/;
const FILE = 'review.md';

type Api = <T>(endpoint: string, body?: object) => Promise<T>;
type Repository = { id: number; private: boolean; visibility: string; full_name: string; default_branch: string };
type Reference = { ref: string; object: { type: string; sha: string } };
type Pull = {
  number: number;
  head: { ref: string; sha: string; repo: Repository | null };
  base: { ref: string; repo: Repository };
};

export class GitHubApiError extends Error {
  constructor(readonly status?: number) { super('GitHub request failed'); }
}

class SnapshotConflict extends Error {}

class DestinationError extends Error {
  constructor(readonly code: 'repository-unavailable' | 'private-repository-required') { super(code); }
}

function ghApi(binary: string): Api {
  return <T>(endpoint: string, body?: object): Promise<T> => new Promise((resolve, reject) => {
    // gh api --input - keeps the approved document off process command lines and uses gh's own credentials.
    const args = ['api', '--hostname', 'github.com', '--method', body ? 'POST' : 'GET', endpoint];
    if (body) args.push('--input', '-');
    const child = execFile(binary, args, {
      encoding: 'utf8', windowsHide: true, timeout: API_TIMEOUT_MS, maxBuffer: API_RESPONSE_BYTES,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_DEBUG: '', GH_NO_UPDATE_NOTIFIER: '1' },
    }, (error, stdout, stderr) => {
      if (error) {
        const match = /\bHTTP (\d{3})\b/.exec(stderr);
        reject(new GitHubApiError(match ? Number(match[1]) : undefined));
        return;
      }
      try { resolve(JSON.parse(stdout) as T); } catch { reject(new GitHubApiError()); }
    });
    child.stdin?.on('error', () => reject(new GitHubApiError()));
    child.stdin?.end(body ? JSON.stringify(body) : undefined);
  });
}

function isInput(value: unknown): value is TeamReviewPublishInput {
  if (!value || typeof value !== 'object') return false;
  const input = value as Partial<TeamReviewPublishInput>;
  return isTeamReviewRepository(input.repository)
    && typeof input.summary === 'string' && !!input.summary.trim() && !input.summary.includes('\0')
    && Buffer.byteLength(input.summary, 'utf8') <= TEAM_REVIEW_MAX_BYTES;
}

function sha(value: string): string {
  if (typeof value !== 'string' || !COMMIT.test(value)) throw new GitHubApiError();
  return value;
}

function refCommit(ref: Reference, branch: string): string {
  if (ref.ref !== 'refs/heads/' + branch || ref.object?.type !== 'commit') throw new SnapshotConflict();
  return sha(ref.object.sha);
}

function branchPath(branch: string): string {
  return 'git/ref/heads/' + branch.split('/').map(encodeURIComponent).join('/');
}

function statusIs(error: unknown, status: number): boolean {
  return error instanceof GitHubApiError && error.status === status;
}

/** Only the ref creation publishes a branch. An interrupted tree or commit creation never changes an existing ref. */
async function ensureBranch(api: Api, base: string, branch: string, summary: string): Promise<string> {
  const path = branchPath(branch);
  try {
    return refCommit(await api<Reference>(path), branch);
  } catch (error) { if (!statusIs(error, 404)) throw error; }

  const parent = refCommit(await api<Reference>(branchPath(base)), base);
  const baseCommit = await api<{ tree: { sha: string } }>('git/commits/' + parent);
  const tree = await api<{ sha: string }>('git/trees', {
    base_tree: sha(baseCommit.tree.sha),
    tree: [{ path: FILE, mode: '100644', type: 'blob', content: summary }],
  });
  if (tree.sha === baseCommit.tree.sha) throw new SnapshotConflict();
  const commit = await api<{ sha: string }>('git/commits', {
    tree: sha(tree.sha), parents: [parent], message: 'Vibisual review ' + branch.split('/').at(-1),
  });
  try {
    return refCommit(await api<Reference>('git/refs', { ref: 'refs/heads/' + branch, sha: sha(commit.sha) }), branch);
  } catch (error) {
    if (!statusIs(error, 422) && !statusIs(error, 409)) throw error;
    return refCommit(await api<Reference>(path), branch);
  }
}

async function verifySnapshot(api: Api, commit: string, summary: string): Promise<void> {
  // A ref may have been replaced or may belong to another writer. Validate the actual one-file change and bytes.
  const info = await api<{
    sha: string; parents: unknown[];
    files?: { filename: string; sha: string; status: string }[];
  }>('commits/' + sha(commit) + '?per_page=2');
  const file = info.files?.[0];
  if (info.sha !== commit || info.parents?.length !== 1 || info.files?.length !== 1
    || file?.filename !== FILE || !['added', 'modified'].includes(file.status)) throw new SnapshotConflict();
  const blob = await api<{ encoding: string; content: string }>('git/blobs/' + sha(file.sha));
  if (blob.encoding !== 'base64' || typeof blob.content !== 'string'
    || !Buffer.from(blob.content, 'base64').equals(Buffer.from(summary, 'utf8'))) throw new SnapshotConflict();
}

async function privateRepository(request: Api, name: string, expectedId?: number): Promise<Repository> {
  let repo: Repository;
  try { repo = await request<Repository>('repos/' + name); } catch { throw new DestinationError('repository-unavailable'); }
  if (repo?.full_name?.toLowerCase() !== name.toLowerCase() || !Number.isSafeInteger(repo.id) || !repo.default_branch
    || (expectedId !== undefined && repo.id !== expectedId)) {
    throw new DestinationError('repository-unavailable');
  }
  if (repo.private !== true || repo.visibility !== 'private') throw new DestinationError('private-repository-required');
  return repo;
}

async function publish(input: TeamReviewPublishInput, request: Api): Promise<TeamReviewPublishResult> {
  const repo = await privateRepository(request, input.repository);
  const api: Api = async (path, body) => {
    if (body) await privateRepository(request, input.repository, repo.id);
    return request('repos/' + input.repository + '/' + path, body);
  };
  const digest = createHash('sha256').update(input.summary, 'utf8').digest('hex');
  const branch = 'vibisual/review/' + digest;
  if (repo.default_branch === branch) throw new SnapshotConflict();
  const owner = repo.full_name.split('/')[0]!;
  const query = new URLSearchParams({ state: 'all', head: owner + ':' + branch, per_page: '2' });
  const findPull = async (): Promise<Pull | undefined> => {
    const pulls = await api<Pull[]>('pulls?' + query.toString());
    if (!Array.isArray(pulls) || pulls.length > 1) throw new SnapshotConflict();
    return pulls[0];
  };

  let pull = await findPull();
  let verified: string | undefined;
  if (!pull) {
    verified = await ensureBranch(api, repo.default_branch, branch, input.summary);
    await verifySnapshot(api, verified, input.summary);
    // A one-file change at the tip alone cannot rule out unrelated earlier commits on an existing branch.
    const comparison = await api<{ ahead_by: number }>('compare/' + encodeURIComponent(repo.default_branch) + '...' + verified + '?per_page=1');
    if (comparison.ahead_by !== 1) throw new SnapshotConflict();
    try {
      pull = await api<Pull>('pulls', {
        head: branch, base: repo.default_branch, title: 'Vibisual review ' + digest.slice(0, 12),
        body: 'Review the captured result at [' + FILE + '](https://github.com/' + repo.full_name + '/blob/' + verified + '/' + FILE + ').',
      });
    } catch (error) {
      if (!statusIs(error, 422)) throw error;
      pull = await findPull();
      if (!pull) throw error;
    }
  }
  if (!pull || !Number.isSafeInteger(pull.number) || pull.number <= 0 || pull.head?.ref !== branch
    || pull.head.repo?.id !== repo.id || pull.base?.repo?.id !== repo.id || pull.base.ref !== repo.default_branch
    || (verified && verified !== pull.head.sha)) throw new SnapshotConflict();
  const commit = sha(pull.head.sha);
  if (!verified) {
    const commits = await api<{ sha: string }[]>('pulls/' + pull.number + '/commits?per_page=2');
    if (!Array.isArray(commits) || commits.length !== 1 || commits[0]?.sha !== commit) throw new SnapshotConflict();
    await verifySnapshot(api, commit, input.summary);
  }
  const baseUrl = 'https://github.com/' + repo.full_name;
  return {
    ok: true, repository: repo.full_name, pullNumber: pull.number, commit,
    githubUrl: baseUrl + '/pull/' + pull.number, snapshotUrl: baseUrl + '/blob/' + commit + '/' + FILE,
  };
}

export async function publishTeamReview(input: unknown, request?: Api): Promise<TeamReviewPublishResult> {
  if (!isInput(input)) return { ok: false, error: 'invalid-input' };
  try {
    if (!request) {
      const gh = resolveBinary('gh');
      if (!gh) return { ok: false, error: 'gh-unavailable' };
      request = ghApi(gh);
    }
    return await publish(input, request);
  } catch (error) {
    if (error instanceof DestinationError) return { ok: false, error: error.code };
    return { ok: false, error: error instanceof SnapshotConflict ? 'snapshot-conflict' : 'publish-failed' };
  }
}
