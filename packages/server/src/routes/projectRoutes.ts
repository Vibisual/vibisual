/** 프로젝트 탭 — 열기 · 닫기 · 순서 · 되살리기. */
import type { Express } from 'express';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import type { ProjectInfo } from '@vibisual/shared';
import { listTrash, restoreFromTrash } from '../services/storageRetention.js';
import { LOOPBACK_INGRESS_HEADER, LOOPBACK_INGRESS_VALUE } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import {
  publicAppState,
  patchAppState,
  appStateRemoveOpenProject,
  appStateGetClosedTabs,
  appStatePushClosedTab,
  appStateTakeClosedTab,
  appStateClearClosedTabs,
  appStateReorderOpenProjects,
} from '../services/appState.js';
import { samePath } from '../services/pathKey.js';
import { logger } from '../logger.js';
import { folderContextMenu } from '../services/serverSingletons.js';
import type { RouteContext } from './routeContext.js';

type ProjectRoutesDeps = Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint'>;

export function registerProjectRoutes(app: Express, { broadcastSnapshot, saveCheckpoint }: ProjectRoutesDeps) {
  /** 열린 프로젝트 + stub 전체 — 저장소 계열 라우트가 같은 목록을 봐야 "있는데 안 보인다"가 안 생긴다. */
  function allProjectInfosForStorage(): ProjectInfo[] {
    const stubInfos = Object.values(graphManager.getStubProjects()).map((m) => m.project);
    return [...Object.values(graphManager.getProjects()), ...stubInfos];
  }

  /**
   * GET /api/retention-trash — 휴지통 목록(= 복원 가능한 것). §3.2.3 규칙 4 "조용히 지우지 않는다".
   * 기록 파일 없이 휴지통 폴더를 훑어 만든다 — 파일 자체가 사실이라 기록과 실제가 어긋날 수 없다.
   */
  app.get('/api/retention-trash', async (_req, res) => {
    try {
      res.json(await listTrash(allProjectInfosForStorage()));
    } catch (err) {
      logger.error('GET /api/retention-trash failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * POST /api/retention-trash/restore — 휴지통에서 원래 자리로 되살린다.
   * body `{ projectPath, trashRel }`. 원래 자리에 파일이 있으면 **덮어쓰지 않고** 실패로 돌려준다.
   */
  app.post('/api/retention-trash/restore', (req, res) => {
    try {
      const { projectPath, trashRel } = (req.body ?? {}) as { projectPath?: string; trashRel?: string };
      if (typeof projectPath !== 'string' || typeof trashRel !== 'string' || !projectPath || !trashRel) {
        res.status(400).json({ error: 'projectPath, trashRel required' });
        return;
      }
      // 경로 대조 — linux 에서 접으면 케이스만 다른 다른 프로젝트의 휴지통을 되살릴 수 있다.
      const target = path.resolve(projectPath);
      const info = allProjectInfosForStorage().find((p) => samePath(path.resolve(p.path), target));
      if (!info) {
        res.status(404).json({ error: 'project not found' });
        return;
      }
      const result = restoreFromTrash(info, trashRel);
      if (!result.ok) {
        res.status(400).json({ error: result.error ?? 'restore failed' });
        return;
      }
      logger.info(`retention trash restored: ${trashRel} → ${result.restoredTo}`);
      res.json(result);
    } catch (err) {
      logger.error('POST /api/retention-trash/restore failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * PATCH /api/app-state — lastActiveProject / defaultProject / pinnedProjects 부분 업데이트.
   * body는 `AppStatePatch` (Partial<AppState>). 배열 필드는 치환(전체 목록).
   * openProjects는 서버가 lifecycle로 관리하므로 클라에서 직접 조작하지 않음 (요청 들어와도 무시).
   */
  app.patch('/api/app-state', (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const patch: { lastActiveProject?: string | null; defaultProject?: string | null; pinnedProjects?: string[] } = {};
      if ('lastActiveProject' in body) {
        const v = body['lastActiveProject'];
        if (v === null || typeof v === 'string') patch.lastActiveProject = v;
      }
      if ('defaultProject' in body) {
        const v = body['defaultProject'];
        if (v === null || typeof v === 'string') patch.defaultProject = v;
      }
      if ('pinnedProjects' in body) {
        const v = body['pinnedProjects'];
        if (Array.isArray(v) && v.every((n) => typeof n === 'string')) patch.pinnedProjects = v as string[];
      }
      const updated = patchAppState(patch);
      res.json(publicAppState(updated)); // §4 API 크레딧 — 키가 든 칸은 빼고 보낸다.
      broadcastSnapshot();
    } catch (err) {
      logger.error('PATCH /api/app-state failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * PATCH /api/projects/order — §5.4 #14-2 (C-1) 프로젝트 탭 순서 저장(끌어서 놓은 순서, 재기동 뒤에도 그 자리).
   * body `{ order: string[] }` = 화면에 선 탭의 경로(보이는 순서). 순서만 바꾼다 — 목록 치환 ❌(`PATCH /api/app-state` 가 `openProjects` 를 받지 않는 규약, `appStateReorderOpenProjects`).
   * 바뀐 것이 있을 때만 저장·방송한다 — 클라는 방송된 순서가 놓은 순서를 따르면 붙들기를 놓는다.
   */
  app.patch('/api/projects/order', (req, res) => {
    try {
      const body = req.body as { order?: unknown } | undefined;
      const raw = body?.order;
      if (!Array.isArray(raw)) {
        res.status(400).json({ ok: false, error: 'order must be string[]' });
        return;
      }
      const order = raw.filter((p): p is string => typeof p === 'string' && p.length > 0);
      const changed = appStateReorderOpenProjects(order);
      if (changed) {
        logger.info(`AppState: openProjects reordered (${order.length} tab(s))`);
        broadcastSnapshot();
      }
      res.json({ ok: true, changed });
    } catch (err) {
      logger.error('PATCH /api/projects/order failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /** DELETE /api/projects/:name — 프로젝트 탭 닫기 (데이터 보존, 스냅샷에서만 숨김 + AppState에서 제거) */
  app.delete('/api/projects/:name', (req, res) => {
    try {
      // 클라는 projectId(path)를 보낸다. path 우선 해소, 이름 폴백.
      const ref = decodeURIComponent(req.params.name);
      const resolved = graphManager.resolveProjectRef(ref);
      const rawName = resolved?.rawName ?? ref;
      const idPath = resolved?.path ?? ref;
      // hydrated / stub / appState 어느 쪽이든 걸리면 정리 — 모두 실패면 404.
      const hidden = graphManager.hideProject(rawName);
      const stubRemoved = graphManager.removeStubFromMap(rawName);
      const appStateRemoved = appStateRemoveOpenProject(idPath);
      if (!hidden && !stubRemoved && !appStateRemoved) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      if (appStateRemoved) logger.info(`AppState: openProjects -= ${idPath} ("${rawName}")`);
      // §5.4 #14-4 — 닫은 탭을 "다시 열기" 스택에 올리는 유일한 등록 지점 — × 버튼·컨텍스트 메뉴(닫기/다른 탭/좌우/모두)·별창 X(#14-1 (E))가 전부 이 DELETE 를 지난다.
      //   분리(detach)는 이 길로 오지 않는다 — 분리는 닫기가 아니라 표시 라우팅(#14-1 (F))이라 스택에 들어가면 안 된다.
      appStatePushClosedTab({
        key: `p:${rawName}`,
        kind: 'project',
        label: rawName,
        closedAt: Date.now(),
        path: idPath,
      });
      res.json({ ok: true });
      broadcastSnapshot();
      saveCheckpoint();
    } catch (err) {
      logger.error('DELETE /api/projects/:name failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // §5.4 #14-4 "닫은 탭 다시 열기"(브라우저 Ctrl+Shift+T 와 같은 동작). 목록 SSOT 는 머신 단위 `AppState.recentlyClosedTabs` — 클라는 스냅샷의 목록을 그리기만 한다.
  // 프로젝트 탭은 `DELETE /api/projects/:name` 이 서버에서 직접 등록하므로 클라가 신고하는 것은 서버가 모르는 iframe 탭뿐이다.

  /** POST /api/closed-tabs — 닫은 탭 1건 등록(iframe 탭 전용). `kind: 'project'` 는 거절한다 — DELETE 가 이미 올린 것을 또 올리면 같은 항목이 두 번 접히며 `closedAt` 만 흔들린다. */
  app.post('/api/closed-tabs', (req, res) => {
    try {
      const body = (req.body ?? {}) as { key?: unknown; label?: unknown; url?: unknown; serverKind?: unknown; projectPath?: unknown };
      const key = typeof body.key === 'string' ? body.key.trim() : '';
      const url = typeof body.url === 'string' ? body.url.trim() : '';
      if (!key || !url) {
        res.status(400).json({ ok: false, error: 'key and url are required' });
        return;
      }
      const list = appStatePushClosedTab({
        key,
        kind: 'iframe',
        label: typeof body.label === 'string' && body.label ? body.label : key.slice(2),
        closedAt: Date.now(),
        url,
        ...(body.serverKind === 'frontend' || body.serverKind === 'backend' ? { serverKind: body.serverKind } : {}),
        // §7.11 / §3.5 — 그 프리뷰를 연 프로젝트. 되연 탭도 이 프로젝트 기준으로 소속을 묻는다.
        ...(typeof body.projectPath === 'string' && body.projectPath ? { projectPath: body.projectPath } : {}),
      });
      res.json({ ok: true, closedTabs: list });
      broadcastSnapshot();
    } catch (err) {
      logger.error('POST /api/closed-tabs failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /**
   * POST /api/closed-tabs/reopen — 한 건을 되연다(`key` 가 없으면 가장 최근에 닫은 것).
   * 프로젝트면 `registerProject` → `showProject` 까지 — `hiddenProjects` 를 푸는 것은 사용자 명시 액션뿐이고(§5.4 #14), 이 창구가 폴더 선택과 나란한 두 번째 경로다.
   * ⚠ 폴더가 사라졌으면 열지 않고 항목을 버린다 — 없는 경로로 `registerProject` 하면 유령 프로젝트가 생기고, 남겨 두면 눌러도 깨지기만 한다.
   */
  app.post('/api/closed-tabs/reopen', (req, res) => {
    try {
      const body = (req.body ?? {}) as { key?: unknown };
      const key = typeof body.key === 'string' && body.key ? body.key : undefined;
      const entry = appStateTakeClosedTab(key);
      if (!entry) {
        res.status(404).json({ ok: false, error: 'no closed tab to reopen' });
        return;
      }
      if (entry.kind !== 'project') {
        // iframe 탭은 클라이언트 로컬 상태다 — 꺼내 주기만 하면 저쪽이 그대로 되살린다.
        res.json({ ok: true, entry, closedTabs: appStateGetClosedTabs() });
        broadcastSnapshot();
        return;
      }
      const projectPath = entry.path ?? '';
      if (!projectPath || !fs.existsSync(projectPath)) {
        logger.info(`closed-tabs: reopen 대상 폴더가 없어 항목을 버린다 — ${projectPath}`);
        res.status(410).json({ ok: false, error: 'missing', entry, closedTabs: appStateGetClosedTabs() });
        broadcastSnapshot();
        return;
      }
      const info = graphManager.registerProject(projectPath);
      graphManager.showProject(info.name);
      res.json({ ok: true, entry, project: info, closedTabs: appStateGetClosedTabs() });
      broadcastSnapshot();
      saveCheckpoint();
    } catch (err) {
      logger.error('POST /api/closed-tabs/reopen failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /** DELETE /api/closed-tabs — 목록 비우기(메뉴의 "목록 지우기"). */
  app.delete('/api/closed-tabs', (_req, res) => {
    try {
      const removed = appStateClearClosedTabs();
      res.json({ ok: true, removed });
      if (removed > 0) broadcastSnapshot();
    } catch (err) {
      logger.error('DELETE /api/closed-tabs failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /**
   * §5.4 #14 — 사용자가 고른 폴더를 프로젝트로 등록하는 꼬리. [폴더 열기] 대화상자와 OS 폴더 우클릭(§4)이 함께 쓴다 —
   * 사용자의 명시 액션이라 닫아서 hidden 이던 프로젝트도 여기서 되살린다(훅 경로는 되살리지 않는다).
   */
  const openUserFolderAsProject = (
    selected: string,
    opts: { exact?: boolean } = {},
  ): ReturnType<typeof graphManager.registerProject> => {
    // §4 폴더 우클릭은 고른 그 폴더(`registerChosenFolder`) — [폴더 열기]는 종전대로 표식 루트로 올린다.
    const info = opts.exact ? graphManager.registerChosenFolder(selected) : graphManager.registerProject(selected);
    graphManager.showProject(info.name);
    broadcastSnapshot();
    saveCheckpoint();
    return info;
  };

  /** 렌더러가 탭을 고를 이름 — 같은 basename 이 둘 이상 열려 있으면 스냅샷의 `이름 (구분자)` 와 같아야 탭이 바뀐다. */
  const openedTabName = (info: { name: string; path: string }): string => graphManager.displayNameForPath(info.path) ?? info.name;

  /**
   * POST /api/projects/open-path `{ path }` — §4 OS 폴더 우클릭 [Vibisual에서 프로젝트 열기]. desktop main 이 in-process 로 부른다.
   * 대화상자 없이 받은 경로라 절대경로·실제 폴더인지 여기서 확인한다. 루프백 허용 목록에 없고, 두 겹으로 루프백 유입은 403.
   */
  app.post('/api/projects/open-path', (req, res) => {
    try {
      if (req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE) {
        res.status(403).json({ ok: false, error: 'open-path-not-allowed-from-loopback' });
        return;
      }
      const raw = (req.body as { path?: unknown } | undefined)?.path;
      if (typeof raw !== 'string' || raw.trim() === '' || !path.isAbsolute(raw.trim())) {
        res.status(400).json({ ok: false, error: 'absolute folder path required' });
        return;
      }
      const target = path.resolve(raw.trim());
      let isDir = false;
      try { isDir = fs.statSync(target).isDirectory(); } catch { /* 없음 */ }
      if (!isDir) {
        res.status(404).json({ ok: false, error: 'folder not found' });
        return;
      }
      const info = openUserFolderAsProject(target, { exact: true });
      res.json({ ok: true, project: info, displayName: openedTabName(info) });
    } catch (err) {
      logger.error('POST /api/projects/open-path failed', err);
      res.status(500).json({ ok: false, error: String(err) });
    }
  });

  /** GET /api/folder-context-menu — §4 옵션창이 보이는 등록 상태(desktop main 이 적은 결과). 데스크톱이 아니면 status=null. */
  app.get('/api/folder-context-menu', (_req, res) => {
    res.json({ enabled: folderContextMenu.wish().enabled, status: folderContextMenu.getStatus() });
  });

  /** POST /api/projects/open-folder — 모던 폴더 선택 다이얼로그 (IFileDialog COM) → 프로젝트 등록 */
  app.post('/api/projects/open-folder', (_req, res) => {
    /** 고른 경로를 프로젝트로 등록하고 응답까지 끝낸다 — 플랫폼별 선택기가 공유하는 꼬리. */
    const registerPicked = (selected: string): void => {
      try {
        const info = openUserFolderAsProject(selected);
        res.json({ ok: true, project: info, displayName: openedTabName(info) });
      } catch (regErr) {
        logger.error('Project registration failed', regErr);
        res.status(500).json({ ok: false, error: String(regErr) });
      }
    };

    // macOS / Linux — 아래 Windows 경로(IFileDialog COM)만 있으면 `powershell` 이 없어 ENOENT → 500 이고, FileMenu 가 그 실패를 삼켜 폴더 열기가 아무 일도 없는 버튼이 된다(프로젝트를 추가할 수단이 UI 에 없다).
    // 새 의존성 없이 OS 대화상자를 부른다: macOS 는 내장 `osascript`, Linux 는 `zenity` → `kdialog` 순.
    if (process.platform !== 'win32') {
      const attempts = process.platform === 'darwin'
        ? [{ cmd: 'osascript', args: ['-e', 'POSIX path of (choose folder with prompt "Select project folder")'] }]
        : [
            { cmd: 'zenity', args: ['--file-selection', '--directory', '--title=Select project folder'] },
            { cmd: 'kdialog', args: ['--getexistingdirectory', os.homedir()] },
          ];
      const runPicker = (i: number): void => {
        const a = attempts[i];
        if (!a) {
          // 셋 다 없다 — 여기서만은 조용히 삼키지 않는다(설치 안내를 그대로 올려 보낸다).
          logger.error('Folder picker unavailable: install zenity or kdialog');
          res.status(501).json({ ok: false, error: 'no folder picker available (install zenity or kdialog)' });
          return;
        }
        execFile(a.cmd, a.args, { timeout: 300000, encoding: 'utf-8' }, (err, stdout) => {
          // 그 도구 자체가 없으면 다음 후보로. (execFile 은 셸을 안 거치므로 ENOENT 로 온다.)
          if (err && (err.code === 'ENOENT' || err.code === 127)) {
            runPicker(i + 1);
            return;
          }
          // 취소는 실패가 아니다 — osascript 는 -128, zenity/kdialog 는 exit 1 로 나간다.
          if (err) {
            logger.info(`Folder picker (${a.cmd}) returned ${String(err.code)} — 취소로 처리`);
            res.json({ ok: false, cancelled: true });
            return;
          }
          // osascript 의 POSIX path 는 끝에 슬래시를 붙인다 — 그대로 두면 프로젝트 이름이 빈다.
          const selected = stdout.trim().replace(/\/+$/, '');
          if (!selected) {
            res.json({ ok: false, cancelled: true });
            return;
          }
          registerPicked(selected);
        });
      };
      runPicker(0);
      return;
    }

    // ─── Windows ───
    // IFileDialog COM 인터페이스로 모던 파일 탐색기 스타일 폴더 선택
    const csSource = `
  using System;
  using System.Runtime.InteropServices;
  using System.Text;
  using System.Threading;

  [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
  class FileOpenDialogRCW {}

  [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialog {
      [PreserveSig] int Show(IntPtr hwnd);
      void SetFileTypes(uint c, IntPtr f);
      void SetFileTypeIndex(uint i);
      void GetFileTypeIndex(out uint i);
      void Advise(IntPtr p, out uint c);
      void Unadvise(uint c);
      void SetOptions(uint o);
      void GetOptions(out uint o);
      void SetDefaultFolder(IShellItem i);
      void SetFolder(IShellItem i);
      IShellItem GetFolder();
      IShellItem GetCurrentSelection();
      void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string s);
      void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string s);
      void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string s);
      void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string s);
      void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string s);
      IShellItem GetResult();
  }

  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
      void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
      void GetParent(out IShellItem ppsi);
      void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
      void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
      void Compare(IShellItem psi, uint hint, out int piOrder);
  }

  public class FolderPicker {
      // 백그라운드 Node 서버가 d.Show(NULL owner) 로 모달을 띄우면 Windows 포그라운드
      // 잠금에 걸려 폴더 선택창이 VSCode/브라우저 뒤로 열린다. Show()는 블로킹이라
      // 호출 후 보정이 불가 → 별도 백그라운드 스레드가 이 프로세스의 다이얼로그 창을
      // 찾아 AttachThreadInput 우회로 강제 포그라운드 한다.
      [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc cb, IntPtr l);
      delegate bool EnumWindowsProc(IntPtr h, IntPtr l);
      [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
      [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
      [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
      [DllImport("user32.dll", CharSet = CharSet.Auto)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
      [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
      [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
      [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int n);
      [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
      [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool f);
      [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
      [DllImport("kernel32.dll")] static extern uint GetCurrentProcessId();
      [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
      [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
      [DllImport("user32.dll")] static extern bool MoveWindow(IntPtr h, int x, int y, int w, int ht, bool repaint);
      [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT p, uint flags);
      [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO mi);

      [StructLayout(LayoutKind.Sequential)] struct POINT { public int x; public int y; }
      [StructLayout(LayoutKind.Sequential)] struct RECT { public int left; public int top; public int right; public int bottom; }
      [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public int dwFlags; }

      // 다이얼로그 창을 현재 마우스 커서 위치(커서가 창 중앙)로 이동.
      // OS가 복원하는 "마지막 창 위치" 대신 사용자가 클릭한 자리에 뜨게 한다.
      // 커서가 속한 모니터 작업영역 안으로 클램프해 화면 밖으로 안 나가게 한다.
      static void PositionAtCursor(IntPtr h) {
          POINT pt;
          if (!GetCursorPos(out pt)) return;
          RECT wr;
          if (!GetWindowRect(h, out wr)) return;
          int w = wr.right - wr.left;
          int ht = wr.bottom - wr.top;
          int x = pt.x - w / 2;
          int y = pt.y - ht / 2;
          IntPtr mon = MonitorFromPoint(pt, 2); // MONITOR_DEFAULTTONEAREST
          MONITORINFO mi = new MONITORINFO();
          mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
          if (GetMonitorInfo(mon, ref mi)) {
              if (x < mi.rcWork.left) x = mi.rcWork.left;
              if (y < mi.rcWork.top) y = mi.rcWork.top;
              if (x + w > mi.rcWork.right) x = mi.rcWork.right - w;
              if (y + ht > mi.rcWork.bottom) y = mi.rcWork.bottom - ht;
          }
          MoveWindow(h, x, y, w, ht, true);
      }

      static void Force(IntPtr h) {
          IntPtr fg = GetForegroundWindow();
          uint fgpid;
          uint ftid = GetWindowThreadProcessId(fg, out fgpid);
          uint cur = GetCurrentThreadId();
          AttachThreadInput(cur, ftid, true);
          ShowWindow(h, 9); // SW_RESTORE
          BringWindowToTop(h);
          SetForegroundWindow(h);
          AttachThreadInput(cur, ftid, false);
      }

      static IntPtr FindDialog() {
          uint mypid = GetCurrentProcessId();
          IntPtr found = IntPtr.Zero;
          EnumWindows(delegate(IntPtr h, IntPtr l) {
              uint pid;
              GetWindowThreadProcessId(h, out pid);
              if (pid != mypid) return true;
              if (!IsWindowVisible(h)) return true;
              if (GetWindow(h, 4) != IntPtr.Zero) return true; // GW_OWNER=4 → 소유된 창 제외
              StringBuilder sb = new StringBuilder(64);
              GetClassName(h, sb, 64);
              if (sb.ToString() == "ConsoleWindowClass") return true; // PS 콘솔 제외
              found = h;
              return false;
          }, IntPtr.Zero);
          return found;
      }

      public static string Pick(string title) {
          Thread t = new Thread(delegate() {
              IntPtr dlg = IntPtr.Zero;
              for (int i = 0; i < 30 && dlg == IntPtr.Zero; i++) {
                  Thread.Sleep(120);
                  dlg = FindDialog();
              }
              if (dlg == IntPtr.Zero) return;
              Force(dlg);
              // 다이얼로그가 표시 직후 OS 저장 위치로 한 번 더 튀는 경우가 있어
              // 짧게 몇 번 더 커서 위치로 재배치한다.
              for (int j = 0; j < 4; j++) {
                  PositionAtCursor(dlg);
                  Thread.Sleep(70);
              }
          });
          t.IsBackground = true;
          t.Start();
          uint options;
          string pickedPath;
          IFileDialog d = (IFileDialog)new FileOpenDialogRCW();
          d.GetOptions(out options);
          d.SetOptions(options | 0x20);
          d.SetTitle(title);
          if (d.Show(IntPtr.Zero) != 0) return "__CANCELLED__";
          IShellItem r = d.GetResult();
          r.GetDisplayName(0x80058000, out pickedPath);
          return pickedPath;
      }
  }`;
    // [Console]::OutputEncoding 을 UTF-8 로 강제 — 기본 OEM 코드페이지(한국어 Windows=CP949 등)로 쓰면 한글·일어·중국어 경로가 Node utf8 디코딩에서 깨져, 부팅 때 ghost 로 제거되고 다음 실행에 탭이 사라진다.
    // PowerShell 내부는 UTF-16 이라 출력 단계만 UTF-8 로 맞춘다.
    const psScript = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n$OutputEncoding = [System.Text.Encoding]::UTF8\nAdd-Type -TypeDefinition @'\n${csSource}\n'@\nWrite-Output ([FolderPicker]::Pick('Select project folder'))`;
    const tmpFile = path.join(process.env['TEMP'] || '.', `vibisual-picker-${Date.now()}.ps1`);
    // BOM 포함 UTF-8 로 저장 — PowerShell 5.1 의 -File 은 BOM 없는 파일을 ANSI 로 해석할 수
    // 있어 (스크립트 본문이 ASCII 라 현재는 영향 없지만) 향후 비-ASCII 추가에도 안전하게 둔다.
    fs.writeFileSync(tmpFile, '﻿' + psScript, 'utf-8');
    execFile('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', tmpFile], { timeout: 120000, encoding: 'utf-8' }, (err, stdout) => {
      // 임시 파일 정리
      try { fs.unlinkSync(tmpFile); } catch { /* ignore */ }
      if (err) {
        logger.error('Folder picker failed', err);
        res.status(500).json({ ok: false, error: String(err) });
        return;
      }
      const selected = stdout.trim();
      if (!selected || selected === '__CANCELLED__') {
        res.json({ ok: false, cancelled: true });
        return;
      }
      registerPicked(selected);
    });
  });

  return { allProjectInfosForStorage };
}
