// §9 「끝나지 않는 멈춤」 (G) — Windows 에서 `//이름/공유/…` 는 다른 컴퓨터다. 없는 이름이면 동기 `stat` 하나가 이름을 찾느라 메인 스레드를 2~3초 세우는데,
// 명령 속 `// 주석` 이 바로 그 모양이다. 이름마다 한 번 비동기로 확인하고, 닿는다고 확인된 뒤에만 동기로 물어도 된다고 답한다.

import fs from 'node:fs';
import type { PlatformName } from '@vibisual/shared';
import { HOST_PLATFORM } from './pathKey.js';

/** 확인한 답을 이만큼(ms) 믿는다. 지나면 앞 답을 쓰면서 뒤에서 다시 확인한다. */
export const NETWORK_HOST_TTL_MS = 5 * 60_000;
/** 기억할 이름 수 — 명령 글에서 온 낱말이라 끝없이 늘 수 있다. */
const HOSTS_MAX = 256;

interface HostAnswer {
  reachable: boolean;
  /** 확인한 시각. 확인 중이면 null. */
  at: number | null;
}

interface NetworkPlace {
  host: string;
  /** `//이름/공유` — 이것이 열리면 닿는 것이다. 공유가 없으면 null(파일일 수 없다). */
  share: string | null;
}

/** 다른 컴퓨터를 가리키는 경로면 그 이름과 공유, 이 컴퓨터의 경로면 null. POSIX 의 `//a/b` 는 그냥 `/a/b` 다. */
export function networkPlaceOf(filePath: string, platform: PlatformName): NetworkPlace | null {
  if (platform !== 'win32') return null;
  let rest = filePath.replace(/\\/g, '/');
  if (!rest.startsWith('//')) return null;
  // `//?/C:/…`·`//./pipe/…` 는 이 컴퓨터, `//?/UNC/이름/…` 은 다른 컴퓨터다.
  if (/^\/\/[?.]\//.test(rest)) {
    if (!/^\/\/[?.]\/UNC\//i.test(rest)) return null;
    rest = `//${rest.slice('//?/UNC/'.length)}`;
  }
  const [host = '', share = ''] = rest.slice(2).split('/');
  return { host: host.toLowerCase(), share: host && share ? `//${host}/${share}` : null };
}

export class NetworkPathGate {
  private readonly hosts = new Map<string, HostAnswer>();

  constructor(
    private readonly platform: PlatformName = HOST_PLATFORM,
    private readonly probe: (share: string) => Promise<unknown> = (share) => fs.promises.stat(share),
    private readonly now: () => number = Date.now,
  ) {}

  /** 지금 이 경로를 동기로 물어도 메인이 네트워크를 기다리지 않는가. `base`(작업 폴더)와 같은 컴퓨터면 이미 닿는 곳이다. */
  canAskNow(filePath: string, base?: string | null): boolean {
    const place = networkPlaceOf(filePath, this.platform);
    if (!place) return true;
    if (!place.share) return false;
    if (base && networkPlaceOf(base, this.platform)?.host === place.host) return true;
    const known = this.hosts.get(place.host);
    if (!known || (known.at !== null && this.now() - known.at >= NETWORK_HOST_TTL_MS)) {
      this.check(place.host, place.share, known?.reachable ?? false);
    }
    return known?.reachable ?? false;
  }

  private check(host: string, share: string, before: boolean): void {
    if (this.hosts.size >= HOSTS_MAX && !this.hosts.has(host)) {
      const oldest = this.hosts.keys().next().value;
      if (oldest !== undefined) this.hosts.delete(oldest);
    }
    this.hosts.set(host, { reachable: before, at: null });
    const settle = (reachable: boolean): void => { this.hosts.set(host, { reachable, at: this.now() }); };
    this.probe(share).then(() => settle(true), () => settle(false));
  }
}

export const networkPathGate = new NetworkPathGate();
