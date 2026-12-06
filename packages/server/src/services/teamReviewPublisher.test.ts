import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { TEAM_REVIEW_MAX_BYTES } from '@vibisual/shared';
import { GitHubApiError, publishTeamReview } from './teamReviewPublisher.js';

const input = { repository: 'acme/team', summary: '## 검수\n\n- 변경한 파일과 검사 결과입니다.\n' };
const digest = createHash('sha256').update(input.summary).digest('hex');
const branch = 'vibisual/review/' + digest;
const base = '1'.repeat(40);
const tree = '2'.repeat(40);
const blob = '3'.repeat(40);
const tip = '4'.repeat(40);

class GitHubFixture {
  readonly repo = { id: 7, full_name: 'Acme/Team', default_branch: 'main', private: true, visibility: 'private' };
  calls: { path: string; body?: object }[] = [];
  branchExists = false;
  pullExists = false;
  failCreatePull = false;
  ahead = 1;
  pullCommits = [tip];
  privateReadsRemaining = Infinity;
  unchanged = false;
  snapshot = input.summary;
  headRepoId = this.repo.id;

  get pull() {
    return {
      number: 10, head: { ref: branch, sha: tip, repo: { ...this.repo, id: this.headRepoId } },
      base: { ref: 'main', repo: this.repo },
    };
  }

  request = async <T>(endpoint: string, body?: object): Promise<T> => {
    expect(endpoint === 'repos/acme/team' || endpoint.startsWith('repos/acme/team/')).toBe(true);
    const path = endpoint.slice('repos/acme/team/'.length);
    this.calls.push({ path, body });
    const respond = (value: unknown) => value as T;
    const reference = (name: string, commit: string) => ({ ref: 'refs/heads/' + name, object: { type: 'commit', sha: commit } });
    if (!body) {
      if (!path) {
        if (this.privateReadsRemaining-- <= 0) return respond({ ...this.repo, visibility: 'public', private: false });
        return respond(this.repo);
      }
      if (path.startsWith('pulls?')) {
        const query = new URLSearchParams(path.slice('pulls?'.length));
        expect(query.get('state')).toBe('all');
        expect(query.get('head')).toBe('Acme:' + branch);
        return respond(this.pullExists ? [this.pull] : []);
      }
      if (path === 'git/ref/heads/main') return respond(reference('main', base));
      if (path === 'git/commits/' + base) return respond({ tree: { sha: tree } });
      if (path === 'git/ref/heads/' + branch) {
        if (!this.branchExists) throw new GitHubApiError(404);
        return respond(reference(branch, tip));
      }
      if (path === 'commits/' + tip + '?per_page=2') {
        return respond({ sha: tip, parents: [{ sha: base }], files: [{ filename: 'review.md', sha: blob, status: 'added' }] });
      }
      if (path === 'git/blobs/' + blob) return respond({ encoding: 'base64', content: Buffer.from(this.snapshot).toString('base64') });
      if (path === 'compare/main...' + tip + '?per_page=1') return respond({ ahead_by: this.ahead });
      if (path === 'pulls/10/commits?per_page=2') return respond(this.pullCommits.map(commit => ({ sha: commit })));
    } else {
      if (path === 'git/trees') {
        expect(body).toEqual({ base_tree: tree, tree: [{ path: 'review.md', mode: '100644', type: 'blob', content: input.summary }] });
        return respond({ sha: this.unchanged ? tree : '5'.repeat(40) });
      }
      if (path === 'git/commits') {
        expect(body).toMatchObject({ parents: [base], tree: '5'.repeat(40) });
        return respond({ sha: tip });
      }
      if (path === 'git/refs') {
        expect(body).toEqual({ ref: 'refs/heads/' + branch, sha: tip });
        if (this.branchExists) throw new GitHubApiError(422);
        this.branchExists = true;
        return respond(reference(branch, tip));
      }
      if (path === 'pulls') {
        expect(body).toMatchObject({ head: branch, base: 'main' });
        if (this.failCreatePull) throw new GitHubApiError(503);
        if (this.pullExists) throw new GitHubApiError(422);
        this.pullExists = true;
        return respond(this.pull);
      }
    }
    throw new Error('Unexpected API request: ' + path);
  };
}

describe('private team review publication', () => {
  it('publishes the exact preview in a dedicated PR and reuses its immutable commit after the head branch is removed', async () => {
    const github = new GitHubFixture();
    const result = await publishTeamReview(input, github.request);
    expect(result).toEqual({
      ok: true, repository: 'Acme/Team', pullNumber: 10, commit: tip,
      githubUrl: 'https://github.com/Acme/Team/pull/10', snapshotUrl: 'https://github.com/Acme/Team/blob/' + tip + '/review.md',
    });
    github.branchExists = false;
    github.calls = [];
    expect(await publishTeamReview(input, github.request)).toEqual(result);
    expect(github.calls.filter(call => call.body)).toEqual([]);
  });

  it('recovers if a branch was published before a temporary PR creation failure', async () => {
    const github = new GitHubFixture();
    github.failCreatePull = true;
    expect(await publishTeamReview(input, github.request)).toEqual({ ok: false, error: 'publish-failed' });
    expect(github.branchExists).toBe(true);
    github.failCreatePull = false;
    github.calls = [];
    expect(await publishTeamReview(input, github.request)).toMatchObject({ ok: true, pullNumber: 10 });
    expect(github.calls.filter(call => call.body).map(call => call.path)).toEqual(['pulls']);
  });

  it('rechecks the winning ref and PR when two machines publish concurrently', async () => {
    const github = new GitHubFixture();
    const first = publishTeamReview(input, github.request);
    const second = publishTeamReview(input, github.request);
    const results = await Promise.all([first, second]);
    expect(results[0]).toMatchObject({ ok: true });
    expect(results[0]).toEqual(results[1]);
    expect(github.calls.filter(call => call.path === 'git/refs')).toHaveLength(2);
  });

  it.each(['public', 'internal'])('rejects %s visibility before upload', async visibility => {
    const github = new GitHubFixture();
    github.repo.visibility = visibility;
    expect(await publishTeamReview(input, github.request)).toEqual({ ok: false, error: 'private-repository-required' });
    expect(github.calls).toHaveLength(1);
  });

  it('does not create a branch or PR when the default branch already contains the same document', async () => {
    const github = new GitHubFixture();
    github.unchanged = true;
    expect(await publishTeamReview(input, github.request)).toEqual({ ok: false, error: 'snapshot-conflict' });
    expect(github.calls.filter(call => call.body).map(call => call.path)).toEqual(['git/trees']);
  });

  it('rechecks repository visibility before sending the private preview bytes', async () => {
    const github = new GitHubFixture();
    github.privateReadsRemaining = 1;
    expect(await publishTeamReview(input, github.request)).toEqual({ ok: false, error: 'private-repository-required' });
    expect(github.calls.filter(call => call.body)).toEqual([]);
  });

  it('rejects a renamed destination, a mismatched blob, unrelated earlier commits or a foreign PR', async () => {
    const renamed = new GitHubFixture();
    renamed.repo.full_name = 'other/team';
    expect(await publishTeamReview(input, renamed.request)).toEqual({ ok: false, error: 'repository-unavailable' });
    for (const mode of ['blob', 'commit', 'extra-commit', 'fork']) {
      const github = new GitHubFixture();
      github.branchExists = true;
      if (mode === 'blob') github.snapshot += 'Changed';
      if (mode === 'commit') github.ahead = 2;
      if (mode === 'extra-commit') { github.pullExists = true; github.pullCommits.unshift(base); }
      if (mode === 'fork') { github.pullExists = true; github.headRepoId = 8; }
      expect(await publishTeamReview(input, github.request)).toEqual({ ok: false, error: 'snapshot-conflict' });
      expect(github.calls.some(call => call.body)).toBe(false);
    }
  });

  it.each([
    { repository: 'https://other.host/owner/name', summary: 'a' },
    { repository: 'acme/..', summary: 'a' },
    { ...input, summary: '' },
    { ...input, summary: '한'.repeat(Math.ceil(TEAM_REVIEW_MAX_BYTES / 3)) },
  ])('rejects malformed repository paths or oversized UTF-8 payloads locally', async value => {
    const github = new GitHubFixture();
    expect(await publishTeamReview(value, github.request)).toEqual({ ok: false, error: 'invalid-input' });
    expect(github.calls).toEqual([]);
  });
});
