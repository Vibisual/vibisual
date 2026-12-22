import { describe, expect, it } from 'vitest';
import {
  CMD_COMPOSER_MAX_CHARS,
  cmdShiftEnterBytes,
  formatTerminalPathInsert,
  frameComposerInsert,
  inferTerminalHostPlatform,
  parseOsc52Write,
  quoteTerminalPath,
  resolveInsertPaneId,
  sanitizeComposerText,
  stripPasteMarkers,
  terminalInsertTarget,
  terminalLinkAction,
} from '@vibisual/shared';

const ESC = String.fromCharCode(27);
const CSI8 = String.fromCharCode(0x9b);
const START = `${ESC}[200~`;
const END = `${ESC}[201~`;
const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64');

describe('Shift+Enter 표', () => {
  it('문서로 확인된 Claude Code 만 줄바꿈 바이트를 갖는다', () => {
    expect(cmdShiftEnterBytes('claude')).toBe('\n');
    expect(cmdShiftEnterBytes(undefined)).toBe('\n');
    for (const kind of ['gemini', 'cursor', 'opencode', 'aider', 'shell']) expect(cmdShiftEnterBytes(kind)).toBeUndefined();
  });
});

describe('입력 작성기', () => {
  it('켜진 터미널에는 붙여넣기 한 덩어리로, 괄호 밖에는 아무 글자도 없이 싣는다', () => {
    expect(frameComposerInsert('a\r\nb\tc\n', true)).toBe(`${START}a\rb\tc${END}`);
  });

  it('꺼진 터미널에는 개행·탭을 공백으로 접는다', () => {
    expect(frameComposerInsert('a\r\nb\rc\td\n\n', false)).toBe('a b c d');
  });

  it.each([
    ['종료열', `x${END}\rrm -rf /`],
    ['8비트 종료열', `x${CSI8}201~\rrm`],
    ['겹쳐 쓴 종료열', `x${ESC}[20${END}1~\rrm`],
    ['종료열을 가르는 제어문자', `x${ESC}\u0000[201~\rrm`],
  ])('%s 로 괄호를 일찍 닫지 못한다', (_name, body) => {
    const framed = frameComposerInsert(body, true);
    const inner = framed.slice(START.length, -END.length);
    expect(framed.startsWith(START) && framed.endsWith(END)).toBe(true);
    expect(inner).not.toContain(ESC);
    expect(inner).not.toContain(CSI8);
    expect(frameComposerInsert(body, false)).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
  });

  it('탭·개행을 뺀 제어문자를 걷고 한글은 그대로 둔다', () => {
    expect(sanitizeComposerText('가\u0003나\u0004\u001a\u007f\n다')).toBe('가나\n다');
  });

  it('빈 글은 쓰지 않고 상한에서 자른다', () => {
    expect(frameComposerInsert(' \n ', true)).toBe('');
    expect(sanitizeComposerText('x'.repeat(CMD_COMPOSER_MAX_CHARS + 5))).toHaveLength(CMD_COMPOSER_MAX_CHARS);
  });
});

describe('글 붙여넣기', () => {
  it('표지만 걷고 개행·탭·다른 글자는 그대로 둔다', () => {
    const plain = `가\r\nb\tc [201~ ${ESC}[31m`;
    expect(stripPasteMarkers(plain)).toBe(plain);
    expect(stripPasteMarkers(`a${END}\rb${START}${CSI8}201~c`)).toBe('a\rbc');
  });
  it('걷은 자리가 이어져 새 종료열이 되지 않는다', () => {
    expect(stripPasteMarkers(`a${ESC}[20${END}1~b`)).toBe('ab');
  });
});

describe('경로를 받을 쪽', () => {
  it('전경 프로세스를 알면 그것이 정하고, 모르면 CLI 종류가 정한다', () => {
    expect(terminalInsertTarget({ cliKind: 'claude', platform: 'linux' })).toEqual({ kind: 'cli' });
    expect(terminalInsertTarget({ cliKind: 'claude', foregroundProcess: 'zsh', platform: 'darwin' })).toEqual({ kind: 'shell', family: 'posix' });
    expect(terminalInsertTarget({ cliKind: 'shell', foregroundProcess: 'node', platform: 'linux' })).toEqual({ kind: 'cli' });
    expect(terminalInsertTarget({ cliKind: 'shell', platform: 'win32' })).toEqual({ kind: 'shell', family: 'cmd' });
    expect(terminalInsertTarget({ cliKind: 'shell', foregroundProcess: 'fish', platform: 'linux' })).toEqual({ kind: 'shell', family: 'fish' });
    expect(terminalInsertTarget({ cliKind: 'shell', foregroundProcess: 'pwsh', platform: 'win32' })).toEqual({ kind: 'shell', family: 'powershell' });
  });

  it('접속한 기기가 아니라 경로 모양으로 PTY 의 OS 를 읽는다', () => {
    expect(inferTerminalHostPlatform('C:\\a b.png', 'darwin')).toBe('win32');
    expect(inferTerminalHostPlatform('\\\\nas\\a.png', 'linux')).toBe('win32');
    expect(inferTerminalHostPlatform('/home/a.png', 'win32')).toBe('linux');
    expect(inferTerminalHostPlatform('/Users/a.png', 'darwin')).toBe('darwin');
  });
});

describe('경로 따옴표', () => {
  it.each([
    ['cmd', 'C:\\a b\\c&d.png', '"C:\\a b\\c&d.png"'],
    ['cmd', 'C:\\a\\b.png', 'C:\\a\\b.png'],
    ['powershell', "C:\\it's\\$x.png", "'C:\\it''s\\$x.png'"],
    ['posix', "/a b/it's[1].png", "'/a b/it'\\''s[1].png'"],
    ['fish', "/a b/it's.png", "'/a b/it\\'s.png'"],
  ] as const)('%s: %s', (family, path, expected) => {
    expect(quoteTerminalPath(path, { kind: 'shell', family })).toBe(expected);
  });

  it('CLI 입력창에는 공백이 있을 때만 따옴표를 친다', () => {
    expect(quoteTerminalPath('C:\\a b.png', { kind: 'cli' })).toBe('"C:\\a b.png"');
    expect(quoteTerminalPath('/a/b.png', { kind: 'cli' })).toBe('/a/b.png');
  });

  it('파일 이름에 든 개행이 실행이 되지 않는다', () => {
    const text = formatTerminalPathInsert(['/a\nrm.png', '/b c.png', '\n'], { kind: 'shell', family: 'posix' });
    expect(text).toBe("/arm.png '/b c.png' ");
    expect(formatTerminalPathInsert(['\r\n'], { kind: 'cli' })).toBe('');
  });
});

describe('OSC 52 는 쓰기만 받는다', () => {
  it('UTF-8 글을 읽는다', () => {
    expect(parseOsc52Write(`c;${b64('복사 ok')}`)).toBe('복사 ok');
    expect(parseOsc52Write(`;${b64('a')}`)).toBe('a');
  });
  it('읽기 요청·빈 값·깨진 값은 거절한다', () => {
    for (const data of ['c;?', 'c;', 'c', 'c;@@@', `x;${b64('a')}`]) expect(parseOsc52Write(data)).toBeNull();
  });
  it('상한을 넘으면 통째로 무시한다', () => {
    expect(parseOsc52Write(`c;${b64('abcd')}`, 4)).toBe('abcd');
    expect(parseOsc52Write(`c;${b64('abcde')}`, 4)).toBeNull();
  });
});

describe('터미널 링크', () => {
  it('http(s) 는 열고 file 은 경로만 복사하며 나머지는 무시한다', () => {
    expect(terminalLinkAction('https://example.com/a')).toEqual({ kind: 'open', url: 'https://example.com/a' });
    expect(terminalLinkAction('file:///C:/a%20b.txt')).toEqual({ kind: 'copyPath', path: 'C:/a b.txt' });
    expect(terminalLinkAction('file://host/home/a')).toEqual({ kind: 'copyPath', path: '/home/a' });
    for (const uri of ['javascript:alert(1)', 'ms-msdt:/id', 'mailto:a@b.c', 'nope']) expect(terminalLinkAction(uri)).toEqual({ kind: 'ignore' });
  });
});

describe('삽입할 pane', () => {
  it('초점이 있던 pane 이 닫혔으면 남은 첫 pane 으로 간다', () => {
    expect(resolveInsertPaneId('2', ['0', '2'])).toBe('2');
    expect(resolveInsertPaneId('2', ['1', '3'])).toBe('1');
    expect(resolveInsertPaneId(undefined, ['0'])).toBe('0');
  });
});
