/** 작업 폴더의 파일 · 그림 · 미디어 · 항목 만들기와 옮기기(§5.5 #17-27). */
import type { Express } from 'express';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import {
  WORKSPACE_SITE_PATH,
  WORKSPACE_SITE_REWRITE_MAX_BYTES,
  workspaceSiteMime,
  workspaceSiteBase,
  parseWorkspaceSitePath,
  rewriteWorkspaceSiteHtml,
  rewriteWorkspaceSiteCss,
  injectWorkspaceSiteAgents,
  annotateWorkspaceSiteSource,
  workspaceSiteRewriteKind,
  WORKSPACE_IMAGE_MAX_BYTES,
  WORKSPACE_MEDIA_MAX_BYTES,
  workspaceMediaMime,
} from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import { listWorkspaceDir, resolveWorkspacePath, statExternalPath, statWorkspacePath } from '../services/workspaceExplorer.js';
import { resolveWorkspaceFileRead, resolveWorkspaceMediaRead, setWorkspaceMediaReadGuards, type WorkspaceMediaReadGuards } from '../services/workspaceMediaRead.js';
import { findWorkspaceFiles } from '../services/workspaceFind.js';
import { WORKSPACE_FIND_PATH, isEditorPaneFileKind, parseClaimedExtensions } from '@vibisual/shared';
import { readWorkspaceFile, readWorkspaceImage, writeWorkspaceFile, writeWorkspaceImage } from '../services/workspaceFile.js';
import { createWorkspaceEntry, deleteWorkspaceEntry, isWorkspaceTrashAvailable, moveWorkspaceEntry, renameWorkspaceEntry, type WorkspaceMutateError } from '../services/workspaceMutate.js';
import type { WorkspaceEntryCreateRequest, WorkspaceEntryDeleteRequest, WorkspaceEntryMoveRequest, WorkspaceEntryRenameRequest } from '@vibisual/shared';
import { openFolder } from '../services/editorLauncher.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

type WorkspaceFileRoutesDeps = Pick<RouteContext, 'isWithinOpenableRoots'>;

export function registerWorkspaceFileRoutes(app: Express, { isWithinOpenableRoots }: WorkspaceFileRoutesDeps): void {
  /**
   * GET /api/folder-files — §7.5 폴더 목록: 디렉터리 한 겹의 한 페이지(`FolderFilePage`). 통째 재귀는 홈 폴더 버블에서 메인 프로세스를 세워 창이 "응답 없음"이 된다.
   * `?nodePath=<폴더 노드 키>` + `relPath`(그 아래 펼친 자리)·`cursor`(이전 응답의 `nextCursor`)·`limit`(장당 개수).
   * `absolutePath` 를 주면 그것으로 프로젝트 인스턴스를 먼저 찍는다 — 노드 키가 루트 기준 상대 경로라 `docs` 같은 흔한 이름은 다른 프로젝트가 먼저 답한다(`open-node-file` 과 같은 규약).
   * 창구를 나누지 않고 페이지화한 것은 인스턴스 라우팅·위성 매칭 규약을 두 벌로 만들지 않기 위함이다.
   */
  app.get('/api/folder-files', (req, res) => {
    try {
      const nodePath = req.query['nodePath'];
      if (typeof nodePath !== 'string') {
        res.status(400).json({ error: 'nodePath query required' });
        return;
      }
      const absHint = req.query['absolutePath'];
      const subPath = req.query['relPath'];
      const cursor = req.query['cursor'];
      const rawLimit = req.query['limit'];
      const limit = typeof rawLimit === 'string' ? Number.parseInt(rawLimit, 10) : NaN;
      const page = graphManager.listFolderFilePage(
        nodePath,
        typeof absHint === 'string' ? absHint : null,
        {
          subPath: typeof subPath === 'string' ? subPath : null,
          cursor: typeof cursor === 'string' ? cursor : null,
          ...(Number.isFinite(limit) ? { limit } : {}),
        },
      );
      if (!page) {
        res.status(404).json({ error: 'Folder not found' });
        return;
      }
      res.json(page);
    } catch (err) {
      logger.error('GET /api/folder-files failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * GET /api/workspace-dir — §5.5 #17-19 IDE 탐색기: 디렉터리 한 겹 조회.
   * `root` 는 클라가 아는 프로젝트 루트를 그대로 받고(`open-node-file` 의 `absolutePath` 와 같은 규약) 등록된 루트 안인지 여기서 검사한다. `..` 는 `listWorkspaceDir` 이 한 번 더 막는다. 조회 전용 — broadcast·checkpoint 없음.
   */
  app.get('/api/workspace-dir', (req, res) => {
    try {
      const root = req.query['root'];
      const relPath = req.query['path'] ?? '';
      if (typeof root !== 'string' || root.length === 0 || typeof relPath !== 'string') {
        res.status(400).json({ error: 'root query required' });
        return;
      }

      const resolvedRoot = path.resolve(root);
      if (!isWithinOpenableRoots(resolvedRoot)) {
        logger.warn(`workspace-dir blocked (outside project root): "${root}"`);
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }

      const listing = listWorkspaceDir(resolvedRoot, relPath);
      if (!listing) {
        res.status(404).json({ error: 'Directory not found' });
        return;
      }
      res.json(listing);
    } catch (err) {
      logger.error('GET /api/workspace-dir failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * GET /api/workspace-find — §5.5 #17-27 ⑱ 판 쪽에서 그 갈래의 파일을 찾는다.
   * `?root=<절대경로>&kind=code|html|image|pdf&claimed=<.확장자,…>` → `WorkspaceFindResult`(파일만 · 최근 고친 순 · 상한이면 `truncated`). `claimed` 는 앱이 받겠다는 확장자(등록표가 화면에 있어 화면이 보낸다) — 판정은 서버도 같은 `isEditorPaneListable`.
   * 가드는 탐색기와 같은 `isWithinOpenableRoots` + `resolveWorkspacePath`(새 가드 ❌). 조회 전용 · loopback 화이트리스트 밖(렌더러 전용). 걷기는 비동기라 창을 세우지 않는다.
   */
  app.get(WORKSPACE_FIND_PATH, async (req, res) => {
    try {
      const root = req.query['root'];
      const kind = req.query['kind'];
      if (typeof root !== 'string' || root.length === 0) {
        res.status(400).json({ error: 'root query required' });
        return;
      }
      if (!isEditorPaneFileKind(kind)) {
        res.status(400).json({ error: 'kind must be one of code, html, image, pdf' });
        return;
      }

      const resolvedRoot = path.resolve(root);
      if (!isWithinOpenableRoots(resolvedRoot)) {
        logger.warn(`workspace-find blocked (outside project root): "${root}"`);
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }

      const found = await findWorkspaceFiles(resolvedRoot, kind, parseClaimedExtensions(req.query['claimed']));
      if (!found) {
        res.status(404).json({ error: 'Directory not found' });
        return;
      }
      res.json(found);
    } catch (err) {
      logger.error('GET /api/workspace-find failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * GET /api/workspace-path — §5.5 #17-27 ⑬ 스트림 본문의 경로 하나의 정체.
   * `?root=<절대경로>&path=<상대경로>` → `{ root, path, absPath, kind: 'file' | 'directory' }`. 없으면 404 — 화면은 평범한 인라인 코드로 둔다(가짜 손잡이 ❌).
   * 가드는 탐색기와 같은 `isWithinOpenableRoots` + `resolveWorkspacePath`. 조회 전용.
   */
  app.get('/api/workspace-path', (req, res) => {
    try {
      const root = req.query['root'];
      const relPath = req.query['path'] ?? '';
      if (typeof root !== 'string' || root.length === 0 || typeof relPath !== 'string') {
        res.status(400).json({ error: 'root query required' });
        return;
      }

      const resolvedRoot = path.resolve(root);
      if (!isWithinOpenableRoots(resolvedRoot)) {
        // 본문에 박힌 경로는 사용자가 고른 것이 아니라 에이전트가 적은 것이라, 루트 밖 요청도 정상 흐름이다
        // (화면이 조용히 평문으로 둔다) — 경고 로그로 남기지 않는다.
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }

      const info = statWorkspacePath(resolvedRoot, relPath);
      if (!info) {
        res.status(404).json({ error: 'Path not found' });
        return;
      }
      res.json(info);
    } catch (err) {
      logger.error('GET /api/workspace-path failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * GET /api/external-path — §5.5 #17-27 ⑬ (d) 프로젝트 루트 밖 경로의 존재·정체. `?path=<절대경로>` → `{ absPath, kind: 'file' | 'directory' }`, 없으면 404(화면은 평문 인라인 코드로 둔다).
   * `isWithinOpenableRoots` 를 쓰지 않는다(루트 밖이 전제) — 경계는 누가 닿는가다: loopback 화이트리스트에 올리지 않으므로 외부 `claude` 는 404, 메신저 페어링은 명령 파서로만, 집 밖 폰은 리스너가 막는다(§4 `mobileExternalRoutes.ts`).
   * 답에 `executable` 이 없는 것은 설계다 — 루트 밖은 탐색기 한 갈래로만 가고, 실행 여부를 알려 주면 갈래가 는다. 조회 전용.
   */
  app.get('/api/external-path', async (req, res) => {
    try {
      const abs = req.query['path'];
      if (typeof abs !== 'string' || abs.length === 0) {
        res.status(400).json({ error: 'path query required' });
        return;
      }

      const info = await statExternalPath(abs);
      if (!info) {
        res.status(404).json({ error: 'Path not found' });
        return;
      }
      res.json(info);
    } catch (err) {
      logger.error('GET /api/external-path failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * POST /api/reveal-path — §5.5 #17-27 ⑬ (d) 루트 밖 경로를 시스템 탐색기에 보여준다.
   * 실행부는 기존 `editorLauncher.openFolder` 하나(새 열기 레일 ❌) — Windows `explorer /select` + 포그라운드 보정, macOS `open -R`, Linux FileManager1. 파일이면 상위 폴더에서 그 파일을 선택(미지원이면 폴더 열기). 여기서는 있는지만 한 번 더 본다.
   * 경계는 `GET /api/external-path` 와 같다(렌더러만). 여는 갈래를 늘리지 않는다 — 연결 프로그램(`openWithDefaultApp`)·실행(`startRun`)으로 가지 않는다(본문 글자를 눌러 임의 경로가 실행되면 안 된다).
   */
  app.post('/api/reveal-path', async (req, res) => {
    try {
      const { absPath } = req.body as { absPath?: string };
      if (typeof absPath !== 'string' || absPath.length === 0) {
        res.status(400).json({ error: 'absPath required' });
        return;
      }

      // 있는 것만 연다 — 없는 경로를 넘기면 탐색기가 제 나름의 오류 창을 띄우는데,
      // 그 창은 우리가 문구도 위치도 통제할 수 없다.
      const info = await statExternalPath(absPath);
      if (!info) {
        res.status(404).json({ error: 'Path not found' });
        return;
      }

      openFolder(info.absPath);
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/reveal-path failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * GET /api/workspace-file — §5.5 #17-27 IDE 내장 편집창: 파일 한 개 읽기. 가드는 탐색기와 같은 `isWithinOpenableRoots` + `resolveWorkspacePath`.
   * §5.5 #17-27 ⑥ — 루트 밖이라도 그 파일이 지금 버블로 떠 있으면 읽기만 연다(`outside: true`, 판정은 `resolveWorkspaceFileRead` 한 곳) — 캔버스 파일 버블 더블클릭이 이 편집창으로 연다(§5.1 #2-1 (A)).
   * 쓰기(PUT)는 루트 안만. 조회 전용 — broadcast·checkpoint 없음.
   */
  app.get('/api/workspace-file', (req, res) => {
    try {
      const root = req.query['root'];
      const relPath = req.query['path'];
      if (typeof root !== 'string' || root.length === 0 || typeof relPath !== 'string' || relPath.length === 0) {
        res.status(400).json({ error: 'root and path query required' });
        return;
      }

      const resolvedRoot = path.resolve(root);
      const read = resolveWorkspaceFileRead(root, relPath, {
        isOpenableRoot: (r) => isWithinOpenableRoots(r),
        isBubblePath: (absPath) => graphManager.hasNodeAbsolutePath(absPath),
      });
      if (!read) {
        logger.warn(`workspace-file blocked (not a project root / known bubble path): "${root}" "${relPath}"`);
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }

      const file = readWorkspaceFile(resolvedRoot, relPath);
      if (!file) {
        res.status(404).json({ error: 'File not found' });
        return;
      }
      res.json(read.outside ? { ...file, outside: true } : file);
    } catch (err) {
      logger.error('GET /api/workspace-file failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * PUT /api/workspace-file — §5.5 #17-27 IDE 내장 편집창: 파일 한 개 저장.
   * `baseMtimeMs` 는 읽을 때 본 수정 시각 — 그 사이 디스크가 바뀌었으면 409(에이전트가 고친 내용을 조용히 덮어쓰지 않게). "그래도 저장"이면 `baseMtimeMs: 0` 으로 다시 온다.
   * 사용자 소스 파일이라 §3.2.1 체크포인트 창구가 아닌 평범한 쓰기이고 broadcast 도 없다.
   * §5.5 #17-27 ⑫ — 디스크가 잠근 파일(Perforce 체크아웃 전 등)은 423, [읽기 전용 해제하고 저장]이면 `clearReadOnly: true` 로 다시 온다.
   */
  app.put('/api/workspace-file', (req, res) => {
    try {
      const { root, path: relPath, text, eol, baseMtimeMs, baseRevision, clearReadOnly } = req.body as {
        root?: string; path?: string; text?: string; eol?: string; baseMtimeMs?: number; baseRevision?: string; clearReadOnly?: boolean;
      };
      if (typeof root !== 'string' || root.length === 0 || typeof relPath !== 'string' || relPath.length === 0) {
        res.status(400).json({ error: 'root and path required' });
        return;
      }
      if (typeof text !== 'string') {
        res.status(400).json({ error: 'text required' });
        return;
      }

      const resolvedRoot = path.resolve(root);
      if (!isWithinOpenableRoots(resolvedRoot)) {
        logger.warn(`workspace-file write blocked (outside project root): "${root}"`);
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }

      const outcome = writeWorkspaceFile(
        resolvedRoot,
        relPath,
        text,
        eol === 'crlf' ? 'crlf' : 'lf',
        typeof baseMtimeMs === 'number' ? baseMtimeMs : 0,
        undefined,
        clearReadOnly === true,
        typeof baseRevision === 'string' ? baseRevision : undefined,
      );
      if (outcome.ok) {
        res.json(outcome.result);
        return;
      }
      const status = outcome.error === 'outside' ? 403
        : outcome.error === 'not-found' ? 404
        : outcome.error === 'conflict' ? 409
        : outcome.error === 'too-large' ? 413
        // ⑫ 423 Locked — 디스크가 잠근 파일(Perforce 등). 화면이 [읽기 전용 해제하고 저장]을 띄운다.
        : outcome.error === 'readonly' ? 423
        : 500;
      res.status(status).json({ error: outcome.error, mtimeMs: outcome.mtimeMs });
    } catch (err) {
      logger.error('PUT /api/workspace-file failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * GET /api/workspace-image — §5.5 #17-27 ⑭ IDE 내장 편집창: 이미지 한 장의 원본 바이트(JSON 이 아니라 바이트라 텍스트 창구와 가른다).
   * 가드는 같은 `isWithinOpenableRoots` + `resolveWorkspacePath`. §5.5 #17-27 ⑥ — 루트 밖이라도 그 파일이 버블로 떠 있으면 읽기만 연다(`resolveWorkspaceFileRead`). 덮어쓰기(PUT)는 루트 안만.
   * 캐시하지 않는다 — 주석을 저장하면 같은 URL 의 내용만 바뀌어, 캐시가 남으면 방금 그린 표시가 안 나타난다.
   */
  app.get('/api/workspace-image', (req, res) => {
    try {
      const root = req.query['root'];
      const relPath = req.query['path'];
      if (typeof root !== 'string' || root.length === 0 || typeof relPath !== 'string' || relPath.length === 0) {
        res.status(400).json({ error: 'root and path query required' });
        return;
      }

      const resolvedRoot = path.resolve(root);
      const read = resolveWorkspaceFileRead(root, relPath, {
        isOpenableRoot: (r) => isWithinOpenableRoots(r),
        isBubblePath: (absPath) => graphManager.hasNodeAbsolutePath(absPath),
      });
      if (!read) {
        logger.warn(`workspace-image blocked (not a project root / known bubble path): "${root}" "${relPath}"`);
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }

      const image = readWorkspaceImage(resolvedRoot, relPath);
      if (!image) {
        res.status(404).json({ error: 'Image not found' });
        return;
      }
      res.setHeader('Content-Type', image.mime);
      res.setHeader('X-Workspace-Revision', image.revision);
      res.setHeader('X-Workspace-Mtime', String(image.mtimeMs));
      res.setHeader('Cache-Control', 'no-store');
      res.end(image.bytes);
    } catch (err) {
      logger.error('GET /api/workspace-image failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * PUT /api/workspace-image — §5.5 #17-25 ④-1 라이트박스 주석본으로 그 이미지 파일을 덮어쓴다.
   * 본문은 이미지 바이트 그대로, 나머지는 쿼리 — base64 는 33% 를 부풀리고 전역 `express.json()` 상한(100kb)에 스크린샷 한 장이 걸린다. 그래서 이 라우트에만 `express.raw` 를 물린다(전역 상한은 낮추지 않는다).
   * 덮어쓰기 규율은 `PUT /api/workspace-file` 과 같다(`mtimeMs` 가 다르면 409, [그래도 저장]은 `baseMtimeMs=0`). 굽지 못하는 형식(svg·gif·ico·bmp·avif)은 415.
   */
  app.put(
    '/api/workspace-image',
    express.raw({ type: () => true, limit: WORKSPACE_IMAGE_MAX_BYTES }),
    (req, res) => {
      try {
        const root = req.query['root'];
        const relPath = req.query['path'];
        if (typeof root !== 'string' || root.length === 0 || typeof relPath !== 'string' || relPath.length === 0) {
          res.status(400).json({ error: 'root and path query required' });
          return;
        }
        const bytes = req.body;
        if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
          res.status(400).json({ error: 'image body required' });
          return;
        }

        const resolvedRoot = path.resolve(root);
        if (!isWithinOpenableRoots(resolvedRoot)) {
          logger.warn(`workspace-image write blocked (outside project root): "${root}"`);
          res.status(403).json({ error: 'Path outside project root' });
          return;
        }

        const rawBase = req.query['baseMtimeMs'];
        const baseRevision = req.query['baseRevision'];
        const baseMtimeMs = typeof rawBase === 'string' ? Number(rawBase) : 0;
        const outcome = writeWorkspaceImage(
          resolvedRoot,
          relPath,
          bytes,
          Number.isFinite(baseMtimeMs) ? baseMtimeMs : 0,
          undefined,
          typeof baseRevision === 'string' ? baseRevision : undefined,
        );
        if (outcome.ok) {
          res.json(outcome.result);
          return;
        }
        const status = outcome.error === 'outside' ? 403
          : outcome.error === 'not-found' ? 404
          : outcome.error === 'conflict' ? 409
          : outcome.error === 'too-large' ? 413
          // ④-1 415 — 원본 형식으로 구울 수 없는 확장자. 화면은 [파일에 저장]을 아예 흐리게 둔다.
          : outcome.error === 'unsupported' ? 415
          : outcome.error === 'readonly' ? 423
          : 500;
        res.status(status).json({ error: outcome.error, mtimeMs: outcome.mtimeMs });
      } catch (err) {
        logger.error('PUT /api/workspace-image failed', err);
        res.status(500).json({ error: 'Internal server error' });
      }
    },
  );

  /**
   * GET /api/workspace-media — §5.13 (R) 영상·음악·3D·PDF 파일의 바이트(Range 요청 지원).
   * 이미지 창구와 가른 이유: 몇백 MB 파일을 `<video>`·`<audio>` 가 Range 로 구간만 집어 가야 되감기·구간 반복이 즉시 반응한다(통째면 서버 메모리에 전체가 올라오고 첫 프레임까지 몇 초).
   * 가드는 같은 `isWithinOpenableRoots` + `resolveWorkspacePath`. §5.1 #2-1 (A) — 루트 밖이라도 그 파일이 버블로 떠 있으면 읽기는 연다(`hasNodeAbsolutePath`, 판정은 `resolveWorkspaceMediaRead` 한 곳). 쓰기(PUT)는 루트 안만.
   * §5.13 40-1 — 패키지 앱은 vibproxy 미디어 갈래로 받는다(IPC 는 응답 전체를 메인에 모았다가 넘긴다). 그 갈래도 이 판정 한 벌을 쓴다(`setWorkspaceMediaReadGuards`).
   */
  const workspaceMediaReadGuards: WorkspaceMediaReadGuards = {
    isOpenableRoot: (resolvedRoot) => isWithinOpenableRoots(resolvedRoot),
    isBubblePath: (absPath) => graphManager.hasNodeAbsolutePath(absPath),
  };
  setWorkspaceMediaReadGuards(workspaceMediaReadGuards);
  app.get('/api/workspace-media', (req, res) => {
    try {
      const root = req.query['root'];
      const relPath = req.query['path'];
      if (typeof root !== 'string' || root.length === 0 || typeof relPath !== 'string' || relPath.length === 0) {
        res.status(400).json({ error: 'root and path query required' });
        return;
      }

      const resolved = resolveWorkspaceMediaRead(root, relPath, workspaceMediaReadGuards);
      if (!resolved) {
        logger.warn(`workspace-media blocked (not a project root / known bubble path): "${root}" "${relPath}"`);
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }

      let size: number;
      try {
        const st = fs.statSync(resolved.abs);
        if (!st.isFile()) {
          res.status(404).json({ error: 'Media not found' });
          return;
        }
        size = st.size;
      } catch {
        res.status(404).json({ error: 'Media not found' });
        return;
      }

      const mime = workspaceMediaMime(resolved.rel);
      res.setHeader('Content-Type', mime);
      res.setHeader('Accept-Ranges', 'bytes');
      // 편집 결과를 덮어써도 같은 URL 이라, 캐시가 남으면 방금 저장한 소리가 안 들린다(이미지와 같은 판단).
      res.setHeader('Cache-Control', 'no-store');

      const range = req.headers.range;
      const match = typeof range === 'string' ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
      if (!match) {
        res.setHeader('Content-Length', String(size));
        fs.createReadStream(resolved.abs).on('error', () => res.end()).pipe(res);
        return;
      }

      // `bytes=-N`(끝에서 N바이트)도 규격이라 함께 받는다.
      const startRaw = match[1] ?? '';
      const endRaw = match[2] ?? '';
      let start = startRaw === '' ? size - Number(endRaw || 0) : Number(startRaw);
      let end = startRaw === '' || endRaw === '' ? size - 1 : Number(endRaw);
      if (!Number.isFinite(start) || !Number.isFinite(end)) {
        res.status(416).setHeader('Content-Range', `bytes */${size}`);
        res.end();
        return;
      }
      start = Math.max(0, Math.min(start, size === 0 ? 0 : size - 1));
      end = Math.max(start, Math.min(end, size === 0 ? 0 : size - 1));

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(resolved.abs, { start, end }).on('error', () => res.end()).pipe(res);
    } catch (err) {
      logger.error('GET /api/workspace-media failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * PUT /api/workspace-media — §5.13 (R-4) 음악 편집기가 만든 새 파일을 프로젝트 안에 쓴다. 본문은 바이트 그대로(이미지 저장과 같은 이유).
   * 덮어쓰기를 허용하지 않는다 — 편집 결과는 늘 새 이름으로 남고 원본은 그대로 있어야 한다(§5.13 (I) 와 같은 판단).
   */
  app.put(
    '/api/workspace-media',
    express.raw({ type: () => true, limit: WORKSPACE_MEDIA_MAX_BYTES }),
    (req, res) => {
      try {
        const root = req.query['root'];
        const relPath = req.query['path'];
        if (typeof root !== 'string' || root.length === 0 || typeof relPath !== 'string' || relPath.length === 0) {
          res.status(400).json({ error: 'root and path query required' });
          return;
        }
        const bytes = req.body;
        if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
          res.status(400).json({ error: 'media body required' });
          return;
        }

        const resolvedRoot = path.resolve(root);
        if (!isWithinOpenableRoots(resolvedRoot)) {
          logger.warn(`workspace-media write blocked (outside project root): "${root}"`);
          res.status(403).json({ error: 'Path outside project root' });
          return;
        }
        const resolved = resolveWorkspacePath(resolvedRoot, relPath);
        if (!resolved || resolved.rel === '') {
          res.status(403).json({ error: 'Path outside project root' });
          return;
        }
        if (fs.existsSync(resolved.abs)) {
          // 이름이 겹치면 화면이 다른 이름을 고르게 한다 — 조용히 덮어쓰지 않는다.
          res.status(409).json({ error: 'exists' });
          return;
        }

        fs.mkdirSync(path.dirname(resolved.abs), { recursive: true });
        fs.writeFileSync(resolved.abs, bytes);
        res.json({ ok: true, path: resolved.rel, size: bytes.length });
      } catch (err) {
        logger.error('PUT /api/workspace-media failed', err);
        res.status(500).json({ error: 'Internal server error' });
      }
    },
  );

  /**
   * GET /api/workspace-site/<루트>/<파일…> — §5.5 #17-27 ⑮ HTML 을 페이지로 내보내는 창구.
   * 여기만 경로형인 이유: 질의형(`?root=&path=`)이면 `<link href="style.css">` 가 `/api/style.css` 로 풀려 CSS·그림·스크립트가 전멸한다. 경로형이면 `./`·`../` 가 브라우저 규칙대로 풀린다(규약·왕복 검증은 shared `workspaceSite.ts` 한 파일).
   * 가드는 같은 `isWithinOpenableRoots` + `resolveWorkspacePath`(새 가드 ❌) — 열린 프로젝트 밖으로는 못 나간다.
   */
  app.get(`${WORKSPACE_SITE_PATH}/*`, (req, res) => {
    try {
      // req.path 는 아직 퍼센트 인코딩된 원본이다 — 세그먼트별 디코딩은 파서가 한다.
      const parsed = parseWorkspaceSitePath(req.path);
      if (!parsed) {
        res.status(400).json({ error: 'usage: /api/workspace-site/<root>/<path>' });
        return;
      }

      const resolvedRoot = path.resolve(parsed.root);
      if (!isWithinOpenableRoots(resolvedRoot)) {
        logger.warn(`workspace-site blocked (outside project root): "${parsed.root}"`);
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }

      const resolved = resolveWorkspacePath(resolvedRoot, parsed.relPath);
      if (!resolved) {
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }

      let abs = resolved.abs;
      let rel = resolved.rel;
      let size: number;
      try {
        const st = fs.statSync(abs);
        if (st.isDirectory()) {
          // 폴더를 가리키면 그 안의 index.html — 브라우저에 폴더 주소를 넣었을 때와 같은 기대.
          const indexRel = rel === '' ? 'index.html' : `${rel}/index.html`;
          const indexResolved = resolveWorkspacePath(resolvedRoot, indexRel);
          const indexStat = indexResolved ? fs.statSync(indexResolved.abs) : null;
          if (!indexResolved || !indexStat?.isFile()) {
            res.status(404).json({ error: 'Not found' });
            return;
          }
          abs = indexResolved.abs;
          rel = indexResolved.rel;
          size = indexStat.size;
        } else if (!st.isFile()) {
          res.status(404).json({ error: 'Not found' });
          return;
        } else {
          size = st.size;
        }
      } catch {
        res.status(404).json({ error: 'Not found' });
        return;
      }

      res.setHeader('Content-Type', workspaceSiteMime(rel));
      // 저장하면 그 자리에서 다시 그려져야 한다(⑮ (e)) — 캐시가 남으면 방금 고친 화면이 안 뜬다.
      res.setHeader('Cache-Control', 'no-store');
      // 우리가 정한 MIME 을 브라우저가 다시 추측하지 않게 한다(스니핑으로 갈리면 자산이 조용히 죽는다).
      res.setHeader('X-Content-Type-Options', 'nosniff');

      // 손으로 쓴 페이지만 다시 쓴다(⑮ (c)). 그 외(그림·폰트·JS·wasm)와 거대한 생성물은
      // 바이트 그대로 흘린다 — 정규식으로 훑을 이유도, 메모리에 통째로 올릴 이유도 없다.
      const rewriteKind = size <= WORKSPACE_SITE_REWRITE_MAX_BYTES ? workspaceSiteRewriteKind(rel) : null;
      if (rewriteKind !== null) {
        const text = fs.readFileSync(abs, 'utf8');
        const base = workspaceSiteBase(parsed.root);
        if (rewriteKind === 'css') {
          res.send(rewriteWorkspaceSiteCss(text, base));
          return;
        }
        // 순서가 규칙이다. ① 원본 그대로 시작 태그마다 줄:칸을 적는다(⑮ (i)) — 재작성이 먼저면 늘어난 글자만큼 위치가 밀린다. ② 루트 절대 경로 재작성.
        // ③ 부모와 말하는 조각((b) 위치 신고 · (i) 요소 집기)은 맨 마지막 — 먼저 얹으면 그 안의 문자열이 재작성 정규식에 걸린다.
        const annotated = annotateWorkspaceSiteSource(text);
        res.send(injectWorkspaceSiteAgents(rewriteWorkspaceSiteHtml(annotated, base)));
        return;
      }

      // 페이지 안의 <video>·<audio> 는 구간 요청으로 집어 간다 — 없으면 되감기가 죽는다
      // (§5.13 (R) 미디어 창구와 같은 규칙).
      res.setHeader('Accept-Ranges', 'bytes');
      const range = req.headers.range;
      const match = typeof range === 'string' ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
      if (!match) {
        res.setHeader('Content-Length', String(size));
        fs.createReadStream(abs).on('error', () => res.end()).pipe(res);
        return;
      }
      const startRaw = match[1] ?? '';
      const endRaw = match[2] ?? '';
      let start = startRaw === '' ? size - Number(endRaw || 0) : Number(startRaw);
      let end = startRaw === '' || endRaw === '' ? size - 1 : Number(endRaw);
      if (!Number.isFinite(start) || !Number.isFinite(end)) {
        res.status(416).setHeader('Content-Range', `bytes */${size}`);
        res.end();
        return;
      }
      start = Math.max(0, Math.min(start, size === 0 ? 0 : size - 1));
      end = Math.max(start, Math.min(end, size === 0 ? 0 : size - 1));
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(abs, { start, end }).on('error', () => res.end()).pipe(res);
    } catch (err) {
      logger.error('GET /api/workspace-site failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * §5.5 #17-19 ⑦ — 탐색기 우클릭의 세 변경(만들기 · 이름 바꾸기 · 삭제) 공용 앞단.
   * `root` 는 `/api/workspace-dir` 과 같은 규약으로 받고 등록된 루트 안인지 검사한다(루트를 벗어나는 `path` 는 서비스가 한 번 더 막는다). 디스크가 SSOT 라 broadcast·checkpoint 미관여.
   */
  function readWorkspaceMutateRoot(
    body: { root?: unknown },
    res: express.Response,
  ): string | null {
    const { root } = body;
    if (typeof root !== 'string' || root.length === 0) {
      res.status(400).json({ error: 'root required' });
      return null;
    }
    const resolvedRoot = path.resolve(root);
    if (!isWithinOpenableRoots(resolvedRoot)) {
      logger.warn(`workspace-entry blocked (outside project root): "${root}"`);
      res.status(403).json({ error: 'Path outside project root' });
      return null;
    }
    return resolvedRoot;
  }

  /** 실패 사유 → HTTP 코드. 화면은 코드가 아니라 `error` 문자열을 보고 문구를 고른다. */
  function workspaceMutateStatus(error: WorkspaceMutateError): number {
    switch (error) {
      case 'not-found': return 404;
      case 'exists': return 409;
      case 'denied': return 403;
      case 'outside':
      case 'root':
      case 'into-self':
      case 'invalid-name': return 400;
      default: return 500;
    }
  }

  /** POST /api/workspace-entry — §5.5 #17-19 ⑦ 새 파일·새 폴더. */
  app.post('/api/workspace-entry', (req, res) => {
    try {
      const body = req.body as Partial<WorkspaceEntryCreateRequest>;
      const resolvedRoot = readWorkspaceMutateRoot(body, res);
      if (resolvedRoot === null) return;

      const relPath = typeof body.path === 'string' ? body.path : '';
      const name = typeof body.name === 'string' ? body.name : '';
      const kind = body.kind === 'directory' ? 'directory' : 'file';

      const outcome = createWorkspaceEntry(resolvedRoot, relPath, name, kind);
      if (!outcome.ok) {
        res.status(workspaceMutateStatus(outcome.error)).json({ error: outcome.error });
        return;
      }
      logger.info(`workspace-entry created (${kind}): ${outcome.result.path}`);
      res.json(outcome.result);
    } catch (err) {
      logger.error('POST /api/workspace-entry failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** PATCH /api/workspace-entry — §5.5 #17-19 ⑦ 이름 바꾸기(같은 폴더 안에서만). */
  app.patch('/api/workspace-entry', (req, res) => {
    try {
      const body = req.body as Partial<WorkspaceEntryRenameRequest>;
      const resolvedRoot = readWorkspaceMutateRoot(body, res);
      if (resolvedRoot === null) return;

      const relPath = typeof body.path === 'string' ? body.path : '';
      const name = typeof body.name === 'string' ? body.name : '';

      const outcome = renameWorkspaceEntry(resolvedRoot, relPath, name);
      if (!outcome.ok) {
        res.status(workspaceMutateStatus(outcome.error)).json({ error: outcome.error });
        return;
      }
      logger.info(`workspace-entry renamed: ${relPath} → ${outcome.result.path}`);
      res.json(outcome.result);
    } catch (err) {
      logger.error('PATCH /api/workspace-entry failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * POST /api/workspace-entry/move — §5.5 #17-19 ⑧ 옮기기(끌어다 폴더에 놓기). 이름 바꾸기(`PATCH`)와 다른 창구 — 이름은 그대로, 사는 폴더만 바뀌고 되물음도 다르다.
   * 되물음은 화면 몫이고 여기서는 시키는 대로 옮긴다(⑦ 삭제와 같은 분담).
   */
  app.post('/api/workspace-entry/move', (req, res) => {
    try {
      const body = req.body as Partial<WorkspaceEntryMoveRequest>;
      const resolvedRoot = readWorkspaceMutateRoot(body, res);
      if (resolvedRoot === null) return;

      const relPath = typeof body.path === 'string' ? body.path : '';
      const toDir = typeof body.toDir === 'string' ? body.toDir : '';

      const outcome = moveWorkspaceEntry(resolvedRoot, relPath, toDir);
      if (!outcome.ok) {
        res.status(workspaceMutateStatus(outcome.error)).json({ error: outcome.error });
        return;
      }
      logger.info(`workspace-entry moved: ${relPath} → ${outcome.result.path}`);
      res.json(outcome.result);
    } catch (err) {
      logger.error('POST /api/workspace-entry/move failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** DELETE /api/workspace-entry — §5.5 #17-19 ⑦ 삭제. 데스크톱 앱은 OS 휴지통으로(Electron `shell.trashItem` 주입 — `setWorkspaceTrash`), 그 통로가 없으면 영구 삭제 — 어느 쪽이었는지는 `trashed` 로 화면에 전한다. */
  app.delete('/api/workspace-entry', (req, res) => {
    void (async () => {
      try {
        const body = req.body as Partial<WorkspaceEntryDeleteRequest>;
        const resolvedRoot = readWorkspaceMutateRoot(body, res);
        if (resolvedRoot === null) return;

        const relPath = typeof body.path === 'string' ? body.path : '';
        const outcome = await deleteWorkspaceEntry(resolvedRoot, relPath);
        if (!outcome.ok) {
          res.status(workspaceMutateStatus(outcome.error)).json({ error: outcome.error });
          return;
        }
        logger.info(`workspace-entry deleted (${outcome.result.trashed ? 'trash' : 'permanent'}): ${outcome.result.path}`);
        res.json(outcome.result);
      } catch (err) {
        logger.error('DELETE /api/workspace-entry failed', err);
        res.status(500).json({ error: 'Internal server error' });
      }
    })();
  });

  /** GET /api/workspace-trash — §5.5 #17-19 ⑦ 이 실행 형태가 휴지통을 쓸 수 있는가. 되물음 문구("휴지통으로 보냅니다" vs "영구히 지웁니다")가 갈려 화면이 미리 알아야 한다. 조회 전용. */
  app.get('/api/workspace-trash', (_req, res) => {
    res.json({ available: isWorkspaceTrashAvailable() });
  });
}
