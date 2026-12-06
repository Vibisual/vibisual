import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const API = 'https://api.github.com';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const BRANCH = /^vibisual\/review\/([a-f0-9]{64})$/;
const MAX_DOCUMENT_BYTES = 256 * 1024;
const PAGE_SIZE = 50;
const MAX_REVIEW_PAGES = 20;
const SIGNED_APPROVAL = /^Vibisual approval · GitHub ID (\d+) · @([a-zA-Z0-9_-]{1,100})\r?\n<!-- vibisual-actor-v1:([a-f0-9]{64}) -->$/;

export class ReviewError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJson(response) {
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body ?? []) {
    length += chunk.length;
    if (length > 4 * 1024 * 1024) throw new ReviewError(502, 'GitHub response is too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export class GitHub {
  constructor(config, request = fetch) {
    this.config = config;
    this.request = request;
  }

  signature(purpose, room, fields) {
    return createHmac('sha256', this.config.clientSecret)
      .update(JSON.stringify(['vibisual:github-review:v1', purpose, room.key, ...fields])).digest('hex');
  }

  draftMarker(session, room) {
    return '<!-- vibisual-approval-draft-v1:' + this.signature('draft', room, [session.viewer.id]) + ' -->';
  }

  reviewLogin(review, room) {
    const fallback = review.user?.login ?? null;
    if (!Number.isSafeInteger(review.user?.id) || !Number.isSafeInteger(review.id) || typeof review.body !== 'string') return fallback;
    const signed = SIGNED_APPROVAL.exec(review.body);
    if (!signed || signed[1] !== String(review.user.id)) return fallback;
    const expected = this.signature('approval', room, [review.id, signed[1], signed[2]]);
    return timingSafeEqual(Buffer.from(expected), Buffer.from(signed[3])) ? signed[2] : fallback;
  }

  async json(url, options) {
    try {
      const response = await this.request(url, {
        ...options, redirect: 'error', signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0' ||
            response.headers.has('retry-after')) throw new ReviewError(503, 'GitHub rate limit reached. Try again later.');
        if (response.status === 401) throw new ReviewError(401, 'Sign in again.');
        if (response.status === 403 || response.status === 404) throw new ReviewError(404, 'Review unavailable.');
        if (response.status === 422) throw new ReviewError(422, 'GitHub could not accept the review.');
        throw new ReviewError(502, 'GitHub is unavailable.');
      }
      return await readJson(response);
    } catch (error) {
      if (error instanceof ReviewError) throw error;
      throw new ReviewError(502, 'GitHub is unavailable.');
    }
  }

  api(token, path, body) {
    return this.json(API + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'user-agent': 'Vibisual-Team-Review',
        'x-github-api-version': '2022-11-28',
        authorization: 'Bearer ' + token,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  authorizeUrl(state, verifier) {
    const url = new URL('https://github.com/login/oauth/authorize');
    url.search = new URLSearchParams({
      client_id: this.config.clientId, scope: 'repo', state,
      redirect_uri: this.config.origin + '/auth/callback',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    }).toString();
    return url.href;
  }

  async signIn(code, verifier) {
    const data = await this.json(TOKEN_URL, {
      method: 'POST',
      headers: { accept: 'application/json' },
      body: new URLSearchParams({
        client_id: this.config.clientId, client_secret: this.config.clientSecret,
        redirect_uri: this.config.origin + '/auth/callback', code, code_verifier: verifier,
      }),
    });
    if (!data?.access_token || data.token_type?.toLowerCase() !== 'bearer') {
      throw new ReviewError(401, 'GitHub sign-in was not completed.');
    }
    return { token: data.access_token, viewer: await this.account(data.access_token) };
  }

  async account(token) {
    const user = await this.api(token, '/user');
    if (!Number.isSafeInteger(user.id) || user.id <= 0 || typeof user.login !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,100}$/.test(user.login)) throw new ReviewError(401, 'GitHub identity unavailable.');
    return { id: String(user.id), login: user.login };
  }

  async authorize(session, room) {
    const repo = await this.api(session.token, room.repoPath);
    if (!Number.isSafeInteger(repo.id) || repo.private !== true || repo.visibility !== 'private' ||
        repo.full_name?.toLowerCase() !== room.repo || repo.permissions?.pull !== true) {
      throw new ReviewError(404, 'Review unavailable.');
    }
    const pull = await this.api(session.token, room.pullPath);
    const match = BRANCH.exec(pull.head?.ref);
    if (!match || pull.base?.repo?.id !== repo.id || pull.head?.repo?.id !== repo.id) {
      throw new ReviewError(404, 'Review unavailable.');
    }
    if (pull.head.sha !== room.sha) throw new ReviewError(409, 'This pull request has changed version.');
    // A native approval covers the entire PR. Only the displayed snapshot may be in its diff.
    if (pull.changed_files !== 1 || !/^[0-9a-f]{40}$/.test(pull.base.sha)) {
      throw new ReviewError(409, 'The pull request contains other changes.');
    }
    return {
      digest: match[1], baseSha: pull.base.sha,
      canManageAccess: repo.permissions.admin === true,
      canApprove: repo.permissions.push === true && pull.state === 'open' && pull.draft === false &&
        Number.isSafeInteger(pull.user?.id) && String(pull.user.id) !== session.viewer.id,
    };
  }

  async verifyFiles(session, room) {
    const files = await this.api(session.token, room.pullPath + '/files?per_page=2');
    if (!Array.isArray(files) || files.length !== 1 || files[0].filename !== 'review.md' ||
        !['added', 'modified'].includes(files[0].status)) {
      throw new ReviewError(409, 'The pull request does not contain a single review document.');
    }
  }

  async document(session, room, digest) {
    const file = await this.api(session.token, room.repoPath + '/contents/review.md?ref=' + room.sha);
    if (file.type !== 'file' || file.encoding !== 'base64' || typeof file.content !== 'string' ||
        !Number.isSafeInteger(file.size) || file.size > MAX_DOCUMENT_BYTES) {
      throw new ReviewError(422, 'Invalid review document.');
    }
    const bytes = Buffer.from(file.content, 'base64');
    if (bytes.length !== file.size || createHash('sha256').update(bytes).digest('hex') !== digest) {
      throw new ReviewError(409, 'The published review no longer matches its version.');
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new ReviewError(422, 'Invalid review document encoding.');
    }
  }

  async reviewHistory(session, room) {
    const decisions = [];
    let draftId;
    let hasOtherDraft = false;
    for (let page = 1; page <= MAX_REVIEW_PAGES; page++) {
      const reviews = await this.api(session.token, room.pullPath + '/reviews?per_page=' + PAGE_SIZE + '&page=' + page);
      if (!Array.isArray(reviews)) throw new ReviewError(502, 'Invalid GitHub review history.');
      for (const review of reviews) {
        if (review.state === 'PENDING' && String(review.user?.id) === session.viewer.id) {
          if (review.commit_id === room.sha && Number.isSafeInteger(review.id) && review.body === this.draftMarker(session, room)) {
            draftId = review.id;
          } else {
            hasOtherDraft = true;
          }
        }
        if (review.commit_id !== room.sha) continue;
        if (!review.submitted_at) continue;
        if (!['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state)) continue;
        decisions.push({
          id: String(review.id), actorId: review.user?.id == null ? null : String(review.user.id),
          login: this.reviewLogin(review, room), state: review.state, at: review.submitted_at, commit: review.commit_id,
        });
      }
      if (reviews.length < PAGE_SIZE) return { decisions, draftId, hasOtherDraft };
    }
    throw new ReviewError(422, 'Review history exceeds the supported size.');
  }

  async createDraft(session, room) {
    const marker = this.draftMarker(session, room);
    const draft = await this.api(session.token, room.pullPath + '/reviews', { commit_id: room.sha, body: marker });
    if (!Number.isSafeInteger(draft.id) || draft.state !== 'PENDING' || draft.commit_id !== room.sha ||
        String(draft.user?.id) !== session.viewer.id || draft.body !== marker) {
      throw new ReviewError(502, 'GitHub did not return the expected draft review.');
    }
    return draft.id;
  }

  async approve(session, room, reviewId, account) {
    const path = room.pullPath + '/reviews/' + reviewId;
    const comments = await this.api(session.token, path + '/comments?per_page=1');
    if (!Array.isArray(comments) || comments.length) {
      throw new ReviewError(422, 'Complete the pending review with comments on GitHub.');
    }
    const signature = this.signature('approval', room, [reviewId, account.id, account.login]);
    const body = 'Vibisual approval · GitHub ID ' + account.id + ' · @' + account.login +
      '\n<!-- vibisual-actor-v1:' + signature + ' -->';
    return this.api(session.token, path + '/events', { event: 'APPROVE', body });
  }
}
