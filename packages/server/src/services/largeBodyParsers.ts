import type { Express } from 'express';
import { json } from 'express';
import { LOOPBACK_REQUEST_MAX_BYTES, WORKSPACE_FILE_JSON_MAX_BYTES } from '@vibisual/shared';

/**
 * §5.5 #17-27 ⑥ — 사람이 쓴 글이 통째로 실리는 경로와 그 상한. 전역 `express.json()` 기본(100KB)에서는 편집창이 연 파일의 저장·
 * 긴 붙여넣기·규칙 이력이 든 설정 저장이 라우트에 닿기도 전에 413 으로 떨어진다. 전역 상한은 그대로 둔다 — 여기 적은 경로만 넓다.
 * 파일 저장의 실제 크기 판정은 라우트가 디스크 바이트로 다시 한다(`writeWorkspaceFile`).
 */
export const LARGE_JSON_BODY_LIMITS: Readonly<Record<string, number>> = {
  '/api/workspace-file': WORKSPACE_FILE_JSON_MAX_BYTES,
  '/api/commands': LOOPBACK_REQUEST_MAX_BYTES,
  '/api/agent-config': LOOPBACK_REQUEST_MAX_BYTES,
  '/api/user-defaults': LOOPBACK_REQUEST_MAX_BYTES,
  '/api/session-loop': LOOPBACK_REQUEST_MAX_BYTES,
  '/api/canvas/paste': LOOPBACK_REQUEST_MAX_BYTES,
};

/** 전역 `express.json()` **앞에** 건다. 먼저 읽은 파서가 본문을 차지하므로 전역 파서는 이 경로를 다시 읽지 않는다. */
export function mountLargeBodyParsers(app: Express): void {
  for (const [path, limit] of Object.entries(LARGE_JSON_BODY_LIMITS)) app.use(path, json({ limit }));
}
