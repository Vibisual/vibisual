import { STREAM_DRIFT_MAX_KINDS, type StreamDriftEntry } from '@vibisual/shared';
import { logger } from '../logger.js';

/** 종류 이름 상한(글자) — CLI 가 낸 글자를 그대로 로그·화면에 싣는다. */
const NAME_MAX = 64;
/** 첫 관측 로그에 적는 키 수 — 새 줄의 모양을 짐작할 단서만. 값은 적지 않는다(대화 내용이 섞인다). */
const SAMPLE_KEYS_MAX = 12;

/**
 * §4 (CLI 사양 추종) (8) — stream-json 에서 처리하지 못해 버린 줄 종류를 센다. 첫 관측은 로그에 한 번 남기고, Version 탭이 목록을 읽는다.
 * 영속 ❌ · 계측 전용 — 어떤 판정도 이 값에 기대지 않는다. 시계·상한은 시험이 갈아 끼운다.
 */
export class StreamDriftService {
  private readonly seen = new Map<string, StreamDriftEntry>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxKinds: number = STREAM_DRIFT_MAX_KINDS,
  ) {}

  note(kind: StreamDriftEntry['kind'], rawName: string, sample?: Record<string, unknown>): void {
    const name = rawName.slice(0, NAME_MAX);
    if (!name) return;
    const key = `${kind}:${name}`;
    const t = this.now();
    const hit = this.seen.get(key);
    if (hit) {
      hit.count += 1;
      hit.lastSeenAt = t;
      return;
    }
    if (this.seen.size >= this.maxKinds) return;
    this.seen.set(key, { kind, name, count: 1, firstSeenAt: t, lastSeenAt: t });
    const keys = sample ? Object.keys(sample).slice(0, SAMPLE_KEYS_MAX).join(',') : '';
    logger.info(`[stream-drift] unhandled stream-json ${kind} "${name}"${keys ? ` (keys: ${keys})` : ''}`);
  }

  /** 많이 본 것 먼저. */
  snapshot(): StreamDriftEntry[] {
    return [...this.seen.values()].map((e) => ({ ...e })).sort((a, b) => b.count - a.count || a.firstSeenAt - b.firstSeenAt);
  }

  reset(): void {
    this.seen.clear();
  }
}

export const streamDriftService = new StreamDriftService();
