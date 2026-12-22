/** §9 — 세션 파일은 바뀐 것만 다시 연다. 비동기 판이 동기 판과 같은 답을 내는지, 기억이 옛 답을 내주지 않는지 고정한다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { coworkSessionRootDirs } from '@vibisual/shared';
import { __resetCoworkHomeCacheForTest, listClaudeConfigHomes, listClaudeConfigHomesAsync } from './claudeConfigHomes.js';
import { __resetSessionRecordFilesForTest, readSessionRecords, readSessionRecordsAsync } from './sessionRecordFiles.js';
import { HOST_PLATFORM } from './pathKey.js';

let home: string;
let sessions: string;
/** 파일의 수정 시각이 "방금"이 아니게 보이도록 시계를 앞으로 민다(ctime 은 되돌릴 수 없다). */
let ahead = 0;

beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vibisual-session-records-')));
  for (const [name, dir] of [
    ['USERPROFILE', home], ['HOME', home], ['XDG_CONFIG_HOME', path.join(home, '.config')], ['APPDATA', path.join(home, 'AppData', 'Roaming')],
  ] as const) vi.stubEnv(name, dir);
  sessions = path.join(home, '.claude', 'sessions');
  fs.mkdirSync(sessions, { recursive: true });
  ahead = 60_000;
  const realNow = Date.now.bind(Date);
  vi.spyOn(Date, 'now').mockImplementation(() => realNow() + ahead);
  __resetSessionRecordFilesForTest();
  __resetCoworkHomeCacheForTest();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  __resetSessionRecordFilesForTest();
  __resetCoworkHomeCacheForTest();
  fs.rmSync(home, { recursive: true, force: true });
});

const write = (file: string, sessionId: string, dir = sessions): void => {
  fs.writeFileSync(path.join(dir, file), JSON.stringify({ sessionId, pid: 7, cwd: '/w', entrypoint: 'cli', startedAt: 5 }));
};
const ids = async (): Promise<string[]> => (await readSessionRecordsAsync()).map((r) => r.sessionId);

/** 두 판이 연 파일 수. */
function countOpens(): () => number {
  const sync = vi.spyOn(fs, 'readFileSync');
  const async = vi.spyOn(fs.promises, 'readFile');
  return () => sync.mock.calls.length + async.mock.calls.length;
}

describe('세션 파일 읽기 — 두 판이 같은 답', () => {
  it('정상·깨진 글·객체 아닌 JSON·딴 확장자가 섞여도 같다', async () => {
    write('1.json', 'aaa');
    write('2.json', 'bbb');
    fs.writeFileSync(path.join(sessions, '3.json'), '{"sessionId":');
    fs.writeFileSync(path.join(sessions, '4.json'), 'null');
    fs.writeFileSync(path.join(sessions, 'note.txt'), 'x');
    const sync = readSessionRecords();
    __resetSessionRecordFilesForTest();
    expect(await readSessionRecordsAsync()).toEqual(sync);
    expect(sync.map((r) => [r.file, r.sessionId, r.startedAt])).toEqual([
      ['1.json', 'aaa', 5], ['2.json', 'bbb', 5], ['3.json', '', -1], ['4.json', '', 0],
    ]);
  });

  it('Cowork 홈의 세션도 두 판이 같은 순서·같은 출처로 읽는다', async () => {
    write('1.json', 'host');
    const [root] = coworkSessionRootDirs(HOST_PLATFORM, process.env);
    for (const [i, name] of ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'].entries()) {
      const session = path.join(root!, 'org', 'user', name);
      const dir = path.join(session, '.claude', 'sessions');
      fs.mkdirSync(dir, { recursive: true });
      write('9.json', `cowork-${String(i)}`, dir);
      fs.utimesSync(session, 1_000 + i, 1_000 + i);
    }
    const homes = listClaudeConfigHomes();
    expect(homes).toHaveLength(3);
    const sync = readSessionRecords();
    __resetSessionRecordFilesForTest();
    __resetCoworkHomeCacheForTest();
    expect(await listClaudeConfigHomesAsync()).toEqual(homes);
    expect(await readSessionRecordsAsync()).toEqual(sync);
    expect(sync.map((r) => [r.sessionId, r.entrypoint])).toEqual([['host', 'cli'], ['cowork-1', 'cowork'], ['cowork-0', 'cowork']]);
  });

  it('세션 폴더가 없으면 둘 다 빈 목록이다', async () => {
    fs.rmSync(sessions, { recursive: true });
    expect(readSessionRecords()).toEqual([]);
    expect(await readSessionRecordsAsync()).toEqual([]);
  });
});

describe('세션 파일 기억 — 바뀐 것만 다시 연다', () => {
  it('그대로인 파일은 다시 열지 않는다 — 두 판이 기억을 나눠 쓴다', async () => {
    write('1.json', 'aaa');
    write('2.json', 'bbb');
    expect(await ids()).toEqual(['aaa', 'bbb']);
    const opens = countOpens();
    expect(await ids()).toEqual(['aaa', 'bbb']);
    expect(readSessionRecords().map((r) => r.sessionId)).toEqual(['aaa', 'bbb']);
    expect(opens()).toBe(0);
  });

  it('같은 크기로 바뀌어도 다시 읽는다 — 수정 시각까지 되돌려 놓아도', async () => {
    write('1.json', 'aaa');
    const file = path.join(sessions, '1.json');
    const before = fs.statSync(file);
    expect(await ids()).toEqual(['aaa']);
    write('1.json', 'zzz');
    fs.utimesSync(file, before.atime, before.mtime);
    expect(fs.statSync(file).size).toBe(before.size);
    expect(await ids()).toEqual(['zzz']);
  });

  it('잘렸다가 다시 자란 파일은 잘린 답을 붙들지 않는다', async () => {
    write('1.json', 'aaa');
    const whole = fs.readFileSync(path.join(sessions, '1.json'), 'utf8');
    fs.writeFileSync(path.join(sessions, '1.json'), whole.slice(0, 10));
    expect((await readSessionRecordsAsync())[0]?.startedAt).toBe(-1);
    fs.writeFileSync(path.join(sessions, '1.json'), whole);
    expect(await ids()).toEqual(['aaa']);
  });

  it('지워진 파일은 목록에서 빠지고, 같은 이름으로 다시 생기면 새 답이다', async () => {
    write('1.json', 'aaa');
    write('2.json', 'bbb');
    expect(await ids()).toEqual(['aaa', 'bbb']);
    fs.rmSync(path.join(sessions, '1.json'));
    expect(await ids()).toEqual(['bbb']);
    write('1.json', 'ccc');
    expect(await ids()).toEqual(['ccc', 'bbb']);
  });

  it('방금 고친 파일의 답은 기억하지 않는다 — 같은 눈금 안에서 또 바뀔 수 있다', async () => {
    ahead = 0;
    write('1.json', 'aaa');
    expect(await ids()).toEqual(['aaa']);
    const opens = countOpens();
    expect(await ids()).toEqual(['aaa']);
    expect(opens()).toBe(1);
  });
});
