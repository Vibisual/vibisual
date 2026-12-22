import { randomBytes, timingSafeEqual } from 'node:crypto';
import { MOBILE_SESSION_MAX, MOBILE_SESSION_TTL_MS, type MobileDevice } from '@vibisual/shared';

/** §4 — 페어링된 기기 목록의 순수 규칙(electron 없이 시험한다). 파일·소켓은 `mobileAccess.ts` 가 다룬다. */
export interface MobileSession {
  /** 토큰과 무관한 난수 — 화면과 끊기 요청은 이것만 안다. */
  id: string;
  token: string;
  label: string;
  /** 처음 연결. 만료는 여기서부터 센다. */
  createdAt: number;
  /** 마지막 사용. 0 = 아직 쓴 적 없음. */
  lastSeenAt: number;
  /** 시각을 적지 않던 판에서 넘어왔다 — `createdAt` 은 옮긴 날이라 화면에 "처음 연결"로 보이지 않는다. */
  migrated?: true;
}

/** 마지막 사용 시각을 저장하는 최소 간격 — 요청마다 쓰면 화면을 켜 둔 폰 한 대가 디스크를 계속 두드린다. */
const TOUCH_INTERVAL_MS = 60_000;

/** 글자 수가 아니라 바이트 길이를 맞춘다 — 여러 바이트 글자가 섞이면 `timingSafeEqual` 이 던져 실패로 세어지지 않는다. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function newId(): string {
  return randomBytes(8).toString('hex');
}

function timeOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/** 저장된 목록 읽기. 토큰 문자열만 있던 옛 목록은 칸으로 옮긴다 — `changed` 면 옮긴 id·시각을 곧 저장해야 다음 실행에서도 같다. */
export function readMobileSessions(raw: unknown, now: number): { sessions: MobileSession[]; changed: boolean } {
  if (!Array.isArray(raw)) return { sessions: [], changed: false };
  const sessions: MobileSession[] = [];
  let changed = false;
  for (const item of raw as unknown[]) {
    const session = readOne(item, now);
    if (session === null || sessions.some((s) => s.token === session.token || s.id === session.id)) { changed = true; continue; }
    if (typeof item === 'string') changed = true;
    sessions.push(session);
  }
  const live = liveSessions(sessions, now).slice(0, MOBILE_SESSION_MAX);
  return { sessions: live, changed: changed || live.length !== sessions.length };
}

function readOne(item: unknown, now: number): MobileSession | null {
  if (typeof item === 'string') {
    return item === '' ? null : { id: newId(), token: item, label: '', createdAt: now, lastSeenAt: 0, migrated: true };
  }
  if (typeof item !== 'object' || item === null) return null;
  const o = item as Record<string, unknown>;
  const createdAt = timeOf(o['createdAt']);
  if (typeof o['token'] !== 'string' || o['token'] === '' || typeof o['id'] !== 'string' || o['id'] === '' || createdAt === null) return null;
  return {
    id: o['id'],
    token: o['token'],
    label: typeof o['label'] === 'string' ? o['label'].slice(0, 60) : '',
    // 시계를 뒤로 돌린 PC 에서 미래에 태어난 칸이 영영 만료되지 않는 것을 막는다.
    createdAt: Math.min(createdAt, now),
    lastSeenAt: Math.min(timeOf(o['lastSeenAt']) ?? 0, now),
    ...(o['migrated'] === true ? { migrated: true as const } : {}),
  };
}

export function isSessionLive(session: MobileSession, now: number): boolean {
  return now - session.createdAt < MOBILE_SESSION_TTL_MS;
}

export function liveSessions(sessions: readonly MobileSession[], now: number): MobileSession[] {
  return sessions.filter((s) => isSessionLive(s, now));
}

/** 새 기기를 맨 앞에. 정원을 넘겨 밀려난 칸은 `dropped` — 부르는 쪽이 그 소켓을 닫는다. */
export function addMobileSession(
  sessions: readonly MobileSession[], userAgent: string | undefined, now: number,
): { sessions: MobileSession[]; created: MobileSession; dropped: MobileSession[] } {
  const created: MobileSession = {
    id: newId(), token: randomBytes(24).toString('hex'), label: deviceLabel(userAgent), createdAt: now, lastSeenAt: now,
  };
  const all = [created, ...liveSessions(sessions, now)];
  return { sessions: all.slice(0, MOBILE_SESSION_MAX), created, dropped: all.slice(MOBILE_SESSION_MAX) };
}

export function findMobileSession(sessions: readonly MobileSession[], token: string | undefined, now: number): MobileSession | null {
  if (!token) return null;
  return sessions.find((s) => safeEqual(s.token, token) && isSessionLive(s, now)) ?? null;
}

/** 사용 표시. 저장할 만큼 지났으면 true. 이름을 모르던 기기(옮겨 온 칸)는 이때 이름을 얻는다. */
export function touchMobileSession(session: MobileSession, userAgent: string | undefined, now: number): boolean {
  const label = session.label === '' ? deviceLabel(userAgent) : session.label;
  if (label === session.label && now - session.lastSeenAt < TOUCH_INTERVAL_MS) return false;
  session.label = label;
  session.lastSeenAt = Math.max(session.lastSeenAt, now);
  return true;
}

/** 화면에 보낼 모양. 칸을 골라 옮긴다 — 토큰이 섞여 나가지 않게 펼침(`...session`)을 쓰지 마라. */
export function mobileDeviceView(session: MobileSession, connected: boolean): MobileDevice {
  return {
    id: session.id,
    label: session.label,
    createdAt: session.migrated ? null : session.createdAt,
    lastSeenAt: session.lastSeenAt > 0 ? session.lastSeenAt : null,
    connected,
  };
}

/** 앞에 있는 것이 이긴다 — Edge·Samsung 도 `Chrome` 을, Chrome 도 `Safari` 를 함께 적는다. */
const DEVICE_WORDS: readonly (readonly [RegExp, string])[] = [
  [/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/CrOS/, 'ChromeOS'],
  [/Windows/, 'Windows'], [/Macintosh|Mac OS X/, 'Mac'], [/Linux/, 'Linux'],
];
const BROWSER_WORDS: readonly (readonly [RegExp, string])[] = [
  [/Edg(?:e|A|iOS)?\//, 'Edge'], [/SamsungBrowser\//, 'Samsung Internet'], [/Whale\//, 'Whale'], [/OPR\/|OPT\//, 'Opera'],
  [/Firefox\/|FxiOS\//, 'Firefox'], [/Chrome\/|CriOS\//, 'Chrome'], [/Safari\//, 'Safari'],
];

/** User-Agent → 정해 둔 낱말. 폰이 보낸 글자를 그대로 화면에 싣지 않는다. */
export function deviceLabel(userAgent: string | undefined): string {
  if (!userAgent) return '';
  const pick = (words: typeof DEVICE_WORDS): string | undefined => words.find(([re]) => re.test(userAgent))?.[1];
  return [pick(DEVICE_WORDS), pick(BROWSER_WORDS)].filter((w) => w !== undefined).join(' · ');
}
