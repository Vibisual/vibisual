/** dev 서버 위성의 종류·포트·표식 판정(§7.11). */
import path from 'node:path';
import fs from 'node:fs';
import { FRONTEND_SERVER_PATTERNS } from '@vibisual/shared';
import type { ServerKind } from '@vibisual/shared';
import { type ServerEvidence } from './serverOrigin.js';

/** Bash 명령어 + 선택적 로그 텍스트로 프론트엔드/백엔드 서버 판별 */
export function detectServerKind(command: string, logText?: string): ServerKind {
  const haystack = (command + ' ' + (logText ?? '')).toLowerCase();
  for (const pattern of FRONTEND_SERVER_PATTERNS) {
    if (haystack.includes(pattern)) return 'frontend';
  }
  return 'backend';
}

/** §7.11 — iframe 위성 dedup 키 = 포트 문자열(host alias·경로·쿼리 무시 — 한 프로젝트 안에서 포트가 서버를 유일하게 가리킨다). 파싱 실패면 null. */
export function iframePortKey(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.port || (u.protocol === 'https:' ? '443' : '80');
  } catch {
    return null;
  }
}

/** §7.11 / §3.5 — "우리가 방금 띄웠다" 기록의 부팅 유예. 포트가 끝내 안 열리면 이만큼 뒤에 버린다(셸 출력 감시 상한 `MAX_POLL_DURATION_MS` 3분과 같은 리듬). */
export const IFRAME_LAUNCH_CLAIM_BOOT_MS = 180_000;

/** §7.11 / §3.5 — iframe 위성 입구(`createIframeSatellite`)의 판정 옵션. 판정이 비동기일 수 있어 짝 ServerEntry 등록은 `onPlaced` 로 넘긴다(거절된 위성에 entry 만 남지 않게). */
export interface IframeSatelliteGate {
  /** 이 위성의 우리 쪽 증거. 생략 = `launch`(백그라운드 셸 경로들 — 우리 셸이 띄웠다). */
  evidence?: ServerEvidence;
  /** 위성이 서 있게 됐을 때(새로 만들었거나 이미 있었을 때) — 인자 = 위성 주소. */
  onPlaced?: (url: string) => void;
  /** 소속 판정이 서지 않아 만들지 않았을 때. */
  onRejected?: () => void;
}

/** `<root>/.vibisual/dev-server.json` 를 cwd 기준으로 위로 탐색하여 읽는다. */
export function readDevServerMarker(
  startCwd: string | undefined,
): { port: number; clientPort: number } | null {
  if (!startCwd) return null;
  let dir = startCwd;
  for (let i = 0; i < 10; i++) {
    try {
      const markerPath = path.join(dir, '.vibisual', 'dev-server.json');
      if (fs.existsSync(markerPath)) {
        const data = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as Record<string, unknown>;
        const port = typeof data.port === 'number' ? data.port : null;
        const clientPort = typeof data.clientPort === 'number' ? data.clientPort : null;
        if (port != null && clientPort != null) return { port, clientPort };
        return null;
      }
    } catch { /* ignore & keep walking */ }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}
