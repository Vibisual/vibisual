import { createHash } from 'node:crypto';
import { ReviewError } from './github.mjs';

const AUTH_LEASE_MS = 15_000;
const RENEW_BEFORE_MS = 5_000;
const PRESENCE_TTL_MS = 20_000;
const MAX_ROOMS_PER_SESSION = 16;
const EVIDENCE_ONLY = '<!-- vibisual-review: evidence-only -->\n';
const COLORS = [
  '#0072b2', '#bb4800', '#008369', '#9d4983', '#6242aa', '#936400',
  '#b72c51', '#2b7080', '#626b20', '#555ab0', '#9c4646', '#40673b',
];

export function parseRoom(path, allowed) {
  const match = /^\/(api\/)?r\/([a-z\d-]{1,39})\/([a-z\d_.-]{1,100})\/([1-9]\d{0,9})\/([a-f\d]{40})(?:\/(approve|presence))?$/i.exec(path);
  if (!match || ['.', '..'].includes(match[3]) || (!match[1] && match[6])) return null;
  const repo = (match[2] + '/' + match[3]).toLowerCase();
  if (!allowed.has(repo)) return null;
  const number = match[4];
  const sha = match[5].toLowerCase();
  const repoPath = '/repos/' + repo;
  return {
    repo, sha, repoPath, pullPath: repoPath + '/pulls/' + number,
    key: repo + '/' + number + '/' + sha, api: Boolean(match[1]), action: match[6] ?? '',
  };
}

function cursor(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !['activity', 'anchor', 'x', 'y'].includes(key)) ||
      !['view', 'inspect'].includes(input.activity)) {
    throw new ReviewError(400, 'Invalid presence update.');
  }
  const { activity, anchor, x, y } = input;
  if (anchor === null && x === null && y === null) return { activity, anchor, x, y };
  if (typeof anchor !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(anchor) ||
      (!(x === null && y === null) && ![x, y].every(n => Number.isFinite(n) && n >= 0 && n <= 1))) {
    throw new ReviewError(400, 'Invalid cursor position.');
  }
  return { activity, anchor, x, y };
}

export class ReviewRooms {
  constructor(provider, sessions, now = Date.now) {
    this.provider = provider;
    this.sessions = sessions;
    this.now = now;
    this.approvals = new Map();
  }

  color(session, room, preferred) {
    const used = new Set();
    const now = this.now();
    for (const other of this.sessions.values()) {
      const grant = other.grants.get(room.key);
      if (!grant || other.expires <= now || grant.until <= now) continue;
      if (other.viewer.id === session.viewer.id) return grant.color;
      used.add(grant.color);
    }
    if (preferred && !used.has(preferred)) return preferred;
    const start = createHash('sha256').update(session.viewer.id).digest().readUInt16LE() % COLORS.length;
    for (let i = 0; i < COLORS.length; i++) {
      const color = COLORS[(start + i) % COLORS.length];
      if (!used.has(color)) return color;
    }
    return COLORS[start];
  }

  assertSession(session) {
    if (session.expires <= this.now() || this.sessions.get(session.key) !== session) {
      throw new ReviewError(401, 'Sign in again.');
    }
  }

  forgetRepository(session, room) {
    const prefix = room.repo + '/';
    for (const key of session.grants.keys()) if (key.startsWith(prefix)) session.grants.delete(key);
    for (const key of session.checks.keys()) if (key.startsWith(prefix)) session.checks.delete(key);
  }

  async access(session, room, allowLease) {
    this.assertSession(session);
    const old = session.grants.get(room.key);
    const pending = session.checks.get(room.key);
    if (pending) return pending;
    if (allowLease && old && old.until > this.now() + RENEW_BEFORE_MS) return { grant: old };
    if (session.checks.size >= MAX_ROOMS_PER_SESSION) throw new ReviewError(429, 'Too many open reviews.');
    // Other members can still see the pointer during renewal, up to the previous lease deadline.
    const check = (async () => {
      const started = this.now();
      const access = await this.provider.authorize(session, room);
      const knownDocument = old && old.digest === access.digest;
      if (!knownDocument || old.baseSha !== access.baseSha) await this.provider.verifyFiles(session, room);
      const markdown = knownDocument ? undefined : await this.provider.document(session, room, access.digest);
      const evidenceOnly = knownDocument ? old.evidenceOnly : markdown.startsWith(EVIDENCE_ONLY);
      this.assertSession(session);
      if (session.checks.get(room.key) !== check) throw new ReviewError(403, 'Repository access requires verification.');
      const until = started + AUTH_LEASE_MS;
      if (until <= this.now()) throw new ReviewError(503, 'Membership verification timed out.');
      const grant = {
        ...access, evidenceOnly, canApprove: access.canApprove && !evidenceOnly,
        until, color: this.color(session, room, old?.color), presence: old?.presence,
      };
      if (session.grants.size >= MAX_ROOMS_PER_SESSION) session.grants.delete(session.grants.keys().next().value);
      session.grants.set(room.key, grant);
      return { grant, markdown };
    })();
    session.checks.set(room.key, check);
    try {
      return await check;
    } catch (error) {
      if (session.checks.get(room.key) === check) this.forgetRepository(session, room);
      throw error;
    } finally {
      if (session.checks.get(room.key) === check) session.checks.delete(room.key);
    }
  }

  async read(session, room) {
    try {
      const result = await this.access(session, room, false);
      const { grant } = result;
      const markdown = result.markdown ?? await this.provider.document(session, room, grant.digest);
      const { decisions } = grant.evidenceOnly ? { decisions: [] } : await this.provider.reviewHistory(session, room);
      const { grant: access } = await this.access(session, room, true);
      const lastDecision = decisions.findLast(item => item.actorId === session.viewer.id);
      return {
        markdown, viewer: { ...session.viewer, color: access.color }, decisions,
        canApprove: access.canApprove && lastDecision?.state !== 'APPROVED', canManageAccess: access.canManageAccess,
      };
    } catch (error) {
      this.forgetRepository(session, room);
      throw error;
    }
  }

  async approve(session, room) {
    const { grant: access } = await this.access(session, room, false);
    if (!access.canApprove) throw new ReviewError(403, 'Approval is unavailable for this review.');
    const key = room.key + '/' + session.viewer.id;
    const pending = this.approvals.get(key);
    if (pending) return pending;
    const write = (async () => {
      const { decisions, draftId, hasOtherDraft } = await this.provider.reviewHistory(session, room);
      const latest = decisions.findLast(item => item.actorId === session.viewer.id);
      if (latest?.state !== 'APPROVED') {
        if (hasOtherDraft) throw new ReviewError(422, 'Complete the existing pending review on GitHub.');
        const reviewId = draftId ?? await this.provider.createDraft(session, room);
        const account = await this.provider.account(session.token);
        if (account.id !== session.viewer.id) throw new ReviewError(401, 'Sign in again.');
        const current = await this.provider.authorize(session, room);
        this.assertSession(session);
        if (!current.canApprove || current.digest !== access.digest) {
          throw new ReviewError(403, 'Approval is unavailable for this review.');
        }
        if (current.baseSha !== access.baseSha) await this.provider.verifyFiles(session, room);
        await this.provider.approve(session, room, reviewId, account);
        session.viewer.login = account.login;
      }
      return { ok: true };
    })();
    this.approvals.set(key, write);
    try {
      return await write;
    } catch (error) {
      this.forgetRepository(session, room);
      throw error;
    } finally {
      this.approvals.delete(key);
    }
  }

  async presence(session, room, update) {
    const { grant: access } = await this.access(session, room, true);
    if (update !== undefined) {
      if (update?.leave === true && Object.keys(update).length === 1) access.presence = undefined;
      else access.presence = { ...cursor(update), seen: this.now() };
    }
    const peers = new Map();
    const now = this.now();
    for (const other of this.sessions.values()) {
      if (other === session || other.viewer.id === session.viewer.id || other.expires <= now) continue;
      const grant = other.grants.get(room.key);
      const point = grant?.presence;
      if (!point || grant.until <= now || point.seen + PRESENCE_TTL_MS <= now) continue;
      const prior = peers.get(other.viewer.id);
      if (!prior || prior.seen < point.seen) {
        peers.set(other.viewer.id, { ...other.viewer, color: grant.color, ...point });
      }
    }
    return { participants: Array.from(peers.values(), ({ seen, ...person }) => person) };
  }
}
