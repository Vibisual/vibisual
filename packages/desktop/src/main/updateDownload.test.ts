import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { downloadFile, fetchText, type DownloadOptions } from './updateDownload';
import { plainGet, startServer, type LocalServer } from './updateServer.testHelpers';

const BODY = randomBytes(256 * 1024);
const SHA = createHash('sha256').update(BODY).digest('hex');
/** 멈춤을 재는 시험만 짧게 준다. 나머지는 넉넉히 — 느린 러너에서 정상 받기가 멈춤으로 오판되지 않게. */
const IDLE_MS = 150;
const PATIENT_MS = 20_000;

let dir: string;
let dest: string;
let server: LocalServer | null = null;

async function serve(handler: (res: ServerResponse, url: string, base: string) => void): Promise<string> {
  server = await startServer((req, res, base) => handler(res, req.url ?? '', base));
  return `${server.base}/file.dmg`;
}

function get(url: string, opts: DownloadOptions = {}): Promise<string> {
  return downloadFile(url, dest, { httpGet: plainGet, idleTimeoutMs: PATIENT_MS, ...opts });
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'vibisual-dl-test-'));
  dest = path.join(dir, 'file.dmg');
});

afterEach(async () => {
  await server?.close();
  server = null;
  // 파일 핸들이 남아 있으면 Windows 에서 여기서 던진다.
  rmSync(dir, { recursive: true });
});

describe('downloadFile — 어떤 경우에도 끝난다', () => {
  it('정상: 파일을 그대로 쓰고 sha256 을 돌려준다', async () => {
    const url = await serve((res) => {
      res.writeHead(200, { 'Content-Length': BODY.length });
      res.end(BODY);
    });
    const onProgress = vi.fn();
    await expect(get(url, { expectedBytes: BODY.length, onProgress })).resolves.toBe(SHA);
    expect(readFileSync(dest).equals(BODY)).toBe(true);
    expect(onProgress).toHaveBeenCalled();
  });

  it('본문 도중 끊기면 실패로 끝난다', async () => {
    const url = await serve((res) => {
      res.writeHead(200, { 'Content-Length': BODY.length });
      res.write(BODY.subarray(0, 100_000), () => res.destroy());
    });
    await expect(get(url)).rejects.toThrow();
  });

  it('길이를 안 밝힌 응답이 도중에 끊겨도 실패로 끝난다', async () => {
    const url = await serve((res) => {
      res.writeHead(200);
      res.write(BODY.subarray(0, 100_000), () => res.destroy());
    });
    await expect(get(url)).rejects.toThrow();
  });

  it('본문 도중 멈추면 멈춤 시간 뒤 실패로 끝나고 연결도 끊는다', async () => {
    const url = await serve((res) => {
      res.writeHead(200, { 'Content-Length': BODY.length });
      res.write(BODY.subarray(0, 100_000));
    });
    await expect(get(url, { idleTimeoutMs: IDLE_MS })).rejects.toThrow(/stalled/);
    await vi.waitFor(async () => expect(await server?.openSockets()).toBe(0));
  });

  it('응답 머리글조차 안 오면 멈춤 시간 뒤 실패로 끝난다', async () => {
    const url = await serve(() => undefined);
    await expect(get(url, { idleTimeoutMs: IDLE_MS })).rejects.toThrow(/stalled/);
  });

  it('리다이렉트한 곳에서 멈춰도 실패로 끝난다', async () => {
    const url = await serve((res, at) => {
      if (at === '/file.dmg') res.writeHead(302, { Location: '/moved' }).end();
    });
    await expect(get(url, { idleTimeoutMs: IDLE_MS })).rejects.toThrow(/stalled/);
    expect(server?.hits).toEqual(['/file.dmg', '/moved']);
  });

  it('느려도 바이트가 오는 한 끊지 않는다 — 전체 시간 상한이 없다', async () => {
    const parts = 8;
    const size = BODY.length / parts;
    const url = await serve((res) => {
      res.writeHead(200, { 'Content-Length': BODY.length });
      let sent = 0;
      const timer = setInterval(() => {
        res.write(BODY.subarray(sent * size, (sent + 1) * size));
        sent += 1;
        if (sent === parts) {
          clearInterval(timer);
          res.end();
        }
      }, 100);
    });
    const startedAt = Date.now();
    await expect(get(url, { idleTimeoutMs: 500 })).resolves.toBe(SHA);
    expect(Date.now() - startedAt).toBeGreaterThan(500);
  });

  it('리다이렉트를 따라가 받는다(상대·절대 주소)', async () => {
    const url = await serve((res, at, base) => {
      if (at === '/file.dmg') return void res.writeHead(302, { Location: '/second' }).end();
      if (at === '/second') return void res.writeHead(301, { Location: `${base}/third` }).end();
      res.writeHead(200, { 'Content-Length': BODY.length }).end(BODY);
    });
    await expect(get(url)).resolves.toBe(SHA);
    expect(server?.hits).toEqual(['/file.dmg', '/second', '/third']);
  });

  it('리다이렉트가 끝없이 돌면 상한에서 멈춘다', async () => {
    const url = await serve((res) => res.writeHead(302, { Location: '/file.dmg' }).end());
    await expect(get(url)).rejects.toThrow(/too many redirects/);
    expect(server?.hits).toHaveLength(6);
  });

  it('엉뚱한 리다이렉트 주소·200 아닌 응답도 예외로 끝난다', async () => {
    const url = await serve((res, at) => {
      if (at === '/file.dmg') res.writeHead(302, { Location: 'http://[' }).end();
      else res.writeHead(503).end('busy');
    });
    await expect(get(url)).rejects.toThrow(/Invalid URL/);
    await expect(get(url.replace('file.dmg', 'other'))).rejects.toThrow('HTTP 503');
  });

  it('서버가 밝힌 크기가 릴리스와 다르면 파일을 만들기 전에 끊는다', async () => {
    const url = await serve((res) => res.writeHead(200, { 'Content-Length': BODY.length }).end(BODY));
    await expect(get(url, { expectedBytes: BODY.length + 1 })).rejects.toThrow(/size mismatch/);
    expect(existsSync(dest)).toBe(false);
  });

  it('길이를 안 밝힌 응답이 릴리스보다 크거나 작으면 실패로 끝난다', async () => {
    const url = await serve((res) => {
      res.writeHead(200);
      res.write(BODY.subarray(0, 100_000));
      res.end(BODY.subarray(100_000));
    });
    await expect(get(url, { expectedBytes: BODY.length - 1 })).rejects.toThrow(/size mismatch: more than/);
    await expect(get(url, { expectedBytes: BODY.length + 1 })).rejects.toThrow(/truncated/);
  });

  it('파일을 쓸 수 없으면 실패로 끝난다', async () => {
    const url = await serve((res) => res.writeHead(200, { 'Content-Length': BODY.length }).end(BODY));
    dest = path.join(dir, 'no-such-folder', 'file.dmg');
    await expect(get(url)).rejects.toThrow(/ENOENT/);
  });

  it('취소하면 끊고, 이미 취소된 신호면 요청하지 않는다', async () => {
    const url = await serve((res) => {
      res.writeHead(200, { 'Content-Length': BODY.length });
      res.write(BODY.subarray(0, 100_000));
    });
    const abort = new AbortController();
    const pending = get(url, { signal: abort.signal });
    const settled = expect(pending).rejects.toThrow('cancelled');
    await vi.waitFor(() => expect(existsSync(dest)).toBe(true));
    abort.abort();
    await settled;

    await expect(get(url, { signal: abort.signal })).rejects.toThrow('cancelled');
    expect(server?.hits).toHaveLength(1);
  });

  it('진행 보고가 던져도 실패로 끝난다', async () => {
    const url = await serve((res) => res.writeHead(200, { 'Content-Length': BODY.length }).end(BODY));
    const onProgress = (): void => { throw new Error('window is gone'); };
    await expect(get(url, { onProgress })).rejects.toThrow('window is gone');
  });

  it('기본 전송은 평문 http 를 거절한다', async () => {
    const url = await serve((res) => res.end('x'));
    await expect(downloadFile(url, dest)).rejects.toThrow(/http:/);
    expect(server?.hits).toEqual([]);
  });
});

describe('fetchText', () => {
  it('글을 받고, 멈추거나 끊기거나 너무 크면 실패로 끝난다', async () => {
    const url = await serve((res, at) => {
      if (at === '/ok') res.end('체크섬');
      else if (at === '/stall') res.write('half');
      else if (at === '/cut') res.write('half', () => res.destroy());
      else res.end('x'.repeat(2000));
    });
    const read = (name: string, idleTimeoutMs = PATIENT_MS): Promise<string> =>
      fetchText(url.replace('file.dmg', name), { httpGet: plainGet, idleTimeoutMs, maxBytes: 1000 });
    await expect(read('ok')).resolves.toBe('체크섬');
    await expect(read('stall', IDLE_MS)).rejects.toThrow(/stalled/);
    await expect(read('cut')).rejects.toThrow();
    await expect(read('big')).rejects.toThrow(/larger than/);
  });
});
