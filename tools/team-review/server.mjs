import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { GitHub, ReviewError } from './github.mjs';
import { parseRoom, ReviewRooms } from './rooms.mjs';

const AUTH_TIMEOUT = 10 * 60_000;
const SESSION_TIMEOUT = 8 * 60 * 60_000;
const MAX_SESSIONS = 128;
const ASSETS = new Map([
  ['/app.js', 'text/javascript'], ['/style.css', 'text/css'], ['/document.js', 'text/javascript'],
  ['/messages.js', 'text/javascript'], ['/presence.js', 'text/javascript'],
]);

export function configFromEnvironment(env = process.env) {
  const origin = new URL(env.TEAM_REVIEW_ORIGIN);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (origin.origin + '/' !== origin.href || (!local && origin.protocol !== 'https:') ||
      !['https:', 'http:'].includes(origin.protocol)) throw Error('Invalid TEAM_REVIEW_ORIGIN.');
  const allowed = new Set((env.TEAM_REVIEW_REPOS ?? '').toLowerCase().split(',').map(name => name.trim()));
  for (const name of allowed) {
    if (!/^[a-z0-9-]{1,39}\/[a-z0-9._-]{1,100}$/.test(name) || ['.', '..'].includes(name.split('/')[1])) {
      throw Error('TEAM_REVIEW_REPOS must list permitted GitHub repositories as owner/repository.');
    }
  }
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) throw Error('GitHub OAuth App credentials are required.');
  const port = Number(env.TEAM_REVIEW_PORT ?? 4973);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid TEAM_REVIEW_PORT.');
  const host = env.TEAM_REVIEW_HOST || '127.0.0.1';
  if (origin.protocol === 'http:' && !['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw Error('HTTP development origins require a loopback listener.');
  }
  return { origin: origin.origin, allowed, clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET, port, host };
}

function cookies(req) {
  return Object.fromEntries((req.headers.cookie ?? '').split(';').map(pair => pair.trim().split('=')));
}

function respond(res, status, type, content) {
  res.statusCode = status;
  res.setHeader('content-type', type + '; charset=utf-8');
  res.end(type === 'application/json' ? JSON.stringify(content) : content);
}

function redirect(res, url) {
  res.writeHead(303, { location: url });
  res.end();
}

async function jsonBody(req) {
  if (!/^application\/json(?:\s*;.*)?$/i.test(req.headers['content-type'] ?? '')) {
    throw new ReviewError(415, 'Send an application/json object.');
  }
  if (Number(req.headers['content-length']) > 2048) throw new ReviewError(413, 'Request too large.');
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 2048) throw new ReviewError(413, 'Request too large.');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* All invalid inputs have the same response. */ }
  throw new ReviewError(400, 'Invalid JSON object.');
}

function secret() { return randomBytes(32).toString('base64url'); }

export function createReviewService(config, provider = new GitHub(config), now = Date.now) {
  const sessions = new Map();
  const states = new Map();
  const rooms = new ReviewRooms(provider, sessions, now);
  const origin = new URL(config.origin);
  const secure = origin.protocol === 'https:';
  const prefix = secure ? '__Host-' : '';
  const sessionName = prefix + 'vibi-review-session';
  const stateName = prefix + 'vibi-review-state';
  const cookie = (name, value, ms) => name + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
    Math.floor(ms / 1000) + (secure ? '; Secure' : '');

  function sweep() {
    const time = now();
    for (const [key, value] of states) if (value.expires <= time) states.delete(key);
    for (const [key, value] of sessions) if (value.expires <= time) sessions.delete(key);
  }

  function requireSession(req) {
    const session = sessions.get(cookies(req)[sessionName]);
    if (!session || session.expires <= now()) throw new ReviewError(401, 'Sign in to open this review.');
    const second = Math.floor(now() / 1000);
    if (session.second !== second) { session.second = second; session.hits = 0; }
    if (++session.hits > 60) throw new ReviewError(429, 'Too many requests.');
    return session;
  }

  function safeReviewPage(next) {
    const room = typeof next === 'string' && parseRoom(next, config.allowed);
    return room && !room.api ? '/r/' + room.key : null;
  }

  async function handle(req, res) {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('content-security-policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    if (secure) res.setHeader('strict-transport-security', 'max-age=31536000');
    if (req.headers.host?.toLowerCase() !== origin.host || !req.url?.startsWith('/') || req.url.startsWith('//')) {
      throw new ReviewError(400, 'Invalid request origin.');
    }
    const url = new URL(req.url, origin);
    if (url.origin !== origin.origin) throw new ReviewError(400, 'Invalid request origin.');
    const { pathname, searchParams } = url;
    const method = req.method;
    if (method === 'POST' && req.headers.origin !== origin.origin) {
      throw new ReviewError(403, 'Invalid request origin.');
    }
    if (!['GET', 'POST'].includes(method)) throw new ReviewError(405, 'Method unavailable.');
    sweep();

    if (pathname === '/auth/login' && method === 'GET') {
      const next = safeReviewPage(searchParams.get('next'));
      if (!next) throw new ReviewError(400, 'Open a shared review link to sign in.');
      if (states.size >= MAX_SESSIONS * 2) throw new ReviewError(429, 'Too many sign-in attempts. Try later.');
      states.delete(cookies(req)[stateName]);
      const state = secret();
      const verifier = secret();
      states.set(state, { next, verifier, expires: now() + AUTH_TIMEOUT });
      res.setHeader('set-cookie', cookie(stateName, state, AUTH_TIMEOUT));
      return redirect(res, provider.authorizeUrl(state, verifier));
    }
    if (pathname === '/auth/callback' && method === 'GET') {
      const state = searchParams.get('state');
      const jar = cookies(req);
      const login = states.get(state);
      if (!login || jar[stateName] !== state) throw new ReviewError(401, 'Sign-in expired. Reopen the shared review link.');
      states.delete(state);
      res.setHeader('set-cookie', cookie(stateName, '', 0));
      const code = searchParams.get('code');
      if (!code || code.length > 256 || searchParams.has('error')) throw new ReviewError(401, 'GitHub sign-in was cancelled. Reopen the shared review link to retry.');
      const account = await provider.signIn(code, login.verifier);
      sweep();
      sessions.delete(jar[sessionName]);
      if (sessions.size >= MAX_SESSIONS) throw new ReviewError(503, 'Session capacity reached.');
      const key = secret();
      sessions.set(key, { ...account, key, expires: now() + SESSION_TIMEOUT, grants: new Map(), checks: new Map() });
      res.setHeader('set-cookie', [cookie(sessionName, key, SESSION_TIMEOUT), cookie(stateName, '', 0)]);
      return redirect(res, login.next);
    }
    if (pathname === '/auth/logout' && method === 'POST') {
      sessions.delete(cookies(req)[sessionName]);
      res.setHeader('set-cookie', cookie(sessionName, '', 0));
      return respond(res, 200, 'application/json', { ok: true });
    }
    const room = parseRoom(pathname, config.allowed);
    if (method === 'GET' && (ASSETS.has(pathname) || room && !room.api)) {
      const file = room ? '/index.html' : pathname;
      const body = await readFile(new URL('./public' + file, import.meta.url));
      return respond(res, 200, ASSETS.get(pathname) ?? 'text/html', body);
    }
    if (!room?.api) throw new ReviewError(404, 'Review unavailable.');
    const session = requireSession(req);
    let data;
    if (!room.action && method === 'GET') data = await rooms.read(session, room);
    else if (room.action === 'approve' && method === 'POST') {
      const input = await jsonBody(req);
      if (Object.keys(input).length) throw new ReviewError(400, 'Approval takes an empty JSON object.');
      data = await rooms.approve(session, room);
    } else if (room.action === 'presence') {
      data = await rooms.presence(session, room, method === 'POST' ? await jsonBody(req) : undefined);
    } else throw new ReviewError(405, 'Method unavailable.');
    respond(res, 200, 'application/json', data);
  }

  const server = createServer({ requestTimeout: 10_000, headersTimeout: 8_000, maxHeaderSize: 8192 }, (req, res) => {
    handle(req, res).catch(error => {
      if (res.destroyed || res.headersSent) { res.end(); return; }
      const status = error instanceof ReviewError ? error.status : 500;
      const message = error instanceof ReviewError ? error.message : 'Review service unavailable.';
      if (status === 401 && req.url?.startsWith('/api/')) {
        sessions.delete(cookies(req)[sessionName]);
        res.setHeader('set-cookie', cookie(sessionName, '', 0));
      }
      const api = req.url?.startsWith('/api/') || req.method === 'POST';
      respond(res, status, api ? 'application/json' : 'text/plain', api ? { error: message } : message);
    });
  });
  const timer = setInterval(sweep, 60_000);
  timer.unref();
  server.once('close', () => { clearInterval(timer); sessions.clear(); states.clear(); });
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const config = configFromEnvironment();
    const server = createReviewService(config);
    server.on('error', error => { console.error('Review service failed:', error.code ?? 'startup'); process.exitCode = 1; });
    server.listen(config.port, config.host, () => console.log('Team review service ready at ' + config.origin));
  } catch (error) {
    console.error('Review service configuration error:', error.message);
    process.exitCode = 1;
  }
}
