/**
 * macOS `self-install` — 직접 받아 직접 교체한다(SCENARIO §4 자동 업데이트 대체 항목).
 * electron-updater 에 맡기지 않는다 — Squirrel.Mac 이 적용 단계에서 서명 검증을 강제해 무서명 빌드는 반드시 실패한다(그 검증은 Squirrel 적용 경로 안에만 있다).
 * Gatekeeper 첫 실행 차단은 `com.apple.quarantine` 속성이 걸고, 그 속성은 받은 프로그램이 붙인다(브라우저는 붙이고 CLI·Node 는 안 붙인다 —
 * `smoke.yml` 이 재현하려고 `xattr -w` 로 손수 붙이는 이유). 무결성은 sha256 대조(자산 `digest` → 같은 릴리스의 `SHA256SUMS.txt` → 둘 다 없으면 설치 안 함)
 * — 전송 손상·중간자는 막지만 릴리스 자체가 바뀐 경우는 못 막아 서명 슬롯(`MAC_CODE_SIGNED`)은 남는다.
 */

import { promises as fs, constants as FS } from 'node:fs';
import { execFile, spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  MACHO_HEADER_PROBE_BYTES,
  isArchCompatible,
  macUpdateAssetName,
  readMachoArchs,
  type ProcessArch,
  type UpdateErrorCode,
} from '@vibisual/shared';
import { downloadFile, fetchText, type ProgressFn, type TransferOptions } from './updateDownload';

const execFileAsync = promisify(execFile);

const GITHUB_API_RELEASE = 'https://api.github.com/repos/Vibisual/vibisual/releases/tags';
/** 릴리스마다 함께 올라가는 체크섬 목록(`release.yml` 의 `Publish SHA256SUMS.txt`). */
const CHECKSUMS_ASSET = 'SHA256SUMS.txt';
/** 릴리스 조회·체크섬 목록 응답 상한(바이트). 실제로는 수십 KB 다. */
const MAX_TEXT_BYTES = 8 * 1024 * 1024;
/** `hdiutil`·`ditto` 상한(ms) — 멈추면 준비 중이 영영 안 풀린다. 보통 수 초~수십 초에 끝난다. */
const TOOL_TIMEOUT_MS = 10 * 60_000;

export interface StagedUpdate {
  /** 임시 위치에 꺼내 둔 새 `.app` 번들 경로. */
  stagedAppPath: string;
  /** 지울 임시 작업 폴더(교체가 끝나면 통째로 삭제). */
  workDir: string;
  /** 교체 대상 — 지금 돌고 있는 `.app` 번들 경로. */
  targetAppPath: string;
  version: string;
}

export type SelfInstallPrep =
  | { ok: true; staged: StagedUpdate }
  | { ok: false; code: UpdateErrorCode; message: string };

/** 시험이 바꿔 끼우는 바깥 세계. 앱은 비워 둔다. */
export interface SelfInstallIo extends Pick<TransferOptions, 'httpGet' | 'idleTimeoutMs'> {
  releaseApi?: string;
  tmpRoot?: string;
}

/**
 * 지금 돌고 있는 `.app` 번들 경로.
 * `exePath` 는 `…/Vibisual.app/Contents/MacOS/Vibisual` 이므로 세 칸 위가 번들이다.
 * 번들 구조가 아니면(개발 실행 등) null.
 */
export function resolveBundlePath(exePath: string): string | null {
  const bundle = path.resolve(exePath, '..', '..', '..');
  return bundle.endsWith('.app') ? bundle : null;
}

interface ReleaseAsset {
  name: string;
  url: string;
  size?: number;
  digest?: string;
}

function parseReleaseAssets(json: string): ReleaseAsset[] {
  const body: unknown = JSON.parse(json);
  const list = typeof body === 'object' && body !== null && 'assets' in body ? body.assets : null;
  if (!Array.isArray(list)) return [];
  return list.flatMap((raw: unknown): ReleaseAsset[] => {
    if (typeof raw !== 'object' || raw === null) return [];
    const a = raw as Record<string, unknown>;
    if (typeof a['name'] !== 'string' || typeof a['browser_download_url'] !== 'string') return [];
    return [{
      name: a['name'],
      url: a['browser_download_url'],
      size: typeof a['size'] === 'number' && a['size'] > 0 ? a['size'] : undefined,
      digest: typeof a['digest'] === 'string' ? a['digest'] : undefined,
    }];
  });
}

/**
 * 체크섬 목록에서 이 파일의 sha256 을 찾는다. 이름이 **정확히** 같은 줄만 본다 — arm64 와 Intel dmg 는 이름이 접미사 하나만 다르다.
 * 없거나 같은 이름에 다른 값이 둘이면 null(= 설치하지 않는다).
 */
export function sha256FromSums(sums: string, fileName: string): string | null {
  const found = new Set<string>();
  for (const line of sums.split(/\r?\n/)) {
    const m = /^([0-9a-f]{64}) [ *](.+)$/i.exec(line);
    if (m?.[1] && m[2] === fileName) found.add(m[1].toLowerCase());
  }
  const [only] = found;
  return found.size === 1 && only ? only : null;
}

type AssetLookup =
  | { ok: true; name: string; url: string; size?: number; sha256: string }
  | { ok: false; code: UpdateErrorCode; message: string };

/** GitHub 릴리스에서 이 아키텍처의 dmg 와 **대조할 해시**를 찾는다. 해시가 없으면 받기 전에 멈춘다. */
async function findAsset(
  version: string,
  arch: ProcessArch,
  releaseApi: string,
  net: TransferOptions,
): Promise<AssetLookup> {
  const want = macUpdateAssetName(version, arch);
  const read = async (what: string, url: string, accept?: string): Promise<string> => {
    try {
      return await fetchText(url, { ...net, maxBytes: MAX_TEXT_BYTES, accept });
    } catch (err) {
      throw new Error(`${what} failed (${err instanceof Error ? err.message : String(err)})`);
    }
  };
  const assets = parseReleaseAssets(
    await read('release lookup', `${releaseApi}/v${version.replace(/^v/, '')}`, 'application/vnd.github+json'),
  );
  const asset = assets.find((a) => a.name === want);
  // 이 릴리스에 **내 아키텍처 파일이 없는** 경우를 여기서 잡는다. 다른 파일로 대신 받지 않는다 —
  // 그것이 정확히 Apple Silicon 에 Intel 빌드를 까는 길이다.
  if (!asset) {
    return {
      ok: false,
      code: 'download-failed',
      message: `${want} is not in release v${version} (this architecture was not published)`,
    };
  }
  const { name, url, size, digest } = asset;
  // 접두사가 있으면 값이 망가졌어도 그대로 대조한다(반드시 불일치) — 망가진 digest 가 다른 길을 열면 안 된다.
  if (digest?.startsWith('sha256:')) return { ok: true, name, url, size, sha256: digest.slice('sha256:'.length) };

  // 목록은 **같은 릴리스의 자산**에서만 가져온다 — 다른 자리의 목록은 이 파일을 보증하지 않는다.
  const sumsAsset = assets.find((a) => a.name === CHECKSUMS_ASSET);
  const sha256 = sumsAsset ? sha256FromSums(await read(CHECKSUMS_ASSET, sumsAsset.url), name) : null;
  if (!sha256) {
    return { ok: false, code: 'checksum-missing', message: `no published sha256 for ${name} in release v${version}` };
  }
  return { ok: true, name, url, size, sha256 };
}

/** `hdiutil attach` 출력에서 마운트 지점을 뽑는다. 탭으로 갈린 마지막 칸이 경로다. */
export function parseMountPoint(hdiutilStdout: string): string | null {
  for (const line of hdiutilStdout.split('\n')) {
    const idx = line.indexOf('/Volumes/');
    if (idx !== -1) return line.slice(idx).trim();
  }
  return null;
}

/**
 * 새 버전을 받아 검사하고 임시 위치에 꺼내 둔다. **교체는 하지 않는다** —
 * 여기서 실패하면 앱은 종전 버전 그대로 산다.
 */
export async function prepareSelfInstall(opts: {
  version: string;
  arch: ProcessArch;
  exePath: string;
  onProgress?: ProgressFn;
  /** 취소(앱 종료) — 받던 것을 끊고 임시 폴더를 지운다. */
  signal?: AbortSignal;
  io?: SelfInstallIo;
}): Promise<SelfInstallPrep> {
  const { version, arch, exePath, onProgress, signal, io = {} } = opts;
  const net: TransferOptions = { signal, httpGet: io.httpGet, idleTimeoutMs: io.idleTimeoutMs };

  const targetAppPath = resolveBundlePath(exePath);
  if (!targetAppPath) {
    return { ok: false, code: 'install-failed', message: `not an .app bundle: ${exePath}` };
  }

  // 교체는 부모 폴더에서 rename 두 번으로 한다 — 그 폴더에 쓸 수 없으면 시작할 이유가 없다.
  // 170MB 를 받은 **뒤에** 권한이 없다고 알리는 것은 사용자 시간을 버리는 것이다.
  const parent = path.dirname(targetAppPath);
  try {
    await fs.access(parent, FS.W_OK);
  } catch {
    return { ok: false, code: 'not-writable', message: `no write permission: ${parent}` };
  }

  let workDir: string | null = null;
  let mountPoint: string | null = null;
  /** 지금 단계에서 던져지면 쓸 사유. */
  let failCode: UpdateErrorCode = 'download-failed';

  const cleanup = async (): Promise<void> => {
    if (mountPoint) {
      // 떼지 못한 채 남기면 다음 시도가 같은 자리에서 막힌다(release.yml 의 hdiutil 항목과 같은 뿌리).
      await execFileAsync('hdiutil', ['detach', '-force', mountPoint], { timeout: TOOL_TIMEOUT_MS }).catch(() => undefined);
    }
    if (workDir) await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  };

  try {
    const found = await findAsset(version, arch, io.releaseApi ?? GITHUB_API_RELEASE, net);
    if (!found.ok) return found;

    workDir = await fs.mkdtemp(path.join(io.tmpRoot ?? os.tmpdir(), 'vibisual-update-'));
    const dmgPath = path.join(workDir, found.name);
    const actual = await downloadFile(found.url, dmgPath, { ...net, expectedBytes: found.size, onProgress });

    if (actual !== found.sha256.toLowerCase()) {
      await cleanup();
      return {
        ok: false,
        code: 'checksum-mismatch',
        message: `sha256 mismatch: expected ${found.sha256}, got ${actual}`,
      };
    }

    signal?.throwIfAborted();
    failCode = 'mount-failed';
    const { stdout } = await execFileAsync(
      'hdiutil',
      ['attach', '-nobrowse', '-readonly', '-noverify', dmgPath],
      { timeout: TOOL_TIMEOUT_MS },
    );
    mountPoint = parseMountPoint(stdout);
    if (!mountPoint) {
      await cleanup();
      return { ok: false, code: 'mount-failed', message: `no mount point in hdiutil output: ${stdout.trim()}` };
    }

    const entries = await fs.readdir(mountPoint);
    const appName = entries.find((e) => e.endsWith('.app'));
    if (!appName) {
      await cleanup();
      return { ok: false, code: 'mount-failed', message: `no .app inside ${mountPoint}` };
    }
    const mountedApp = path.join(mountPoint, appName);

    // ── 아키텍처 안전장치 ────────────────────────────────────────────────
    // 파일 이름도 피드도 믿지 않는다. 번들 안 실행본의 Mach-O 헤더를 직접 읽는다.
    const execName = path.basename(appName, '.app');
    const machoPath = path.join(mountedApp, 'Contents', 'MacOS', execName);
    let head: Buffer;
    try {
      const fh = await fs.open(machoPath, 'r');
      try {
        const buf = Buffer.alloc(MACHO_HEADER_PROBE_BYTES);
        const { bytesRead } = await fh.read(buf, 0, MACHO_HEADER_PROBE_BYTES, 0);
        head = buf.subarray(0, bytesRead);
      } finally {
        await fh.close();
      }
    } catch (err) {
      await cleanup();
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, code: 'arch-mismatch', message: `cannot read ${machoPath}: ${message}` };
    }

    const archs = readMachoArchs(head);
    if (!isArchCompatible(archs, arch)) {
      await cleanup();
      return {
        ok: false,
        code: 'arch-mismatch',
        // 사용자에게 보이는 문구는 i18n 이 고르고, 이 원문은 진단 로그로 간다.
        message: `downloaded bundle is [${archs.join(', ') || 'unreadable'}] but this app runs ${arch}`,
      };
    }

    // 마운트된 볼륨은 곧 떼므로 여기서 임시 폴더로 꺼내 둔다.
    // `ditto` 를 쓰는 이유: 번들의 심볼릭 링크·확장 속성·권한을 그대로 옮긴다(`cp -R` 은 어긋난다).
    failCode = 'install-failed';
    const stagedAppPath = path.join(workDir, appName);
    await execFileAsync('ditto', [mountedApp, stagedAppPath], { timeout: TOOL_TIMEOUT_MS });

    await execFileAsync('hdiutil', ['detach', mountPoint], { timeout: TOOL_TIMEOUT_MS }).catch(async () => {
      await execFileAsync('hdiutil', ['detach', '-force', mountPoint as string], { timeout: TOOL_TIMEOUT_MS }).catch(() => undefined);
    });
    mountPoint = null;

    // dmg 자체는 더 필요 없다 — 170MB 를 교체가 끝날 때까지 들고 있을 이유가 없다.
    await fs.rm(dmgPath, { force: true }).catch(() => undefined);

    signal?.throwIfAborted();
    return { ok: true, staged: { stagedAppPath, workDir, targetAppPath, version } };
  } catch (err) {
    await cleanup();
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, code: failCode, message };
  }
}

/**
 * 꺼내 둔 번들로 지금 교체한다. 종료 정리를 마치고 `app.exit()` 직전에 한 번만 부른다.
 * 살아 있는 자기 자신을 덮어쓰지 않는다 — 분리된 셸이 우리 pid 가 사라지길 기다려 교체한다(Windows NSIS 와 같은 구조).
 * 교체는 부모 폴더 안 rename 두 번, 실패하면 원래 번들을 되돌린다(도중에 앱이 통째로 사라지는 것이 가장 나쁘다).
 */
export function runSwap(staged: StagedUpdate, pid: number): boolean {
  const script = [
    '#!/bin/sh',
    'set -u',
    'TARGET="$1"; STAGED="$2"; WORK="$3"; PID="$4"',
    '# ① 우리 프로세스가 실제로 사라질 때까지 기다린다(최대 60초).',
    'i=0',
    'while kill -0 "$PID" 2>/dev/null && [ "$i" -lt 600 ]; do sleep 0.1; i=$((i+1)); done',
    'sleep 0.5',
    '# ② 같은 폴더에 새 번들을 먼저 놓는다 — 교체 창을 rename 두 번으로 줄인다.',
    'NEW="$TARGET.new"',
    'rm -rf "$NEW" "$TARGET.old"',
    'if ! ditto "$STAGED" "$NEW"; then rm -rf "$NEW"; rm -rf "$WORK"; open "$TARGET"; exit 1; fi',
    '# ③ 혹시 모를 격리 속성 제거(우리가 받았으므로 원래 없다 — 방어적).',
    'xattr -cr "$NEW" 2>/dev/null || true',
    '# ④ 두 번의 rename. 두 번째가 실패하면 원래 것을 되돌린다.',
    'if ! mv "$TARGET" "$TARGET.old"; then rm -rf "$NEW"; rm -rf "$WORK"; open "$TARGET"; exit 1; fi',
    'if ! mv "$NEW" "$TARGET"; then mv "$TARGET.old" "$TARGET"; rm -rf "$NEW" "$WORK"; open "$TARGET"; exit 1; fi',
    'rm -rf "$TARGET.old" "$WORK"',
    '# ⑤ 새 버전으로 되살린다.',
    'open "$TARGET"',
  ].join('\n');

  try {
    const child = spawn('/bin/sh', ['-c', script, 'sh', staged.targetAppPath, staged.stagedAppPath, staged.workDir, String(pid)], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}
