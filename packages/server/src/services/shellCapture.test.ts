/**
 * §5.1 #1-1 — 셸 명령은 어느 문으로 와도 같은 추출: `Bash`·`PowerShell` 둘, 셸 껍데기(`bash -lc`·`pwsh -Command`·`-EncodedCommand`·`cmd /c` 등)는
 * 벗겨 본다(코덱스는 늘 이 꼴). 아래 Windows 꼴은 실제 저장본 모양이다. 플랫폼은 인자.
 */
import { describe, it, expect } from 'vitest';
import {
  extractBashWritePaths,
  extractBashWriteTargets,
  extractBashScanAnchors,
  isShellToolName,
  shellDialectOfTool,
  readShellInvocation,
  tokenizeShellCommand,
  forEachShellSegment,
  expandShellHome,
  homeDirOfPath,
  shellCommandIndex,
} from '@vibisual/shared';
import { extractBashReadPaths, extractBashReadTargets } from './bashReadPaths.js';

const linux = { platform: 'linux' as const };
const darwin = { platform: 'darwin' as const };
const win = { platform: 'win32' as const };
const posixRead = { windowsDrivePaths: false };

/** 실제 코덱스(Windows) 기록의 껍데기 — `sub-streams` 의 tool_use 글자 그대로(홈 폴더 이름만 가상 값으로 바꿨다). */
const PWSH = String.raw`"C:\Users\dev\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe" -Command`; // privacy-ok — 실제 홈이 아니라 테스트 픽스처
const PS51 = String.raw`"C:\WINDOWS\System32\WindowsPowerShell\v1.0\powershell.exe" -Command`;

/** PowerShell `-EncodedCommand` 값(base64 UTF-16LE). */
function encodePs(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

describe('(A) 셸 도구 판정', () => {
  it('Bash·PowerShell 이 셸 도구다 — 나머지는 아니다', () => {
    expect(isShellToolName('Bash')).toBe(true);
    expect(isShellToolName('PowerShell')).toBe(true);
    expect(isShellToolName('Read')).toBe(false);
    expect(isShellToolName(undefined)).toBe(false);
  });

  it('PowerShell 도구의 명령은 PowerShell 말씨로 자른다', () => {
    expect(shellDialectOfTool('PowerShell')).toBe('powershell');
    expect(shellDialectOfTool('Bash')).toBe('posix');
  });
});

describe('(B) 셸 껍데기를 벗겨 안을 본다', () => {
  it('코덱스 Windows 꼴(pwsh.exe -Command \'…\') — 안의 읽기가 잡힌다', () => {
    const cmd = `${PWSH} 'Get-Content .agents/skills/x/SKILL.md; Get-Content docs/SSOT.md'`;
    expect(extractBashReadPaths(cmd, 4, posixRead)).toEqual(['.agents/skills/x/SKILL.md', 'docs/SSOT.md']);
  });

  it('코덱스 Windows 꼴 — 안의 쓰기(Set-Content·리다이렉트)도 잡힌다', () => {
    expect(extractBashWritePaths(`${PS51} "Set-Content a.txt x"`, 4, win)).toEqual(['a.txt']);
    expect(extractBashWritePaths(`${PS51} "echo hi > out.txt"`, 4, win)).toEqual(['out.txt']);
  });

  it('코덱스 리눅스(bash -lc)·맥(zsh -lc) 꼴', () => {
    expect(extractBashReadPaths(`bash -lc 'cat README.md && sed -n 1,40p src/a.ts'`, 4, posixRead))
      .toEqual(['README.md', 'src/a.ts']);
    expect(extractBashReadTargets(`/bin/zsh -lc "rg -n foo src/a.ts"`, 4, posixRead))
      .toEqual([{ path: 'src/a.ts', search: true }]);
    expect(extractBashWritePaths(`bash -lc 'echo hi > out.txt'`, 4, linux)).toEqual(['out.txt']);
  });

  it('cmd /c · -EncodedCommand · 겹친 껍데기', () => {
    expect(extractBashReadPaths('cmd /c type README.md', 4, posixRead)).toEqual(['README.md']);
    expect(extractBashReadPaths(`powershell -NoProfile -EncodedCommand ${encodePs('Get-Content a.txt')}`, 4, posixRead))
      .toEqual(['a.txt']);
    expect(extractBashReadPaths(`bash -lc "pwsh -Command 'Get-Content a.txt'"`, 4, posixRead)).toEqual(['a.txt']);
  });

  it('스크립트 파일을 돌리는 꼴은 안을 볼 수 없다 — 넘겨짚지 않는다', () => {
    expect(readShellInvocation(tokenizeShellCommand('bash build.sh'))).toBeNull();
    expect(readShellInvocation(tokenizeShellCommand('pwsh -File x.ps1'))).toBeNull();
    expect(extractBashWritePaths('bash build.sh', 4, linux)).toEqual([]);
  });

  it('바깥의 cd·pwsh -WorkingDirectory 가 안쪽의 기준 폴더가 된다', () => {
    expect(extractBashReadPaths(`cd sub && bash -lc 'cat a.txt'`, 4, posixRead)).toEqual(['sub/a.txt']);
    expect(extractBashReadPaths(`pwsh -WorkingDirectory sub -Command "Get-Content a.txt"`, 4, posixRead)).toEqual(['sub/a.txt']);
  });

  it('바깥 리다이렉트는 바깥 것이다 — 껍데기 실행 파일 경로는 훑기 자리가 아니다', () => {
    expect(extractBashWritePaths(`bash -c "echo hi" > outer.txt`, 4, linux)).toEqual(['outer.txt']);
    const anchors = extractBashScanAnchors(`${PWSH} "blender -b scene.blend -o renders/frame_####"`, 8, win);
    expect(anchors).toEqual(['scene.blend', 'renders/frame_####']);
  });
});

describe('(E) 쓰기 — 놓치던 꼴', () => {
  it('붙여 쓴 `>` · `&>` · PowerShell `*>`', () => {
    expect(extractBashWritePaths('echo hi>out.txt', 4, linux)).toEqual(['out.txt']);
    expect(extractBashWritePaths('make &> all.log', 4, linux)).toEqual(['all.log']);
    expect(extractBashWritePaths('make &>all.log', 4, linux)).toEqual(['all.log']);
    expect(extractBashWritePaths('Get-Process *> all.log', 4, { ...win, dialect: 'powershell' })).toEqual(['all.log']);
    expect(extractBashWritePaths('make 2>&1 | tee build.log', 4, linux)).toEqual(['build.log']);
  });

  it('sed 제자리 수정 — GNU 묶음(-Ei·-ni·-iE)과 BSD(macOS) 접미사(-i \'\'·-i .bak)', () => {
    expect(extractBashWritePaths(`sed -Ei 's/a/b/' src/a.ts`, 4, linux)).toEqual(['src/a.ts']);
    expect(extractBashWritePaths(`sed -ni 's/a/b/p' f.txt`, 4, linux)).toEqual(['f.txt']);
    expect(extractBashWritePaths(`sed -iE 's/a/b/' f.txt`, 4, linux)).toEqual(['f.txt']);
    expect(extractBashWritePaths(`sed -i '' 's/a/b/' f.txt`, 4, darwin)).toEqual(['f.txt']);
    expect(extractBashWritePaths(`sed -i .bak 's/a/b/' f.txt`, 4, darwin)).toEqual(['f.txt']);
    expect(extractBashWritePaths(`sed -i 's/a/b/' f.txt`, 4, linux)).toEqual(['f.txt']);
    expect(extractBashWritePaths(`sed -n 's/a/b/p' f.txt`, 4, linux)).toEqual([]);
  });

  it('perl 제자리 수정 — -pi 묶음 · -i.bak · 값을 먹는 옵션 뒤의 i 는 아니다', () => {
    expect(extractBashWritePaths(`perl -pi -e 's/a/b/' f.txt`, 4, linux)).toEqual(['f.txt']);
    expect(extractBashWritePaths(`perl -i.bak -pe 's/a/b/' f.txt`, 4, linux)).toEqual(['f.txt']);
    expect(extractBashWritePaths(`perl -ne 'print' f.txt`, 4, linux)).toEqual([]);
    expect(extractBashWritePaths(`perl -Mstrict -e 'print 1' f.txt`, 4, linux)).toEqual([]);
  });

  it('cp/mv 폴더 목적지 — 끝 구분자·원본 여럿·-t 는 그 안의 이름, 원본 하나는 판정을 미룬다', () => {
    expect(extractBashWritePaths('mv a.ts dir/', 4, linux)).toEqual(['dir/a.ts']);
    expect(extractBashWritePaths('cp a.ts b.ts out', 4, linux)).toEqual(['out/a.ts', 'out/b.ts']);
    expect(extractBashWritePaths('cp -t out a.ts b.ts', 4, linux)).toEqual(['out/a.ts', 'out/b.ts']);
    expect(extractBashWritePaths('mv -T a b', 4, linux)).toEqual(['b']);
    expect(extractBashWritePaths('install -d out', 4, linux)).toEqual([]);
    expect(extractBashWriteTargets('cp a.ts b.ts', 4, linux)).toEqual([{ path: 'b.ts', intoName: 'a.ts' }]);
  });

  it('PowerShell 쓰기 cmdlet — 이름 있는 칸·자리 인자·쉼표 여럿·폴더 제외', () => {
    const ps = { ...win, dialect: 'powershell' as const };
    expect(extractBashWritePaths('Set-Content -Path a.txt -Value x', 4, ps)).toEqual(['a.txt']);
    expect(extractBashWritePaths('Set-Content a.txt,b.txt x', 4, ps)).toEqual(['a.txt', 'b.txt']);
    expect(extractBashWritePaths(`Set-Content -LiteralPath 'my file.txt' -Value x`, 4, ps)).toEqual(['my file.txt']);
    expect(extractBashWritePaths('ac log.txt line', 4, ps)).toEqual(['log.txt']);
    expect(extractBashWritePaths('Get-Process | Out-File -FilePath procs.txt', 4, ps)).toEqual(['procs.txt']);
    expect(extractBashWritePaths('Get-Process | Tee-Object -FilePath t.txt', 4, ps)).toEqual(['t.txt']);
    expect(extractBashWritePaths('New-Item -ItemType File -Path n.txt', 4, ps)).toEqual(['n.txt']);
    expect(extractBashWritePaths('New-Item -ItemType Directory -Path d', 4, ps)).toEqual([]);
    expect(extractBashWritePaths('ni -Path dir -Name f.txt', 4, ps)).toEqual(['dir/f.txt']);
    expect(extractBashWritePaths('Copy-Item -Path a.txt -Destination out/', 4, ps)).toEqual(['out/a.txt']);
    expect(extractBashWritePaths('Move-Item a.txt,b.txt out', 4, ps)).toEqual(['out/a.txt', 'out/b.txt']);
    expect(extractBashWriteTargets('Copy-Item a.txt b.txt', 4, ps)).toEqual([{ path: 'b.txt', intoName: 'a.txt' }]);
    expect(extractBashWritePaths('Invoke-WebRequest https://x.example/a.zip -OutFile a.zip', 4, ps)).toEqual(['a.zip']);
  });

  it('내려받기 — curl -o·-sSLo·--output= / wget -O·--output-document= (표준 출력은 아니다)', () => {
    expect(extractBashWritePaths('curl -o out.zip https://x.example/a.zip', 4, linux)).toEqual(['out.zip']);
    expect(extractBashWritePaths('curl -sSLo out2.zip https://x.example/a.zip', 4, linux)).toEqual(['out2.zip']);
    expect(extractBashWritePaths('curl --output=o3.zip https://x.example/a.zip', 4, linux)).toEqual(['o3.zip']);
    expect(extractBashWritePaths('curl -O https://x.example/a.zip', 4, linux)).toEqual([]);
    expect(extractBashWritePaths('wget -O w.zip https://x.example/a.zip', 4, linux)).toEqual(['w.zip']);
    expect(extractBashWritePaths('wget -qO- https://x.example/a.zip', 4, linux)).toEqual([]);
    expect(extractBashWritePaths('wget --output-document=w2.zip https://x.example/a.zip', 4, linux)).toEqual(['w2.zip']);
  });

  it('git — checkout -- 경로·restore 경로는 쓰기, 가지 전환·색인만은 아니다', () => {
    expect(extractBashWritePaths('git checkout -- src/a.ts src/b.ts', 4, linux)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(extractBashWritePaths('git checkout main', 4, linux)).toEqual([]);
    expect(extractBashWritePaths('git restore src/a.ts', 4, linux)).toEqual(['src/a.ts']);
    expect(extractBashWritePaths('git restore --staged src/a.ts', 4, linux)).toEqual([]);
    expect(extractBashWritePaths('git restore --staged --worktree src/a.ts', 4, linux)).toEqual(['src/a.ts']);
    expect(extractBashWritePaths('git -C sub restore a.ts', 4, linux)).toEqual(['sub/a.ts']);
  });

  it('단독 & 는 명령을 가른다 · # 뒤는 주석이다', () => {
    expect(extractBashWritePaths('node server.js & touch ready.flag', 4, linux)).toEqual(['ready.flag']);
    expect(extractBashWritePaths('echo hi > a.txt # > b.txt', 4, linux)).toEqual(['a.txt']);
  });

  it('줄 잇기(POSIX \\ · PowerShell 백틱 · cmd ^)와 이스케이프한 공백(macOS·Linux)', () => {
    expect(extractBashWritePaths('cp a.ts \\\n  dist/', 4, linux)).toEqual(['dist/a.ts']);
    expect(extractBashWritePaths('Set-Content `\n  -Path a.txt -Value x', 4, { ...win, dialect: 'powershell' })).toEqual(['a.txt']);
    expect(extractBashWritePaths('copy a.txt ^\r\nb.txt', 4, { ...win, dialect: 'cmd' })).toEqual(['b.txt']);
    expect(extractBashWritePaths('echo hi > Application\\ Support/x.txt', 4, darwin)).toEqual(['Application Support/x.txt']);
  });

  it('cd 는 이어 붙는다 · Set-Location 도 cd 다', () => {
    expect(extractBashWritePaths('cd a && cd b && touch c.txt', 4, linux)).toEqual(['a/b/c.txt']);
    expect(extractBashWritePaths('cd a/ && cd ../b && touch c.txt', 4, linux)).toEqual(['b/c.txt']);
    expect(extractBashWritePaths('Set-Location sub; New-Item -ItemType File x.txt', 4, { ...win, dialect: 'powershell' }))
      .toEqual(['sub/x.txt']);
  });
});

describe('(E) 읽기 — 놓치던 꼴', () => {
  it('grep -i(대소문자 무시)·-o(일치 부분만)는 읽기다 — sed -Ei 는 바꾸는 낌새다', () => {
    expect(extractBashReadPaths('grep -i foo src/a.ts', 4, posixRead)).toEqual(['src/a.ts']);
    expect(extractBashReadPaths('grep -o foo src/a.ts', 4, posixRead)).toEqual(['src/a.ts']);
    expect(extractBashReadPaths(`sed -Ei 's/a/b/' src/a.ts`, 4, posixRead)).toEqual([]);
    expect(extractBashReadPaths('less -o log.txt a.txt', 4, posixRead)).toEqual([]);
  });

  it('널 장치로 버리는 리다이렉트는 무해하다(띄어 써도 · PowerShell $null)', () => {
    expect(extractBashReadPaths('cat a.txt > /dev/null', 4, posixRead)).toEqual(['a.txt']);
    expect(extractBashReadPaths('cat a.txt 2> /dev/null', 4, posixRead)).toEqual(['a.txt']);
    expect(extractBashReadPaths('Get-Content a.txt > $null', 4, { ...posixRead, dialect: 'powershell' })).toEqual(['a.txt']);
  });

  it('단독 & 뒤의 읽기 · # 주석 · 환경변수 대입 뒤의 명령', () => {
    expect(extractBashReadPaths('npm run dev & cat log.txt', 4, posixRead)).toEqual(['log.txt']);
    expect(extractBashReadPaths('cat a.txt # b.txt', 4, posixRead)).toEqual(['a.txt']);
    expect(extractBashReadPaths('LANG=C cat a.txt', 4, posixRead)).toEqual(['a.txt']);
  });

  it('Select-String — -Path·자리 인자·쉼표 여럿, 검색 범위로 표시', () => {
    const ps = { ...posixRead, dialect: 'powershell' as const };
    expect(extractBashReadTargets('Select-String -Path a.txt -Pattern foo', 4, ps)).toEqual([{ path: 'a.txt', search: true }]);
    expect(extractBashReadPaths('Select-String foo a.txt', 4, ps)).toEqual(['a.txt']);
    expect(extractBashReadPaths('sls -Pattern foo -Path a.txt,b.txt', 4, ps)).toEqual(['a.txt', 'b.txt']);
  });

  it('grep/rg 의 경로는 검색 범위다(폴더면 그래프가 Grep 도구 길로 보낸다) — cat 은 아니다', () => {
    expect(extractBashReadTargets('rg -n foo src', 4, posixRead)).toEqual([{ path: 'src', search: true }]);
    expect(extractBashReadTargets('cat a.txt', 4, posixRead)).toEqual([{ path: 'a.txt', search: false }]);
  });
});

describe('세 OS — 같은 명령은 같은 구조로 읽힌다(다른 것은 경로 대소문자와 git bash 드라이브 변환뿐)', () => {
  const platforms = [win, darwin, linux] as const;

  it('껍데기·쓰기 꼴은 OS 와 무관하게 같은 답', () => {
    for (const p of platforms) {
      expect(extractBashWritePaths(`bash -lc 'echo hi > out.txt'`, 4, p)).toEqual(['out.txt']);
      expect(extractBashWritePaths(`${PS51} "Set-Content a.txt x"`, 4, p)).toEqual(['a.txt']);
      expect(extractBashWritePaths(`sed -i '' 's/a/b/' f.txt`, 4, p)).toEqual(['f.txt']);
      expect(extractBashWritePaths('cp a.ts b.ts out', 4, p)).toEqual(['out/a.ts', 'out/b.ts']);
    }
  });

  it('중복 제거 — Windows·macOS 는 대소문자를 접고 Linux 는 접지 않는다', () => {
    const cmd = 'touch B.ts && touch b.ts';
    expect(extractBashWritePaths(cmd, 4, win)).toEqual(['B.ts']);
    expect(extractBashWritePaths(cmd, 4, darwin)).toEqual(['B.ts']);
    expect(extractBashWritePaths(cmd, 4, linux)).toEqual(['B.ts', 'b.ts']);
  });

  it('git bash 의 /c/... 는 Windows 에서만 드라이브 경로로 바꾼다', () => {
    expect(extractBashWritePaths('echo x > /c/work/a.txt', 4, win)).toEqual(['c:/work/a.txt']);
    expect(extractBashWritePaths('echo x > /c/work/a.txt', 4, darwin)).toEqual(['/c/work/a.txt']);
    expect(extractBashWritePaths('echo x > /c/work/a.txt', 4, linux)).toEqual(['/c/work/a.txt']);
  });
});

/** 걷기가 방문한 세그먼트 — 명령 낱말과 그때의 기준 폴더. */
function walked(command: string, opts?: Parameters<typeof forEachShellSegment>[2]): string[] {
  const seen: string[] = [];
  forEachShellSegment(command, (segment, ctx) => { seen.push(ctx.base ? `${segment.join(' ')} @${ctx.base}` : segment.join(' ')); }, opts);
  return seen;
}

describe('(F) 홈으로 적은 경로', () => {
  const homes = [
    { ...win, home: 'C:/Users/dev' }, // privacy-ok — 가상 이름
    { ...darwin, home: '/Users/dev' }, // privacy-ok — 가상 이름
    { ...linux, home: '/home/dev' }, // privacy-ok — 가상 이름
  ];

  it('~ · $HOME 은 세 OS 모두 그 홈의 절대 경로가 된다 — 읽기·쓰기·cd·훑기가 같은 답', () => {
    for (const { platform, home } of homes) {
      const opts = { platform, home };
      expect(extractBashReadPaths('cat ~/work/a.ts', 4, { ...posixRead, home })).toEqual([`${home}/work/a.ts`]);
      expect(extractBashReadPaths('cd ~/work && cat a.ts', 4, { ...posixRead, home })).toEqual([`${home}/work/a.ts`]);
      expect(extractBashWritePaths('echo x > ~/out.txt', 4, opts)).toEqual([`${home}/out.txt`]);
      expect(extractBashWritePaths('echo x >~/out.txt', 4, opts)).toEqual([`${home}/out.txt`]);
      expect(extractBashWritePaths('touch "$HOME/a.txt" ${HOME}/b.txt', 4, opts)).toEqual([`${home}/a.txt`, `${home}/b.txt`]);
      expect(extractBashScanAnchors('cd ~/work && python gen.py', 8, opts)).toContain(`${home}/work`);
    }
  });

  it('홈을 거슬러 오른 절대 경로도 .. 를 접는다 — 홈 밖에 있는 프로젝트의 파일도 그 파일이다', () => {
    for (const { platform, home } of homes) {
      const opts = { platform, home };
      const top = home.startsWith('C:') ? 'C:' : '';
      expect(extractBashWritePaths('echo x > "$HOME/../../srv/proj/a.txt"', 4, opts)).toEqual([`${top}/srv/proj/a.txt`]);
      expect(extractBashReadPaths('cat ~/../../srv/proj/a.txt', 4, { ...posixRead, home })).toEqual([`${top}/srv/proj/a.txt`]);
      expect(extractBashReadPaths('cd ~/../../srv/proj && cat a.txt', 4, { ...posixRead, home })).toEqual([`${top}/srv/proj/a.txt`]);
    }
    expect(extractBashWritePaths('touch /srv/proj/../proj/./a.txt', 4, linux)).toEqual(['/srv/proj/a.txt']);
    expect(extractBashWritePaths('touch /c/work/../proj/a.txt', 4, win)).toEqual(['c:/proj/a.txt']);
    expect(extractBashWritePaths('touch /srv/a..b/c.txt', 4, linux)).toEqual(['/srv/a..b/c.txt']);
  });

  it('PowerShell 의 $env:USERPROFILE · cmd 의 %USERPROFILE%', () => {
    const { platform, home } = homes[0]!;
    expect(extractBashReadPaths('Get-Content $env:USERPROFILE\\a.txt', 4, { ...posixRead, dialect: 'powershell', home })).toEqual([`${home}\\a.txt`]);
    expect(extractBashWritePaths('echo x > %USERPROFILE%\\a.txt', 4, { platform, dialect: 'cmd', home })).toEqual([`${home}\\a.txt`]);
  });

  it('남의 홈(~user) · cmd 의 ~ · 이름만 닮은 변수 · 모르는 홈은 풀지 않는다', () => {
    const home = '/home/dev'; // privacy-ok — 가상 이름
    expect(expandShellHome('~bob/a', home)).toBe('~bob/a');
    expect(expandShellHome('~/a', home, 'cmd')).toBe('~/a');
    expect(expandShellHome('$HOMEBREW/a', home)).toBe('$HOMEBREW/a');
    expect(expandShellHome('a/~/b', home)).toBe('a/~/b');
    expect(expandShellHome('~/a', undefined)).toBe('~/a');
    expect(expandShellHome('~', `${home}/`)).toBe(home);
  });

  it('홈을 모르면 기준 폴더에 이어 없는 자리를 만들지 않는다', () => {
    expect(extractBashReadPaths('cd sub && cat ~/a.ts', 4, posixRead)).toEqual(['~/a.ts']);
  });

  it('homeDirOfPath — 경로가 놓인 홈만 답하고 공용 폴더와 홈 밖은 모른다', () => {
    expect(homeDirOfPath('C:\\Users\\dev\\proj')).toBe('C:/Users/dev'); // privacy-ok — 가상 이름
    expect(homeDirOfPath('/Users/dev/proj')).toBe('/Users/dev'); // privacy-ok — 가상 이름
    expect(homeDirOfPath('/home/dev')).toBe('/home/dev'); // privacy-ok — 가상 이름
    for (const p of ['/Users/Shared/proj', 'C:/Users/Public/proj', 'D:/work/proj', '/srv/home/dev/x', '', null]) { // privacy-ok — 가상 경로
      expect(homeDirOfPath(p)).toBeUndefined();
    }
  });
});

describe('(G) 묶음과 앞말', () => {
  it('( … ) 안의 cd 는 밖으로 새지 않고 { … } 안의 cd 는 남는다', () => {
    expect(walked('(cd a && cat x); cat y')).toEqual(['cat x @a', 'cat y']);
    expect(walked('{ cd a && cat x; }; cat y')).toEqual(['cat x @a', 'cat y @a']);
    expect(walked('cd r && (cd a && (cd b; cat x); cat y); cat z')).toEqual(['cat x @r/a/b', 'cat y @r/a', 'cat z @r']);
  });

  it('묶음 전체의 리다이렉트도 쓰기다', () => {
    expect(extractBashWritePaths('{ echo a; echo b; } > out.log', 4, linux)).toEqual(['out.log']);
    expect(extractBashWritePaths('(echo a; echo b) > out.log', 4, linux)).toEqual(['out.log']);
  });

  it('제어 낱말 뒤의 명령을 본다 — 인자나 따옴표 속의 같은 낱말은 그대로다', () => {
    expect(walked('for f in a b; do cat x; done')).toContain('cat x');
    expect(extractBashReadPaths('if true; then cat a.txt; else cat b.txt; fi', 4, posixRead)).toEqual(['a.txt', 'b.txt']);
    expect(walked('echo then do')).toEqual(['echo then do']);
    expect(walked('"if" x')).toEqual(['if x']);
  });

  it('낱말 안의 괄호는 묶음이 아니다 — $(…) · $((…)) · PowerShell 인자 블록', () => {
    expect(walked('echo $(date) end')).toEqual(['echo $(date) end']);
    expect(walked('echo $((1 + 2)) end')).toEqual(['echo $((1 + 2)) end']);
    expect(walked('Get-ChildItem | ForEach-Object { $_.Name }', { dialect: 'powershell' })).toEqual(['Get-ChildItem', 'ForEach-Object { $_.Name }']);
  });

  it('앞말을 건너뛴다 — 값 플래그와 시간 인자까지', () => {
    const at = (command: string): string | undefined => {
      const tokens = tokenizeShellCommand(command);
      return tokens[shellCommandIndex(tokens)];
    };
    for (const head of ['timeout 600', 'timeout -k 5 1.5m', 'gtimeout 10s', 'time -p', 'nice -n 5', 'stdbuf -oL', 'stdbuf -o L',
      'setsid', 'winpty', 'caffeinate -i', 'sudo -u root', 'env -u X A=1', 'nohup', 'exec -a me', 'time timeout 60']) {
      expect(at(`${head} node build.js`), head).toBe('node');
    }
    expect(at('timeout /t 5')).toBe('timeout');
    expect(shellCommandIndex(['command', '-v', 'node'])).toBe(-1);
    expect(at('command node build.js')).toBe('node');
    expect(extractBashReadPaths('timeout 5 cat a.txt', 4, posixRead)).toEqual(['a.txt']);
  });
});

describe('(H) heredoc 본문은 읽지 않는다', () => {
  it('본문의 홀수 따옴표·괄호가 뒤에 오는 명령을 삼키지 않는다', () => {
    const body = "it's a ( { \" test\nsed -n 1,5p secret.key";
    expect(extractBashWritePaths(`cat > a.md <<'EOF'\n${body}\nEOF\ntouch b.txt`, 4, linux)).toEqual(['a.md', 'b.txt']);
    expect(extractBashReadPaths(`cat > a.md <<'EOF'\n${body}\nEOF\ncat c.txt`, 4, posixRead)).toEqual(['c.txt']);
  });

  it('붙여 쓴 표식 · <<- 의 탭 · 한 줄에 둘 · CRLF · 닫히지 않은 본문', () => {
    expect(walked("cat<<EOF\nit's\nEOF\ntouch b")).toEqual(['cat <<EOF', 'touch b']);
    expect(walked("cat <<-EOF\n\tit's\n\tEOF\ntouch b")).toEqual(['cat <<-EOF', 'touch b']);
    expect(walked("cat <<A <<B\nit's\nA\nit's\nB\ntouch b")).toEqual(['cat <<A <<B', 'touch b']);
    expect(walked("cat << EOF\r\nit's\r\nEOF\r\ntouch b")).toEqual(['cat << EOF', 'touch b']);
    expect(walked("cat <<EOF\nit's\ntouch b")).toEqual(['cat <<EOF']);
  });

  it('<<< 와 시프트 연산과 따옴표 속 << 는 heredoc 이 아니다', () => {
    expect(walked('wc -l <<< hi\ntouch b')).toEqual(['wc -l <<< hi', 'touch b']);
    expect(walked('echo $(( 1 << 3 ))\ntouch b')).toEqual(['echo $(( 1 << 3 ))', 'touch b']);
    expect(walked('echo "<<EOF"\ntouch b')).toEqual(['echo <<EOF', 'touch b']);
  });

  it('토크나이저 기본 동작은 그대로다 — 경로 자물쇠가 본문까지 본다', () => {
    expect(tokenizeShellCommand('cat <<EOF\nrm secret.key\nEOF')).toEqual(['cat', '<<EOF', ';', 'rm', 'secret.key', ';', 'EOF']);
    expect(tokenizeShellCommand('(cd a; { ls; })')).toEqual(['(cd', 'a', ';', '{', 'ls', ';', '})']);
  });
});

describe('(I) 해석 결과를 나눠 써도 답이 섞이지 않는다', () => {
  it('같은 글자라도 말씨·홈이 다르면 따로 해석한다', () => {
    const command = 'cat ~/a.txt';
    const ask = (home?: string): string[] => extractBashReadPaths(command, 4, { ...posixRead, ...(home ? { home } : {}) });
    expect([ask('/h/a'), ask('/h/b'), ask(), ask('/h/a')]).toEqual([['/h/a/a.txt'], ['/h/b/a.txt'], ['~/a.txt'], ['/h/a/a.txt']]);
    const quoted = "echo 'a;b'";
    expect(walked(quoted, { dialect: 'cmd' })).toEqual(["echo 'a;b'"]);
    expect(walked(quoted)).toEqual(['echo a;b']);
  });

  it('기준 폴더는 물을 때마다 새로 잇고, 밀려난 뒤에도 같은 답이다', () => {
    const command = 'cd a && cat x';
    expect(walked(command)).toEqual(['cat x @a']);
    expect(walked(command, { base: '/r' })).toEqual(['cat x @/r/a']);
    for (let i = 0; i < 40; i++) walked(`cat f${i}`);
    expect(walked(command)).toEqual(['cat x @a']);
  });
});
