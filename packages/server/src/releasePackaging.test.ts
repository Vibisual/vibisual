import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readServerSource } from './serverSource.testHelpers.js';

/**
 * 배포 산출물이 Windows 밖에서도 도는지 기계가 지킨다 — 전부 "CI 는 초록인데 연 사람만 아는" 실패 부류다. 되돌아가면 여기서 넘어진다.
 * 실패를 "예상된 것"으로 주석에 적지 마라 — 그 실패는 조사되지 않는다(mac 잡이 "서명 없음" 설명 뒤에서 실제로는 아이콘 크기로 연속 실패했다).
 */

const REPO = path.resolve(__dirname, '../../..');
const read = (rel: string): string => fs.readFileSync(path.join(REPO, rel), 'utf8');

describe('release packaging — mac/linux', () => {
  it('DEB 의존성은 기존 Electron 기본 목록과 t64 전후 ALSA를 포함한다', () => {
    const deb = read('packages/desktop/electron-builder.yml').split('\ndeb:')[1]!.split('\nrpm:')[0]!;
    const depends = [...deb.matchAll(/^ {4}- (.+)$/gm)].map((match) => match[1]!.trim());
    // electron-builder 24 customDepends replaces defaults; adding only ALSA would drop GTK/NSS/etc.
    expect(depends).toEqual([
      'libgtk-3-0', 'libnotify4', 'libnss3', 'libxss1', 'libxtst6', 'xdg-utils',
      'libatspi2.0-0', 'libuuid1', 'libsecret-1-0', 'libasound2t64 | libasound2',
    ]);
  });

  it('RPM 의존성은 기존 Electron 기본 목록과 ALSA를 포함한다', () => {
    const rpm = read('packages/desktop/electron-builder.yml').split('\nrpm:')[1]!.split('\npublish:')[0]!;
    const depends = [...rpm.matchAll(/^ {4}- (.+)$/gm)].map((match) => match[1]!.trim());
    expect(depends).toEqual([
      'gtk3', 'libnotify', 'nss', 'libXScrnSaver', 'libXtst', 'xdg-utils', 'at-spi2-core', 'libuuid', 'alsa-lib',
    ]);
  });

  it('TypeScript 입력은 대소문자를 접어도 .ts/.tsx 기본 경로가 겹치지 않는다', () => {
    // Windows/macOS에서는 sessionMemoHistory.test.ts가 SessionMemoHistory.test.tsx를
    // 소스 목록에서 가려 로컬 typecheck가 통과했고, Linux에서만 TSX의 오류가 드러났다.
    // 컴파일러의 선택 결과 대신 실제 파일을 세어 모든 OS에서 같은 입력을 검사하게 한다.
    const byStem = new Map<string, string[]>();
    const visit = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) visit(full);
        else if (entry.isFile() && /\.tsx?$/i.test(entry.name)) {
          const relative = path.relative(REPO, full).replace(/\\/g, '/');
          const stem = relative.replace(/\.tsx?$/i, '').toLowerCase();
          byStem.set(stem, [...(byStem.get(stem) ?? []), relative]);
        }
      }
    };
    for (const entry of fs.readdirSync(path.join(REPO, 'packages'), { withFileTypes: true })) {
      const src = path.join(REPO, 'packages', entry.name, 'src');
      if (entry.isDirectory() && fs.existsSync(src)) visit(src);
    }
    const collisions = [...byStem.values()].filter((files) => files.length > 1);
    expect(collisions, '동일한 대소문자 무시 경로의 .ts/.tsx는 TypeScript 입력을 가린다').toEqual([]);
  });

  it('afterPack 은 리소스 경로를 electron-builder 에 물어본다 (mac 의 리소스는 .app 안이다)', () => {
    const src = read('packages/desktop/build/after-pack.cjs');
    // mac 리소스 디렉터리는 <appOutDir>/<Product>.app/Contents/Resources 다. appOutDir 아래 'resources' 를 박으면 mac 에서만 .app 바깥에 복사되고
    // (없으면 mkdir 해 경고도 없다) 서버 dist·전이 의존성이 빠진 dmg 가 초록 CI 로 발행된다.
    expect(src).toContain('getResourcesDir');
    expect(src).not.toContain("join(appOutDir, 'resources', 'app'");
  });

  it('mac 타깃에 arch 를 못 박지 않는다 (못 박으면 CLI --arm64/--x64 가 무시된다)', () => {
    const yml = read('packages/desktop/electron-builder.yml');
    const macBlock = yml.slice(yml.indexOf('\nmac:'), yml.indexOf('\nlinux:'));
    expect(macBlock).toContain('dmg');
    // electron-builder 의 computeArchToTargetNamesMap 은 타깃에 적힌 arch 를 CLI 플래그보다
    // 우선한다 — 여기에 arch 를 적어 두면 러너를 아키텍처별로 갈라도 두 잡이 똑같이
    // 두 아키텍처를 다 뽑아, Intel 용 dmg 안에 arm64 네이티브가 들어간다.
    const pinned = macBlock
      .split('\n')
      .filter((line) => !line.trim().startsWith('#') && line.includes('arch:'));
    expect(pinned).toEqual([]);
  });

  it('mac 은 아키텍처마다 그 아키텍처의 러너에서 짓는다', () => {
    const wf = read('.github/workflows/release.yml');
    // 한 러너에서 두 아키텍처를 뽑으면 두 dmg 가 **같은 node_modules** 를 쓰는데, koffi 처럼
    // 설치 시점의 플랫폼·아키텍처 것만 깔리는(@koromix/koffi-<platform>-<arch>) 네이티브가
    // 있어 반대편 아키텍처에서는 제 바이너리를 못 찾고 main 이 뜨자마자 죽는다.
    const armIdx = wf.indexOf('- os: macos-latest');
    const intelIdx = wf.indexOf('- os: macos-15-intel');
    expect(armIdx).toBeGreaterThan(-1);
    expect(intelIdx).toBeGreaterThan(-1);
    expect(wf.slice(armIdx, armIdx + 200)).toContain('release:mac:arm64');
    expect(wf.slice(intelIdx, intelIdx + 200)).toContain('release:mac:x64');
  });

  it('mac 서명 값을 electron-builder 가 읽는 이름으로 env 에 두지 않는다', () => {
    const wf = read('.github/workflows/release.yml');
    const live = wf.split('\n').filter((line) => !line.trim().startsWith('#'));
    // 없는 시크릿을 GitHub 은 빈 문자열로 넣고, electron-builder 는 `cscLink == null` 만 걸러 그것을 projectDir 로 풀어
    // `⨯ <projectDir> not a file` 로 죽는다(mac 잡만 죽고 win·linux 는 발행돼 릴리스가 "성공"으로 보인다).
    // 셸 가드(`[ -n "${MAC_CSC_LINK:-}" ]`)가 있어도 env 에 이름이 있으면 electron-builder 가 가드를 거치지 않고 직접 읽는다.
    for (const name of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID']) {
      const leaked = live.some((line) => new RegExp(`^\\s{2,}${name}:`).test(line));
      expect(leaked, `${name} 을 env: 에 직접 두면 빈 시크릿이 빈 문자열로 새어 들어간다`).toBe(false);
    }
    // 대신 MAC_ 접두사로 받아 두고, 비어 있지 않을 때만 electron-builder 의 이름으로 넘긴다.
    expect(wf).toContain('MAC_CSC_LINK: ${{ secrets.MAC_CSC_LINK }}');
    expect(wf).toContain('export CSC_LINK="$MAC_CSC_LINK"');
  });

  it('mac 잡 실패를 continue-on-error 로 덮지 않는다', () => {
    const wf = read('.github/workflows/release.yml');
    const live = wf.split('\n').filter((line) => !line.trim().startsWith('#'));
    expect(live.some((line) => line.includes('continue-on-error'))).toBe(false);
  });

  it('아키텍처별 mac 릴리스 스크립트가 실제로 있다', () => {
    const root = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    const desktop = JSON.parse(read('packages/desktop/package.json')) as { scripts: Record<string, string> };
    expect(root.scripts['release:mac:arm64']).toContain('publish:mac:arm64');
    expect(root.scripts['release:mac:x64']).toContain('publish:mac:x64');
    expect(desktop.scripts['publish:mac:arm64']).toContain('--arm64');
    expect(desktop.scripts['publish:mac:x64']).toContain('--x64');
  });

  it('afterPack 이 node-pty spawn-helper 의 실행 권한을 되돌린다 (mac 터미널 전체가 여기 걸린다)', () => {
    const src = read('packages/desktop/build/after-pack.cjs');
    // npm 은 tarball 파일 모드를 644 로 누르고 node-pty 는 되돌리지 않는다. macOS node-pty 는 이 helper 를 실행해 제어 터미널을 얻으므로
    // 권한이 없으면 모든 pty.spawn 이 `posix_spawnp failed.` 로 죽는다(로그인 창·CMD 버블·실행 런처가 안 뜬다, 실기 확인).
    expect(src).toContain('spawn-helper');
    expect(src).toContain('0o755');
    // 실패를 삼키면 알맹이 빠진 dmg 가 초록 CI 를 달고 나간다 — 못 고치면 빌드를 세운다.
    const fn = src.slice(src.indexOf('function restoreSpawnHelperExecBit'));
    expect(fn).toContain('throw new Error');
  });

  // 파일 모드는 Windows 에 없다 — 실제 권한 확인은 CI 의 ubuntu/macOS 잡에서 돈다.
  const itPosix = process.platform === 'win32' ? it.skip : it;
  itPosix('644 로 들어온 spawn-helper 를 (중첩 사본까지) 755 로 고친다', () => {
    const requireCjs = createRequire(import.meta.url);
    const { restoreSpawnHelperExecBit } = requireCjs(
      path.join(REPO, 'packages/desktop/build/after-pack.cjs'),
    ) as { restoreSpawnHelperExecBit: (resourcesDir: string, platform: string) => void };

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vib-afterpack-'));
    const put = (rel: string): string => {
      const p = path.join(tmp, rel);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, 'x');
      fs.chmodSync(p, 0o644);
      return p;
    };
    const top = put('app/node_modules/node-pty/prebuilds/darwin-x64/spawn-helper');
    // @vibisual/server 아래로도 한 벌 더 들어온다 — 한 곳만 고치면 나머지가 남는다.
    const nested = put('app/node_modules/@vibisual/server/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper');
    const untouched = put('app/node_modules/node-pty/prebuilds/win32-x64/pty.node');

    try {
      restoreSpawnHelperExecBit(tmp, 'darwin');
      expect(fs.statSync(top).mode & 0o111).toBeGreaterThan(0);
      expect(fs.statSync(nested).mode & 0o111).toBeGreaterThan(0);
      // helper 가 아닌 것은 건드리지 않는다(실행 권한을 무차별로 뿌리지 않는다).
      expect(fs.statSync(untouched).mode & 0o111).toBe(0);

      // Windows 빌드에는 helper 자체가 없다 — 헛일하지 않는다.
      fs.chmodSync(top, 0o644);
      restoreSpawnHelperExecBit(tmp, 'win32');
      expect(fs.statSync(top).mode & 0o111).toBe(0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('터미널 생성 경로에 spawn-helper 권한 방벽이 있다', () => {
    const src = read('packages/desktop/src/main/terminalManager.ts');
    // 패키징을 빠져나온 배치(로컬 설치·손으로 옮긴 앱)까지 구하는 마지막 그물.
    expect(src).toContain('ensureSpawnHelperExecutable');
    // 반드시 spawn **앞**에서 불려야 한다 — 뒤면 첫 터미널은 그대로 실패한다.
    expect(src.indexOf('ensureSpawnHelperExecutable();')).toBeLessThan(src.indexOf('pty.spawn('));
    // win32 는 helper 자체가 없다(ConPTY) — 헛일하지 않게 갈라져 있어야 한다.
    expect(src).toContain("platform === 'win32' || spawnHelperChecked");
  });

  it('폴더 열기는 mac/Linux 에도 길이 있다', () => {
    const src = readServerSource();
    const start = src.indexOf("app.post('/api/projects/open-folder'");
    expect(start).toBeGreaterThan(-1);
    // Windows 경로(IFileDialog COM)가 유일한 구현이면 mac/Linux 에서는 powershell 이 없어
    // 500 이 되고, 클라이언트가 그 실패를 조용히 삼켜 **아무 반응 없는 버튼**이 된다
    // = 그 두 플랫폼에는 프로젝트를 추가할 수단이 UI 에 남지 않는다.
    const head = src.slice(start, start + 6000);
    expect(head).toContain('osascript'); // macOS 내장
    expect(head).toContain('zenity'); // Linux — GNOME 계열
    expect(head).toContain('kdialog'); // Linux — KDE 계열
  });
});

/**
 * §4 — 발행은 실기 검증을 통과한 결과여야 한다. 검증이 발행 뒤에 있으면 무엇을 찾든 늦다(설치기가 `0xC0000005` 로 죽는 판이 이미 공개된 적이 있다).
 * 자산은 draft 로 올리고(업데이터는 draft 를 못 읽는다) 4종 러너 실기 설치 + 자산 11종 검사를 통과해야 공개로 바꾼다.
 * 아래 검사가 그 순서를 잠근다 — 한 줄(예: `releaseType` 을 `release` 로)만 바꿔도 게이트 전체가 사라진다.
 */
describe('Windows 설치 프로그램 — 새 설치가 가끔 죽지 않는다', () => {
  // electron-builder 24.13.3 multiUser.nsh 는 새 설치(이전 설치 위치 없음)에서 기본 폴더 문자열을 `*$2(&w${NSIS_MAX_STRLEN} .s)` 로 읽는다 —
  // NSIS_MAX_STRLEN=8192 라 짧은 문자열 뒤 16KB 를 복사해, 힙 배치가 나쁘면 System.dll(+0x1581)이 0xC0000005 로 죽는다
  // (2026-09-13 스모크 23회 중 6회). 처음 설치하는 사람이 맞는 실패다. build/installer.nsh 의 preInit 이 그 줄을 비껴간다.
  const OVERREAD = '(&w${NSIS_MAX_STRLEN} .s)';
  const NSH = 'packages/desktop/build/installer.nsh';
  const codeOf = (src: string): string =>
    src
      .split(/\r?\n/)
      .filter((line) => !/^\s*[;#]/.test(line))
      .join('\n');

  it('nsis.include 가 설치 스크립트를 가리키고, 그 파일이 있다', () => {
    const yml = read('packages/desktop/electron-builder.yml');
    const nsisBlock = yml.slice(yml.indexOf('\nnsis:'), yml.indexOf('\nmac:'));
    expect(nsisBlock).toMatch(/^\s+include:\s*build\/installer\.nsh\s*$/m);
    expect(fs.existsSync(path.join(REPO, NSH))).toBe(true);
  });

  it('preInit 은 이전 설치 위치가 비었을 때만 기본 폴더를 먼저 적고, 문제의 읽기를 쓰지 않는다', () => {
    const code = codeOf(read(NSH));
    expect(code).toContain('!macro preInit');
    // 제거 프로그램을 만드는 단계는 빌드 기계에서 실행된다 — 거기서 레지스트리를 건드리면 안 된다.
    expect(code).toContain('!ifndef BUILD_UNINSTALLER');
    expect(code).toContain('lstrcpynW');
    expect(code).not.toContain(OVERREAD);
    // 이미 깔린 사람의 위치를 덮지 않는다 — 쓰기는 "비었는가" 분기 안에만 있다.
    const readAt = code.indexOf('ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation');
    const ifAt = code.indexOf('${If} $0 == ""');
    const writeAt = code.indexOf('WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$0\\${APP_FILENAME}"');
    expect(readAt).toBeGreaterThan(-1);
    expect(ifAt).toBeGreaterThan(readAt);
    expect(writeAt).toBeGreaterThan(ifAt);
    expect(code.indexOf('WriteRegStr')).toBe(writeAt);
  });

  it('템플릿이 preInit 을 문제의 읽기보다 먼저 부르고, 적어 둔 값이 있으면 그 읽기를 건너뛴다', () => {
    // 비껴가기가 성립하는 두 전제를 **실제로 설치된** electron-builder 템플릿에서 잰다.
    // electron-builder 를 올려 순서가 바뀌면 여기서 넘어진다 — 그때 installer.nsh 를 다시 본다.
    const fromDesktop = createRequire(path.join(REPO, 'packages/desktop/package.json'));
    const builderPkg = fs.realpathSync(fromDesktop.resolve('electron-builder/package.json'));
    const libRoot = path.dirname(createRequire(builderPkg).resolve('app-builder-lib/package.json'));
    const nsi = fs.readFileSync(path.join(libRoot, 'templates/nsis/installer.nsi'), 'utf8');
    const multiUser = fs.readFileSync(path.join(libRoot, 'templates/nsis/multiUser.nsh'), 'utf8');

    const initAt = nsi.indexOf('Function .onInit');
    const onInit = nsi.slice(initAt, nsi.indexOf('FunctionEnd', initAt));
    expect(onInit.indexOf('!insertmacro preInit')).toBeGreaterThan(-1);
    expect(onInit.indexOf('!insertmacro preInit')).toBeLessThan(onInit.indexOf('!insertmacro initMultiUser'));

    const macroAt = multiUser.indexOf('!macro setInstallModePerUser');
    const perUser = multiUser.slice(macroAt, multiUser.indexOf('!macroend', macroAt));
    expect(macroAt).toBeGreaterThan(-1);
    if (perUser.includes(OVERREAD)) {
      // 결함이 있는 판이면 — 레지스트리 값이 있을 때 그 읽기가 else 쪽에 있어야 비껴가기가 먹힌다.
      const readAt = perUser.indexOf('ReadRegStr $perUserInstallationFolder HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation');
      expect(readAt).toBeGreaterThan(-1);
      expect(perUser.indexOf(OVERREAD)).toBeGreaterThan(perUser.indexOf('${else}', readAt));
    }
  });
});

/**
 * 설치 동의 화면 — 설치 언어를 고른 뒤 그 언어의 사용권 계약에 동의해야 설치한다. 셋이 한 몸이다:
 * ① electron-builder.yml `nsis.installerLanguages` ② build/installer.nsh `LicenseLangString`(언어마다 약관 하나 — 빠지면 -WX 로 Windows 빌드가 멈춘다)
 * ③ build/license/license_<언어>.txt — UTF-8 BOM(없으면 ANSI 로 읽혀 한중일 글자가 깨진 채 빌드는 초록).
 * 약관을 buildResources(resources/)에 license_*.txt 로 두지 마라 — dmg 에 동의 창이 붙어 `hdiutil attach` 가 멈춘다(mac 자체 업데이트·스모크).
 */
describe('설치 동의 화면 — 언어를 고르고, 그 언어의 약관에 동의해야 설치한다', () => {
  const YML = 'packages/desktop/electron-builder.yml';
  const NSH = 'packages/desktop/build/installer.nsh';
  const LICENSE_DIR = 'packages/desktop/build/license';
  const fromDesktop = createRequire(path.join(REPO, 'packages/desktop/package.json'));
  const libRoot = (): string => {
    const builderPkg = fs.realpathSync(fromDesktop.resolve('electron-builder/package.json'));
    return path.dirname(createRequire(builderPkg).resolve('app-builder-lib/package.json'));
  };
  const codeOf = (src: string): string =>
    src
      .split(/\r?\n/)
      .filter((line) => !/^\s*[;#]/.test(line))
      .join('\n');
  const nsisBlock = (): string => {
    const yml = read(YML);
    return yml.slice(yml.indexOf('\nnsis:'), yml.indexOf('\nmac:'));
  };
  const installerLanguages = (): string[] => {
    const block = nsisBlock();
    const at = block.indexOf('installerLanguages:');
    expect(at).toBeGreaterThan(-1);
    const langs: string[] = [];
    for (const line of block.slice(at).split(/\r?\n/).slice(1)) {
      if (/^\s*#/.test(line)) continue;
      const m = /^\s+-\s+([A-Za-z]{2}_[A-Za-z]{2})\s*$/.exec(line);
      if (!m) break;
      langs.push(m[1]!);
    }
    return langs;
  };
  /** installer.nsh 의 `LicenseLangString MUILicense <번호> "...license_<언어>.txt"` 줄들. */
  const licenseLines = (): Array<{ id: number; lang: string }> => {
    const code = codeOf(read(NSH));
    const re = /LicenseLangString\s+MUILicense\s+(\d+)\s+"\$\{PROJECT_DIR\}\\build\\license\\license_([A-Za-z]{2}_[A-Za-z]{2})\.txt"/g;
    return [...code.matchAll(re)].map((m) => ({ id: Number(m[1]), lang: m[2]! }));
  };

  it('언어 선택 창을 켜고, 맨 앞(OS 언어가 목록에 없을 때의 기본)은 English 다', () => {
    expect(nsisBlock()).toMatch(/^\s+displayLanguageSelector:\s*true\s*$/m);
    const langs = installerLanguages();
    expect(langs[0]).toBe('en_US');
    expect(langs).toContain('ko_KR');
    expect(new Set(langs).size).toBe(langs.length);
  });

  it('언어마다 약관 파일이 있고, UTF-8 BOM · CRLF 이다', () => {
    for (const lang of installerLanguages()) {
      const file = path.join(REPO, LICENSE_DIR, `license_${lang}.txt`);
      expect(fs.existsSync(file), file).toBe(true);
      const bytes = fs.readFileSync(file);
      expect([...bytes.subarray(0, 3)], `${lang}: UTF-8 BOM`).toEqual([0xef, 0xbb, 0xbf]);
      expect(bytes.length, `${lang}: 비어 있다`).toBeGreaterThan(1000);
      // 줄끝은 .gitattributes(eol=crlf)가 체크아웃마다 CRLF 로 고정한다 — 그 규칙이 빠지면 여기서 넘어진다.
      expect(bytes.toString('utf8').replace(/\r\n/g, '').includes('\n'), `${lang}: CRLF 가 아닌 줄끝`).toBe(false);
    }
  });

  it('licensePage 가 실린 언어마다 정확히 한 번, electron-builder 의 언어 번호로 그 파일을 가리킨다', () => {
    const { lcid } = fromDesktop(path.join(libRoot(), 'out/util/langs.js')) as { lcid: Record<string, number> };
    const lines = licenseLines();
    const langs = installerLanguages();
    // 실린 언어와 약관 줄이 같은 집합이다 — 한쪽만 늘리면 -WX 로 빌드가 멈춘다.
    expect(lines.map((l) => l.lang).sort()).toEqual([...langs].sort());
    for (const { id, lang } of lines) {
      // es_ES 는 SpanishInternational(3082) — 번호가 어긋나면 그 언어 표에 약관이 없다는 경고가 난다.
      expect(id, lang).toBe(lcid[lang]);
    }
    expect(new Set(lines.map((l) => l.id)).size).toBe(lines.length);
  });

  it('동의는 체크해야 켜지는 칸이고, 코드페이지가 다른 언어도 고를 수 있다', () => {
    const code = codeOf(read(NSH));
    const at = code.indexOf('!macro licensePage');
    expect(at).toBeGreaterThan(-1);
    const body = code.slice(at, code.indexOf('!macroend', at));
    expect(body).toContain('!define MUI_LICENSEPAGE_CHECKBOX');
    expect(body).toContain('!insertmacro MUI_PAGE_LICENSE "$(MUILicense)"');
    expect(body.indexOf('!define MUI_LICENSEPAGE_CHECKBOX')).toBeLessThan(body.indexOf('MUI_PAGE_LICENSE'));
    // 이 정의가 없으면 LangDLL 이 시스템 코드페이지로 걸러 한국어 Windows 에서 일본어·중국어·유럽어가 사라진다.
    expect(code).toMatch(/^!define MUI_LANGDLL_ALLLANGUAGES\s*$/m);
  });

  it('약관 파일은 buildResources 에 없다 (있으면 dmg 에 동의 창이 붙어 맥 자체 업데이트가 멈춘다)', () => {
    const m = /^\s+buildResources:\s*(\S+)\s*$/m.exec(read(YML));
    expect(m).not.toBeNull();
    const dir = path.join(REPO, 'packages/desktop', m![1]!);
    const offenders = fs.existsSync(dir)
      ? fs.readdirSync(dir).filter((name) => /^(license|eula)[_.].*\.(txt|rtf|html)$/i.test(name))
      : [];
    expect(offenders).toEqual([]);
    // nsis.license 로 파일 하나를 지정해도 electron-builder 가 licensePage 를 따로 만들어 installer.nsh 의 것과 부딪힌다.
    expect(nsisBlock()).not.toMatch(/^\s+license:/m);
  });

  it('업데이트는 조용하다 — 동의 화면은 --updated 면 건너뛰고, 언어 창은 .onInit 에서 무인 설치를 피한다', () => {
    const lib = libRoot();
    const oneClick = fs.readFileSync(path.join(lib, 'templates/nsis/oneClick.nsh'), 'utf8');
    const skipAt = oneClick.indexOf('!insertmacro skipPageIfUpdated');
    expect(skipAt).toBeGreaterThan(-1);
    expect(oneClick.indexOf('!insertmacro licensePage')).toBeGreaterThan(skipAt);
    const nsi = fs.readFileSync(path.join(lib, 'templates/nsis/installer.nsi'), 'utf8');
    const initAt = nsi.indexOf('Function .onInit');
    const onInit = nsi.slice(initAt, nsi.indexOf('FunctionEnd', initAt));
    expect(onInit).toContain('!ifdef DISPLAY_LANG_SELECTOR');
    expect(onInit).toContain('!insertmacro MUI_LANGDLL_DISPLAY');
    // 언어 창은 무인(/S)이면 뜨지 않는다 — 우리 업데이트와 스모크가 둘 다 /S 로 도는지가 그 전제다.
    expect(read('packages/desktop/src/main/updaterManager.ts')).toContain('autoUpdater.quitAndInstall(true, true)');
    expect(read('.github/workflows/smoke.yml')).toContain("-ArgumentList '/S'");
  });

  it('설치 화면 요약의 판이 EULA.md 의 판과 같다', () => {
    const m = /\*\*Version (\d+\.\d+) — effective (\d{4}-\d{2}-\d{2})\*\*/.exec(read('EULA.md'));
    expect(m).not.toBeNull();
    expect(read(`${LICENSE_DIR}/license_en_US.txt`)).toContain(`version ${m![1]}`);
    expect(read(`${LICENSE_DIR}/license_ko_KR.txt`)).toContain(`${m![1]}판`);
  });
});

describe('release publishing — 검증이 발행보다 앞선다', () => {
  it('Linux 세 포장과 mac 업데이트 zip 은 실제 설치·실행 게이트에 들어간다', () => {
    const release = read('.github/workflows/release.yml');
    const smoke = read('.github/workflows/smoke.yml');
    const uploads = release.slice(release.indexOf('- name: Upload installers for smoke'));
    for (const suffix of ['*.rpm', '*-mac.zip']) expect(uploads).toContain(`packages/desktop/dist/${suffix}`);
    expect(smoke).toContain('dnf -y install /artifact/*.rpm');
    expect(smoke).toContain('runuser -u smoke -- xvfb-run');
    expect(smoke).toContain('RESULT-RPM:');
    expect(smoke).toContain('RESULT-ZIP:');
    expect(smoke).not.toContain('이 릴리스에는 .deb 가 없다');
    const cleanDeb = smoke.slice(smoke.indexOf('- name: Linux — 깨끗한 Ubuntu'), smoke.indexOf('- name: Linux — 실사용자 재현'));
    expect(cleanDeb).toContain('ubuntu:24.04');
    expect(cleanDeb).toContain('apt-get install -y /artifact/*.deb');
    expect(cleanDeb).toContain('ELECTRON_RUN_AS_NODE=1 /opt/Vibisual/vibisual /installed-smoke.cjs native');
    expect(cleanDeb).not.toMatch(/apt-get install[^\n]*(?:libasound|nodejs|xvfb)/);
    // Fixed runner labels alone cannot catch swapped or missing native modules.
    const architectureChecks = smoke.split('\n').map((line) => line.trim()).filter((line) => line.startsWith('lipo '));
    // lipo consumes every argument after -verify_arch as an architecture, including a misplaced input path.
    expect(architectureChecks).toEqual([
      'lipo "$APP/Contents/MacOS/Vibisual" -verify_arch "$(uname -m)"',
      'lipo "$ZIP_APP/Contents/MacOS/Vibisual" -verify_arch "$(uname -m)"',
    ]);
    expect(smoke).toContain('installed-smoke.cjs native');
    expect(smoke).toContain('installed-smoke.cjs check');
    expect(smoke).toContain('ref: ${{ env.TAG }}');
  });

  it.runIf(process.platform === 'darwin')('mac 스모크의 실제 lipo 명령이 공백 있는 앱 경로를 검사한다', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vib-lipo-'));
    try {
      const app = path.join(root, 'Vibisual fixture.app');
      fs.mkdirSync(path.join(app, 'Contents/MacOS'), { recursive: true });
      // macOS system tools can use arm64e even when uname reports arm64.
      // The running Node is a fixture for the same architecture as this test.
      const executable = fs.realpathSync(process.execPath);
      fs.symlinkSync(executable, path.join(app, 'Contents/MacOS/Vibisual'));
      const commands = read('.github/workflows/smoke.yml').split('\n')
        .map((line) => line.trim()).filter((line) => line.startsWith('lipo '));
      expect(commands).toHaveLength(2);
      const architectures = spawnSync('lipo', [executable, '-archs'], { encoding: 'utf8', timeout: 5_000 });
      const host = spawnSync('uname', ['-m'], { encoding: 'utf8', timeout: 5_000 });
      for (const command of commands) {
        const result = spawnSync('/bin/bash', ['-euo', 'pipefail', '-c', command], {
          env: { ...process.env, APP: app, ZIP_APP: app }, encoding: 'utf8', timeout: 5_000,
        });
        const context = JSON.stringify({
          command, executable, nodeArch: process.arch,
          architectures: { status: architectures.status, stdout: architectures.stdout, stderr: architectures.stderr, error: architectures.error?.message },
          host: { status: host.status, stdout: host.stdout, stderr: host.stderr, error: host.error?.message },
          result: { status: result.status, stdout: result.stdout, stderr: result.stderr, error: result.error?.message },
        }, null, 2);
        expect(result.error, context).toBeUndefined();
        expect(result.status, context).toBe(0);
      }
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it('Windows 설치 실패는 기존 실행 파일 탐색 전에 스모크를 실패시킨다', () => {
    const workflow = read('.github/workflows/smoke.yml');
    const failureStart = workflow.indexOf('if ($p.ExitCode -ne 0)');
    const exeSearch = workflow.indexOf('function Find-VibisualExe');
    expect(failureStart).toBeGreaterThan(-1);
    expect(exeSearch).toBeGreaterThan(failureStart);
    expect(workflow.slice(failureStart, exeSearch)).toContain('throw "설치 프로그램 실패 (exit=$($p.ExitCode))"');
  });

  it('자산은 draft 로 올라간다 (draft 면 업데이터가 못 읽는다 = 사용자에게 도달하지 않는다)', () => {
    const yml = read('packages/desktop/electron-builder.yml');
    const live = yml.split('\n').filter((line) => !line.trim().startsWith('#'));
    const releaseType = live.find((line) => line.includes('releaseType:'));
    expect(releaseType).toBeDefined();
    // `release` 로 되돌리면 태그 push 가 다시 곧 공개가 된다 — 그 순간 게이트는 없는 것이다.
    expect(releaseType).toContain('draft');
  });

  it('스모크가 전부 통과해야 공개로 바뀐다 (publish 잡이 smoke 를 needs 로 건다)', () => {
    const wf = read('.github/workflows/smoke.yml');
    expect(wf).toContain('publish:');
    expect(wf).toContain('needs: smoke');
    // 공개 전환은 draft 해제 한 번뿐이다 — 그 명령이 사라지면 릴리스는 영영 draft 로 남는다.
    expect(wf).toContain('--draft=false');
    // draft 를 해제하려면 쓰기 권한이 필요하다. `read` 로 되돌리면 조용히 실패한다.
    expect(wf).toMatch(/permissions:\s*\n\s*contents:\s*write/);
  });

  it('공개 직전에 자산 11종을 센다 (스모크는 실행만 보지 한 종이 통째로 빠진 것은 못 본다)', () => {
    const wf = read('.github/workflows/smoke.yml');
    expect(wf).toContain('check-release-assets.mjs');
    const script = read('.github/scripts/check-release-assets.mjs');
    // draft 를 세야 하므로 태그 단건 조회에 기댈 수 없다 — 그 경로는 draft 에 404 를 준다.
    expect(script).toContain('/releases?per_page=');
    // Intel dmg 이름이 목록에서 빠지면 Intel dmg 없이 발행된다.
    expect(script).toContain('-arm64.dmg');
    expect(script).toContain('.dmg');
    expect(script).toContain('.deb');
    expect(script).toContain('.rpm');
  });

  it('태그를 못 받았을 때 draft 를 건너뛰는 조회로 떨어지지 않는다', () => {
    const wf = read('.github/workflows/smoke.yml');
    const live = wf.split('\n').filter((line) => !line.trim().startsWith('#'));
    // `gh release view` 는 draft 를 건너뛴다. 그것으로 떨어지면 **방금 올라온 draft 대신
    // 한 판올림 옛 공개본**을 검증하고, 그 통과를 근거로 새 판올림을 공개해 버린다.
    expect(live.filter((line) => line.includes('gh release view'))).toEqual([]);
    expect(wf).toContain('gh release list');
  });

  it('릴리스 본문 생성기가 draft 릴리스를 찾을 수 있다 (본문은 공개보다 먼저 붙는다)', () => {
    const src = read('.github/scripts/release-notes.mjs');
    // 태그 단건 조회만 쓰면 draft 에 404 라 매 릴리스가 본문 없이 지나간다.
    expect(src).toContain('/releases?per_page=');
  });

  it('draft 를 태그에 묶는 스텝이 있다 (GitHub 은 draft 에 태그를 안 붙인다)', () => {
    const wf = read('.github/workflows/release.yml');
    // 태그를 먼저 밀어도 draft 는 `untagged-<id>` 로 남는다 — tag_name 을 묶지 않으면 태그로 찾는 스모크 4종이 "release not found" 로 즉사한다.
    expect(wf).toContain('tag_name=');
    // 묶는 일은 `prepare` 잡이 자산보다 **먼저** 한다 — draft 를 만들 때 tag_name 을 실어 둔다.
    expect(wf).toMatch(/gh api -X POST .*releases[\s\S]*?-f tag_name=/);
    // 묶였는지 확인하지 않고 지나가면 실패가 스모크까지 밀려간다 — 거기서는 원인이 안 보인다.
    expect(wf).toContain('로 묶이지 않았다');
  });

  /**
   * 릴리스 본문 생성기.
   * ① draft 에 본문만 PATCH 하면 GitHub 이 태그 묶음을 `untagged-<hash>` 로 푼다(2026-09-13 임시 draft 로 확인 — tag_name 을 함께 보내면 유지된다).
   * 그러면 publish 잡의 자산 검사가 태그로 릴리스를 못 찾아 멈춘다.
   * ② 다운로드 링크를 draft 의 `browser_download_url`(untagged 주소)로 만들지 마라 — 공개되는 순간 전부 404 다.
   */
  const loadNotes = async (): Promise<Record<string, any>> =>
    await import(pathToFileURL(path.join(REPO, '.github/scripts/release-notes.mjs')).href);

  it('이 시험이 import 하는 스크립트는 #! 로 시작하지 않는다 (Windows 러너의 CRLF 에서 Vitest 가 못 읽는다)', () => {
    // Windows 러너는 CRLF 로 체크아웃하고 Vitest 는 `#!…\r\n` 으로 시작하는 모듈을 `SyntaxError: Invalid or unexpected token` 으로 거절한다
    // (LF 인 개발기·ubuntu·macos 는 통과해 3-OS CI 에서야 드러난다). 실행은 늘 `node <파일>` 이라 hashbang 이 필요 없다.
    for (const rel of ['.github/scripts/release-notes.mjs', '.github/scripts/releaseRetry.mjs']) {
      expect(read(rel).startsWith('#!'), `${rel} 첫 줄의 #! 를 지워라`).toBe(false);
    }
  });

  it('본문을 고쳐도 draft 의 태그 묶음이 풀리지 않는다 (tag_name 을 같이 보낸다)', async () => {
    const { notesPatchPayload } = await loadNotes();
    expect(notesPatchPayload({ name: '0.1.24' }, '0.1.24', 'body').tag_name).toBe('v0.1.24');
  });

  it('본문의 다운로드 링크는 draft 주소가 아니라 태그 주소다 (공개되는 순간 404 가 되지 않는다)', async () => {
    const { renderNotes } = await loadNotes();
    const V = '0.1.24';
    const draftUrl = (name: string) =>
      `https://github.com/Vibisual/vibisual/releases/download/untagged-0123456789abcdef0123/${name}`;
    const body: string = renderNotes({
      version: V,
      assets: [`Vibisual-${V}-setup.exe`, `Vibisual-${V}-arm64.dmg`, `vibisual_${V}_amd64.deb`].map((name) => ({
        name,
        size: 150 << 20,
        browser_download_url: draftUrl(name),
      })),
      changelog: null,
    });
    expect(body).not.toContain('untagged-');
    expect(body).toContain(`https://github.com/Vibisual/vibisual/releases/download/v${V}/Vibisual-${V}-setup.exe`);
  });

  it('공개 잡은 자산을 세기 전에 draft 를 태그에 다시 묶는다 (앞에서 무엇이 풀었든 찾아져야 한다)', () => {
    const wf = read('.github/workflows/smoke.yml');
    const publish = wf.slice(wf.indexOf('\n  publish:'));
    const bind = publish.indexOf('-f tag_name="$TAG"');
    expect(bind, '공개 잡에 태그 다시 묶기가 없다').toBeGreaterThan(-1);
    expect(publish.indexOf('check-release-assets.mjs')).toBeGreaterThan(bind);
  });

  /**
   * draft 를 먼저 하나 만들고 태그를 박아 둔다 — 네 OS 잡이 동시에 출발하면 electron-publish `getOrCreateRelease()` 는 `tag_name` 이 같은
   * 것만 재사용하는데 draft 는 `untagged-<id>` 라, 뒤 잡이 draft 를 새로 만들어 자산이 두 draft 로 갈린다(스모크가 자산을 못 찾는다).
   * 이 배선이 풀리면 다음 릴리스에서야 스모크 실패라는 엉뚱한 얼굴로 나타난다.
   */
  it('올릴 draft 를 먼저 만드는 준비 잡이 있고, 릴리스 잡 넷이 그것에 매여 있다', () => {
    const wf = read('.github/workflows/release.yml');
    expect(wf).toContain('prepare:');
    // 준비 잡이 릴리스 잡보다 먼저 돌아야 의미가 있다 — 이 줄이 떨어지면 넷이 다시 각자 만든다.
    expect(wf).toMatch(/release:\s*\n\s*needs:\s*prepare/);
  });

  it('자산이 여러 draft 로 갈라지면 릴리스가 실패한다 (조용히 지나가면 스모크에서야 드러난다)', () => {
    const wf = read('.github/workflows/release.yml');
    // 갈라짐을 세려면 draft 를 전부 봐야 한다 — 단건 조회로는 두 번째가 안 보인다.
    expect(wf).toContain('/releases?per_page=');
    expect(wf).toContain('자산이 갈라졌다');
  });
});

/**
 * 다운로드 수는 사용자의 것이어야 한다 — 릴리스 자산 다운로드 수가 사이트 "설치 수"(`stats.json`)의 원천이라,
 * 스모크가 `gh release download` 로 받으면 CI 가 릴리스마다 그 숫자를 채운다(`--pattern '*.dmg'` 는 arm64 것까지 집는다).
 * CI 는 릴리스 자산을 건드리지 않는다 — 잡 사이 산출물은 `actions/upload-artifact`/`download-artifact` 로 넘긴다
 * (게이트는 그대로: 업로드 손상은 electron-updater 가 `latest*.yml` sha512 로 설치 직전에 다시 검사한다).
 * 스모크를 `gh release download` 로 되돌리면 지표가 조용히 오염된다.
 */
describe('릴리스 다운로드 수 — CI 는 자산을 건드리지 않는다', () => {
  const liveLines = (rel: string): string[] =>
    read(rel)
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'));

  it('스모크는 설치본을 아티팩트로 받는다', () => {
    const wf = read('.github/workflows/smoke.yml');
    expect(wf).toContain('actions/download-artifact');
    // 교차 워크플로 조회에는 릴리스 런 id 와 `actions: read` 가 둘 다 필요하다.
    // 하나만 빠져도 매번 폴백으로 떨어져 오염이 조용히 되살아난다.
    expect(wf).toContain('run-id:');
    expect(wf).toMatch(/permissions:[\s\S]*?actions:\s*read/);
  });

  it('릴리스 잡이 스모크가 받을 설치본을 아티팩트로 올린다', () => {
    const wf = read('.github/workflows/release.yml');
    expect(wf).toContain('actions/upload-artifact');
  });

  it('아티팩트 이름이 release.yml 과 smoke.yml 에서 정확히 짝이다', () => {
    const names = (rel: string): string[] =>
      [...read(rel).matchAll(/^\s*artifact:\s*(.+)$/gm)].map((m) => (m[1] ?? '').trim()).sort();
    const built = names('.github/workflows/release.yml');
    const consumed = names('.github/workflows/smoke.yml');
    expect(built.length).toBe(4);
    // 이름이 어긋나면 네 잡이 전부 폴백으로 떨어진다 — 워크플로는 초록이라 아무도 모른다.
    expect(consumed).toEqual(built);
  });

  it('스모크의 `gh release download` 는 폴백 스텝 안에만 있다', () => {
    const lines = liveLines('.github/workflows/smoke.yml');
    const fallbackAt = lines.findIndex((line) => line.includes("steps.installers.outcome != 'success'"));
    // 폴백 가드 자체가 사라지면 그 아래 다운로드는 무조건 도는 기본 경로가 된다.
    expect(fallbackAt).toBeGreaterThan(-1);
    const early = lines
      .slice(0, fallbackAt)
      .filter((line) => line.includes('gh release download'));
    expect(early).toEqual([]);
  });
});

describe('release 완수 — 초록을 볼 때까지 간다', () => {
  const loadRetry = async (): Promise<Record<string, any>> =>
    await import(pathToFileURL(path.join(REPO, '.github/scripts/releaseRetry.mjs')).href);

  /** 워크플로 matrix 에서 실제 값들을 뽑는다 — 표가 현실과 어긋나면 재시도가 아무것도 못 짚는다. */
  const smokeLabels = (): string[] =>
    [...read('.github/workflows/smoke.yml').matchAll(/^\s*label:\s*(.+)$/gm)].map((m) => (m[1] ?? '').trim());
  const releaseScripts = (): string[] =>
    [...read('.github/workflows/release.yml').matchAll(/^\s*script:\s*(.+)$/gm)].map((m) => (m[1] ?? '').trim());

  it('재시도 판단표가 smoke.yml 의 실제 잡 라벨과 정확히 짝이다', async () => {
    const { PLATFORMS, platformForSmokeJob } = await loadRetry();
    const labels = smokeLabels();
    expect(labels.length).toBe(PLATFORMS.length);
    // 워크플로에 있는 라벨 하나하나가 표에서 **유일하게** 짚여야 한다. 한쪽만 고치면
    // 재시도는 조용히 "다시 지을 것 없음"으로 지나가고, 릴리스는 영영 draft 에 남는다.
    for (const label of labels) {
      const hit = platformForSmokeJob(`smoke (${label})`);
      expect(hit, `smoke 라벨 "${label}" 을 표가 못 짚는다`).not.toBeNull();
      expect(hit.smokeLabel).toBe(label);
    }
  });

  it('재시도 판단표가 release.yml 의 실제 빌드 잡과 정확히 짝이다', async () => {
    const { PLATFORMS, platformForReleaseJob } = await loadRetry();
    const scripts = releaseScripts();
    expect(scripts.length).toBe(PLATFORMS.length);
    for (const script of scripts) {
      // GitHub 이 조립하는 이름 그대로: `release (<os>, <script>)`
      const hit = platformForReleaseJob(`release (some-runner, ${script})`);
      expect(hit, `release script "${script}" 를 표가 못 짚는다`).not.toBeNull();
      expect(hit.script).toBe(script);
    }
    // mac 둘이 서로를 삼키지 않는가 — 부분문자열이라 가장 조용히 틀리는 자리다.
    expect(platformForReleaseJob('release (macos-15-intel, release:mac:x64)').key).toBe('mac-x64');
    expect(platformForReleaseJob('release (macos-latest, release:mac:arm64)').key).toBe('mac-arm64');
  });

  it('깨진 플랫폼만 다시 짓는다 (넷을 다 짓는 것은 20분이 넘게 든다)', async () => {
    const { planRepair } = await loadRetry();
    const jobs = [
      { name: 'smoke (linux-x64 (AppImage))', conclusion: 'success' },
      { name: 'smoke (mac-arm64 (dmg))', conclusion: 'success' },
      { name: 'smoke (mac-x64 (dmg))', conclusion: 'success' },
      { name: 'smoke (win-x64 (nsis))', conclusion: 'failure' },
      { name: 'publish', conclusion: 'skipped' },
    ];
    const plan = planRepair(jobs);
    expect(plan.kind).toBe('rebuild');
    expect(plan.platforms.map((p: any) => p.key)).toEqual(['win']);
  });

  it('설치는 다 통과했는데 빨가면 먼저 재검증만 한다 (그래도 빨가면 그때 전부 다시 짓는다)', async () => {
    const { planRepair, PLATFORMS } = await loadRetry();
    const jobs = [
      { name: 'smoke (linux-x64 (AppImage))', conclusion: 'success' },
      { name: 'smoke (mac-arm64 (dmg))', conclusion: 'success' },
      { name: 'smoke (mac-x64 (dmg))', conclusion: 'success' },
      { name: 'smoke (win-x64 (nsis))', conclusion: 'success' },
      { name: 'publish', conclusion: 'failure' },
    ];
    expect(planRepair(jobs).kind).toBe('reverify');
    const second = planRepair(jobs, { reverifyTried: true });
    expect(second.kind).toBe('rebuild');
    expect(second.platforms.length).toBe(PLATFORMS.length);
  });

  // `scripts/release.mjs` 는 공개 저장소에 없다(`.gitignore`) — CI 체크아웃에는 없으니 있을 때만 잰다(없다고 실패시키면 CI 가 영영 빨갛다).
  // 위 표·워크플로 검사는 공개 파일(`.github/scripts/`)만 봐서 CI 에서도 돈다.
  const hasReleaseScript = fs.existsSync(path.join(REPO, 'scripts/release.mjs'));
  it.skipIf(!hasReleaseScript)('릴리스 스크립트의 완수 조건은 태그가 아니라 공개다', () => {
    const src = read('scripts/release.mjs');
    // 공개될 때까지 몰고 간다 — 한 번 재고 마는 함수로 되돌리면 "완수"가 다시 태그가 된다.
    expect(src).toContain('driveToPublished');
    // draft 로 끝나면 실패다. exitCode 를 지우면 백그라운드 실행에서 성공으로 읽힌다.
    expect(src).toContain('process.exitCode = 1');
    expect(src).toContain('이 릴리스는 **완수되지 않았다**');
    // 25분짜리 재빌드로 가기 전에 값싼 원인(태그 미결합)을 먼저 배제한다.
    expect(src).toContain('ensureDraftTagBound');
    // 공개 여부·스모크 상태는 토큰으로 묻는다 — 토큰 없는 호출 한도(시간당 60회)가 바닥나면 스모크 결과도 공개도 못 본 채 45분을 채운다.
    expect(src).toContain('headers: apiHeaders()');
  });
});

/**
 * 제거기 — 남은 훅을 걷는다(§3.6 「수명」 · §5.7 #24-3 ⑤). 훅은 앱이 켜진 동안만 두고 끌 때 걷지만, 앱이 팅겼거나 강제 종료됐으면 남는다.
 * 그대로 파일을 지우면 훅이 부를 handler.mjs 가 사라져 그 PC 의 모든 Claude Code 세션에 오류 알림이 남으므로, 지우기 **전**에 앱을 정리 모드로 부른다.
 * 전제(호출 위치·업데이트 표시)는 실제 설치된 electron-builder 템플릿에서 잰다 — 판을 올려 순서가 바뀌면 여기서 넘어진다.
 */
describe('제거기 — 남은 훅을 걷는다', () => {
  const NSH = 'packages/desktop/build/installer.nsh';
  const macroBody = (): string => {
    const code = read(NSH).split(/\r?\n/).filter((line) => !/^\s*[;#]/.test(line)).join('\n');
    const at = code.indexOf('!macro customUnInit');
    expect(at).toBeGreaterThan(-1);
    return code.slice(at, code.indexOf('!macroend', at));
  };
  const builderTemplates = (): string => {
    const fromDesktop = createRequire(path.join(REPO, 'packages/desktop/package.json'));
    const builderPkg = fs.realpathSync(fromDesktop.resolve('electron-builder/package.json'));
    return path.join(path.dirname(createRequire(builderPkg).resolve('app-builder-lib/package.json')), 'templates/nsis');
  };

  it('업데이트가 아니고 앱이 있을 때만, 앱 진입점과 같은 인자로 한 번 부른다(상한 있음 · 스택을 남기지 않음)', () => {
    const body = macroBody();
    const arg = /HOOK_CLEANUP_ARG = '([^']+)'/.exec(read('packages/desktop/src/main/hookLifecycle.ts'))?.[1];
    expect(arg).toBe('--vibisual-remove-hooks');
    const guard = body.indexOf('${ifNot} ${isUpdated}');
    const exists = body.indexOf('${If} ${FileExists} "$INSTDIR\\${APP_EXECUTABLE_FILENAME}"');
    const exec = body.indexOf('nsExec::Exec /TIMEOUT=30000 `"$INSTDIR\\${APP_EXECUTABLE_FILENAME}" ' + String(arg) + '`');
    expect(guard).toBeGreaterThan(-1);
    expect(exists).toBeGreaterThan(guard);
    expect(exec).toBeGreaterThan(exists);
    // 결과는 버린다 — Push 로 지킨 $0 을 되돌려 놓아 스택에 아무것도 남기지 않는다.
    expect(body).toContain('Push $0');
    expect(body.match(/\bPop \$0\b/g)).toHaveLength(2);
  });

  it('템플릿이 customUnInit 을 "앱 실행 중" 처리 뒤·파일 지우기 전에 부르고, 업데이트 땐 옛 제거기에 --updated 를 붙인다', () => {
    const dir = builderTemplates();
    const un = fs.readFileSync(path.join(dir, 'uninstaller.nsh'), 'utf8');
    const initAt = un.indexOf('Function un.onInit');
    const onInit = un.slice(initAt, un.indexOf('FunctionEnd', initAt));
    expect(onInit.indexOf('!insertmacro customUnInit')).toBeGreaterThan(onInit.indexOf('call un.checkAppRunning'));
    // 파일은 un.install 섹션에서 지운다 — un.onInit 이 끝난 뒤다.
    const sectionAt = un.indexOf('Section "un.install"');
    expect(sectionAt).toBeGreaterThan(-1);
    expect(un.indexOf('RMDir /r $INSTDIR', sectionAt)).toBeGreaterThan(sectionAt);
    // 설치기가 옛 판을 지울 때 늘 붙이는 표시 — 이것으로 업데이트를 가린다.
    expect(fs.readFileSync(path.join(dir, 'include/installUtil.nsh'), 'utf8')).toContain('StrCpy $0 "$0 --updated"');
  });

  it('앱 진입점은 그 인자를 보면 정리 모듈만 동적으로 읽는다', () => {
    const boot = read('packages/desktop/src/main/bootstrap.ts');
    expect(boot).toContain("import { isHookCleanupRun } from './hookLifecycle';");
    expect(boot).toContain("import('./hookCleanup')");
  });
});

/**
 * 설치기 — 설치 끝에 폴더 우클릭 메뉴를 적는다(§4 폴더 우클릭으로 프로젝트 열기). 재설치는 옛 제거기가 메뉴를 걷고 시작해,
 * 새 앱이 다 켜질 때까지 탐색기 메뉴가 비어 있었다. 호출 위치는 실제 설치된 electron-builder 템플릿에서 잰다.
 */
describe('설치기 — 설치 끝에 폴더 우클릭 메뉴를 적는다', () => {
  const NSH = 'packages/desktop/build/installer.nsh';
  const macroBody = (): string => {
    const code = read(NSH).split(/\r?\n/).filter((line) => !/^\s*[;#]/.test(line)).join('\n');
    const at = code.indexOf('!macro customInstall');
    expect(at).toBeGreaterThan(-1);
    return code.slice(at, code.indexOf('!macroend', at));
  };

  it('새 실행본을 앱 진입점과 같은 인자로 한 번 부른다(상한 있음 · 스택을 남기지 않음 · 업데이트에도)', () => {
    const body = macroBody();
    const arg = /FOLDER_MENU_REGISTER_ARG = '([^']+)'/.exec(read('packages/desktop/src/main/folderOpenArgs.ts'))?.[1];
    expect(arg).toBe('--vibisual-register-folder-menu');
    const exists = body.indexOf('${If} ${FileExists} "$INSTDIR\\${APP_EXECUTABLE_FILENAME}"');
    const exec = body.indexOf('nsExec::Exec /TIMEOUT=30000 `"$INSTDIR\\${APP_EXECUTABLE_FILENAME}" ' + String(arg) + '`');
    expect(exists).toBeGreaterThan(-1);
    expect(exec).toBeGreaterThan(exists);
    // 업데이트도 같은 키를 이 판의 글자로 다시 적는다 — 업데이트를 거르는 갈래가 끼면 판이 바뀐 글자가 앱이 켜질 때까지 남는다.
    expect(body).not.toContain('isUpdated');
    expect(body).toContain('Push $0');
    expect(body.match(/\bPop \$0\b/g)).toHaveLength(2);
  });

  it('템플릿이 customInstall 을 실행본·등록 정보를 깐 뒤, 앱을 띄우기 전에 부른다', () => {
    const fromDesktop = createRequire(path.join(REPO, 'packages/desktop/package.json'));
    const builderPkg = fs.realpathSync(fromDesktop.resolve('electron-builder/package.json'));
    const dir = path.join(path.dirname(createRequire(builderPkg).resolve('app-builder-lib/package.json')), 'templates/nsis');
    const section = fs.readFileSync(path.join(dir, 'installSection.nsh'), 'utf8');
    const files = section.indexOf('!insertmacro installApplicationFiles');
    const custom = section.indexOf('!insertmacro customInstall');
    expect(files).toBeGreaterThan(-1);
    expect(custom).toBeGreaterThan(files);
    expect(section.indexOf('!macro doStartApp')).toBeGreaterThan(custom);
  });

  it('앱 진입점은 그 인자를 보면 등록 모듈만 동적으로 읽는다', () => {
    const boot = read('packages/desktop/src/main/bootstrap.ts');
    expect(boot).toContain("import { folderPathsFromArgv, isFolderMenuRegisterRun } from './folderOpenArgs';");
    expect(boot).toContain("import('./folderMenuInstall')");
  });
});
