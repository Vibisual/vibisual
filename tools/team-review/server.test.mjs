import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import test from 'node:test';
import { GitHub, ReviewError } from './github.mjs';
import { parseRoom, ReviewRooms } from './rooms.mjs';
import { configFromEnvironment, createReviewService } from './server.mjs';

const repo = 'acme/reviews';
const sha = 'a'.repeat(40);
const path = '/r/' + repo + '/9/' + sha;
const markdown = '# Review\n';
const digest = createHash('sha256').update(markdown).digest('hex');
const config = configFromEnvironment({
  TEAM_REVIEW_ORIGIN: 'https://reviews.example.org', TEAM_REVIEW_REPOS: repo,
  GITHUB_CLIENT_ID: 'testing', GITHUB_CLIENT_SECRET: 'test-only',
});
const room = parseRoom(path, config.allowed);
function session(id) {
  return { viewer: { id, login: 'member-' + id }, token: 'test-' + id, key: id, expires: 100_000, grants: new Map(), checks: new Map() };
}

function fixture() {
  const repoInfo = { id: 7, full_name: repo, private: true, visibility: 'private', permissions: { pull: true, push: true, admin: false } };
  const pr = {
    state: 'open', draft: false, user: { id: 2 }, changed_files: 1, head: { ref: 'vibisual/review/' + digest, sha, repo: { id: 7 } },
    base: { sha: 'c'.repeat(40), repo: { id: 7 } },
  };
  const file = { type: 'file', encoding: 'base64', content: Buffer.from(markdown).toString('base64'), size: Buffer.byteLength(markdown) };
  const reviews = [];
  const revoked = new Set();
  const actor = { id: 1, login: 'member-1' };
  const draftComments = [];
  const calls = [];
  const provider = new GitHub(config, async (url, opts) => {
    const { pathname } = new URL(url);
    calls.push({ pathname, opts });
    let data;
    if (pathname === '/user') data = actor;
    else if (pathname === '/repos/' + repo) {
      if (revoked.has(opts.headers.authorization)) return Response.json({}, { status: 404 });
      data = repoInfo;
    }
    else if (pathname.endsWith('/pulls/9')) data = pr;
    else if (pathname.endsWith('/pulls/9/files')) data = [{ filename: 'review.md', status: 'added' }];
    else if (pathname.endsWith('/contents/review.md')) data = file;
    else if (pathname.endsWith('/reviews') && opts.method === 'GET') data = reviews;
    else if (pathname.endsWith('/reviews') && opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      assert.equal(body.commit_id, sha);
      assert.equal(body.event, undefined);
      assert.equal(body.comments, undefined);
      reviews.push({ id: 100 + reviews.length, state: 'PENDING', user: { ...actor }, commit_id: body.commit_id, body: body.body });
      data = reviews.at(-1);
    } else if (pathname.endsWith('/comments')) data = draftComments;
    else if (pathname.endsWith('/events') && opts.method === 'POST') {
      const reviewId = Number(pathname.split('/').at(-2));
      const draft = reviews.find(r => r.id === reviewId);
      assert.equal(draft.state, 'PENDING');
      const body = JSON.parse(opts.body);
      assert.equal(body.event, 'APPROVE');
      Object.assign(draft, { state: 'APPROVED', body: body.body, submitted_at: '2026-01-01T00:00:00Z' });
      data = draft;
    } else assert.fail('Unexpected GitHub endpoint: ' + pathname);
    return Response.json(data);
  });
  let time = 100;
  const members = [session('1'), session('2')];
  const sessions = new Map(members.map(s => [s.key, s]));
  const rooms = new ReviewRooms(provider, sessions, () => time);
  return { repoInfo, pr, file, reviews, actor, draftComments, revoked, calls, provider, rooms, members, tick: ms => { time += ms; } };
}

test('room enforces allowlist, private repository, same-repository pull, exact head and content digest', async () => {
  const { rooms, members: [alice], repoInfo, pr, file } = fixture();
  assert.equal(parseRoom(path.replace(repo, 'acme/source'), config.allowed), null);
  assert.equal((await rooms.read(alice, room)).markdown, markdown);
  repoInfo.visibility = 'internal';
  await assert.rejects(rooms.read(alice, room), { status: 404 });
  repoInfo.visibility = 'private';
  repoInfo.private = false;
  await assert.rejects(rooms.read(alice, room), { status: 404 });
  repoInfo.private = true;
  repoInfo.permissions.pull = false;
  await assert.rejects(rooms.read(alice, room), { status: 404 });
  repoInfo.permissions.pull = true;
  pr.head.repo.id = 8;
  await assert.rejects(rooms.read(alice, room), { status: 404 });
  pr.head.repo.id = 7;
  pr.head.ref = 'feature/fix';
  await assert.rejects(rooms.read(alice, room), { status: 404 });
  pr.head.ref = 'vibisual/review/' + digest;
  pr.head.sha = 'b'.repeat(40);
  await assert.rejects(rooms.approve(alice, room), { status: 409 });
  pr.head.sha = sha;
  pr.changed_files = 2;
  await assert.rejects(rooms.approve(alice, room), { status: 409 });
  pr.changed_files = 1;
  file.content = Buffer.alloc(file.size).toString('base64');
  await assert.rejects(rooms.approve(alice, room), { status: 409 });
});

test('only an eligible reviewer may approve the pinned SHA, duplicate writes coalesce', async () => {
  const { rooms, members: [alice, author], repoInfo, pr, reviews, calls } = fixture();
  await assert.rejects(rooms.approve(author, room), { status: 403 });
  repoInfo.permissions.push = false;
  await assert.rejects(rooms.approve(alice, room), { status: 403 });
  repoInfo.permissions.push = true;
  pr.state = 'closed';
  await assert.rejects(rooms.approve(alice, room), { status: 403 });
  pr.state = 'open';
  await Promise.all([rooms.approve(alice, room), rooms.approve(alice, room)]);
  await rooms.approve(alice, room);
  assert.equal((await rooms.read(alice, room)).canApprove, false);
  const result = await rooms.read(author, room);
  assert.equal(result.decisions[0].actorId, '1');
  assert.equal(result.decisions[0].commit, sha);
  assert.equal(result.canApprove, false);
  assert.equal(result.canManageAccess, false);
  assert.equal(calls.filter(call => call.opts.method === 'POST').length, 2);
  reviews[0].state = 'DISMISSED';
  await rooms.approve(alice, room);
  assert.equal(calls.filter(call => call.opts.method === 'POST').length, 4);
});

test('signed attribution preserves the authenticated approval-time name after membership and login changes', async () => {
  const { rooms, members: [alice, colleague], actor, reviews, provider, revoked } = fixture();
  actor.login = 'at-approval';
  await rooms.approve(alice, room);
  const original = reviews[0];
  assert.ok(original.body.includes('@at-approval'));
  original.user.login = 'after-rename';
  revoked.add('Bearer ' + alice.token);
  await assert.rejects(rooms.read(alice, room), { status: 404 });
  const history = async () => (await rooms.read(colleague, room)).decisions;
  const [decision] = await history();
  assert.deepEqual([decision.actorId, decision.login], ['1', 'at-approval']);
  const rotated = new GitHub({ ...config, clientSecret: 'new-key' });
  assert.equal(rotated.reviewLogin(original, room), 'after-rename');
  assert.equal(provider.reviewLogin(original, { ...room, key: room.key + '-other-pull' }), 'after-rename');
  const signed = original.body;
  original.body = signed.replace('@at-approval', '@invented');
  assert.equal((await history())[0].login, 'after-rename');
  original.body = signed;
  reviews.push({ ...original, id: 101 });
  assert.equal((await history())[1].login, 'after-rename');
  original.user = { id: 3, login: 'other-author' };
  assert.equal((await history())[0].login, 'other-author');
  original.user = null;
  const [deleted] = await history();
  assert.deepEqual([deleted.actorId, deleted.login], [null, null]);
});

test('an interrupted approval resumes its own draft and leaves native drafts and comments untouched', async () => {
  const { rooms, members: [alice], reviews, draftComments, provider, calls } = fixture();
  const attempts = () => calls.filter(call => call.opts.method === 'POST');
  reviews.push({ id: 20, state: 'PENDING', user: { id: 1 }, commit_id: 'b'.repeat(40), body: 'Native review' });
  await assert.rejects(rooms.approve(alice, room), { status: 422 });
  assert.equal(attempts().length, 0);
  reviews.length = 0;
  const submit = provider.approve.bind(provider);
  provider.approve = async () => { throw new ReviewError(503, 'Interrupted'); };
  await assert.rejects(rooms.approve(alice, room), { status: 503 });
  assert.equal(attempts().length, 1);
  assert.equal(reviews[0].state, 'PENDING');
  provider.approve = submit;
  draftComments.push({ id: 5 });
  await assert.rejects(rooms.approve(alice, room), { status: 422 });
  assert.equal(attempts().length, 1);
  draftComments.length = 0;
  await rooms.approve(alice, room);
  assert.deepEqual(attempts().map(call => call.pathname), [room.pullPath + '/reviews', room.pullPath + '/reviews/100/events']);
  assert.equal(reviews[0].state, 'APPROVED');
});

test('incomplete evidence is readable and cannot carry a team approval', async () => {
  const { rooms, members: [member], pr, file, reviews } = fixture();
  const text = '<!-- vibisual-review: evidence-only -->\n# Evidence';
  file.content = Buffer.from(text).toString('base64');
  file.size = text.length;
  pr.head.ref = 'vibisual/review/' + createHash('sha256').update(text).digest('hex');
  reviews.push({ id: 101, user: { id: 1 }, state: 'APPROVED', commit_id: sha, submitted_at: '2026-01-01T00:00:00Z' });
  const read = await rooms.read(member, room);
  assert.equal(read.markdown, text);
  assert.equal(read.canApprove, false);
  assert.deepEqual(read.decisions, []);
  await assert.rejects(rooms.approve(member, room), { status: 403 });
});

test('presence is scoped and expiring, membership failure closes reads and writes', async () => {
  const { rooms, members: [one, two], provider, tick, calls } = fixture();
  const point = { activity: 'inspect', anchor: 'summary-1', x: 0.2, y: 0.4 };
  await rooms.presence(one, room, point);
  assert.equal((await rooms.presence(two, room)).participants[0].login, one.viewer.login);
  const callsBefore = calls.length;
  await rooms.presence(one, room, point);
  assert.equal(callsBefore, calls.length);
  await assert.rejects(rooms.presence(one, room, { ...point, login: 'someone-else' }), { status: 400 });
  await assert.rejects(rooms.presence(one, room, { ...point, x: -1 }), { status: 400 });
  await rooms.presence(one, room, { ...point, x: null, y: null });
  const authorize = provider.authorize.bind(provider);
  provider.authorize = (s, r) => {
    if (s === one) throw new ReviewError(404, 'Revoked');
    return authorize(s, r);
  };
  tick(15_001);
  assert.deepEqual((await rooms.presence(two, room)).participants, []);
  await assert.rejects(rooms.presence(one, room, point), { status: 404 });
  await assert.rejects(rooms.read(one, room), { status: 404 });
});

test('presence renewal keeps a live pointer and checks only authorization metadata for a known version', async () => {
  const { rooms, members: [one, two], provider, pr, tick, calls } = fixture();
  const point = { activity: 'inspect', anchor: 'check-3', x: 0.3, y: 0.4 };
  await rooms.presence(one, room, point);
  await rooms.presence(two, room);
  const previousCalls = calls.length;
  tick(10_001);
  const authorize = provider.authorize.bind(provider);
  let release;
  const delay = new Promise(resolve => { release = resolve; });
  provider.authorize = async (s, r) => {
    if (s === one) await delay;
    return authorize(s, r);
  };
  const renewing = rooms.presence(one, room, point);
  const during = await rooms.presence(two, room);
  assert.equal(during.participants[0].id, '1');
  release();
  await renewing;
  assert.equal(calls.length - previousCalls, 4);
  assert.ok(calls.slice(previousCalls).every(call => !/contents|\/files/.test(call.pathname)));
  const beforeRebase = calls.length;
  pr.base.sha = 'd'.repeat(40);
  tick(10_001);
  await rooms.presence(one, room, point);
  assert.ok(calls.slice(beforeRebase).some(call => call.pathname.endsWith('/files')));
  assert.ok(!calls.slice(beforeRebase).some(call => call.pathname.includes('/contents/')));
});

function request(server, path, options = {}) {
  const req = Readable.from(options.body ? [Buffer.from(options.body)] : []);
  req.url = path;
  req.method = options.method ?? 'GET';
  req.headers = { host: new URL(config.origin).host, ...options.headers };
  return new Promise(resolve => {
    const res = {
      statusCode: 200, headers: {},
      setHeader(key, value) { this.headers[key] = value; },
      writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers); },
      end(body) { resolve({ status: this.statusCode, headers: this.headers, body }); },
    };
    server.emit('request', req, res);
  });
}

test('OAuth state binds the browser, enforces a local return path, and logout invalidates the session', async t => {
  const { provider } = fixture();
  const signInCalls = [];
  provider.signIn = async (code, verifier) => {
    signInCalls.push({ code, verifier });
    return { token: 'test-1', viewer: { id: '1', login: 'member-1' } };
  };
  const server = createReviewService(config, provider, () => 500);
  t.after(() => server.emit('close'));
  assert.equal((await request(server, '/auth/login?next=//other.example')).status, 400);
  assert.equal((await request(server, '/api' + path)).status, 401);
  const login = await request(server, '/auth/login?next=' + encodeURIComponent(path));
  const auth = new URL(login.headers.location);
  const stateCookie = login.headers['set-cookie'].split(';')[0];
  assert.equal(auth.origin, 'https://github.com');
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  const callback = '/auth/callback?code=sample&state=' + auth.searchParams.get('state');
  assert.equal((await request(server, callback)).status, 401);
  const signed = await request(server, callback, { headers: { cookie: stateCookie } });
  assert.equal(signed.headers.location, path);
  assert.equal(createHash('sha256').update(signInCalls[0].verifier).digest('base64url'), auth.searchParams.get('code_challenge'));
  assert.equal((await request(server, callback, { headers: { cookie: stateCookie } })).status, 401);
  assert.match(signed.headers['set-cookie'][0], /HttpOnly.*Secure/);
  const cookie = signed.headers['set-cookie'][0].split(';')[0];
  const headers = { cookie, origin: config.origin, 'content-type': 'application/json' };
  const result = await request(server, '/api' + path, { headers });
  assert.equal(result.status, 200);
  assert.equal(result.headers['cache-control'], 'no-store');
  assert.equal(JSON.parse(result.body).viewer.id, '1');
  assert.equal((await request(server, '/api' + path + '/approve', { method: 'POST', body: '{}', headers: { ...headers, origin: 'https://other.org' } })).status, 403);
  assert.equal((await request(server, '/api' + path + '/presence', { method: 'POST', body: '[1]', headers })).status, 400);
  assert.equal((await request(server, '/auth/logout', { method: 'POST', headers })).status, 200);
  assert.equal((await request(server, '/api' + path, { headers })).status, 401);
});
