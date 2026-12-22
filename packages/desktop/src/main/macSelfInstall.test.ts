import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { prepareSelfInstall, sha256FromSums, type SelfInstallIo, type SelfInstallPrep } from './macSelfInstall';
import { plainGet, startServer, type LocalServer } from './updateServer.testHelpers';

const VERSION = '1.2.3';
const DMG = `Vibisual-${VERSION}-arm64.dmg`;
const BODY = randomBytes(64 * 1024);
const SHA = createHash('sha256').update(BODY).digest('hex');
const OTHER_SHA = 'a'.repeat(64);

interface Release {
  /** dmg 자산의 `digest`. undefined 면 필드 자체가 없다. */
  digest?: string;
  /** `SHA256SUMS.txt` 본문. undefined 면 자산이 없다. */
  sums?: string;
  size?: number;
  /** dmg 응답. 기본은 정상 전송. */
  sendDmg?: (res: ServerResponse) => void;
  sendSums?: (res: ServerResponse) => void;
}

let root: string;
let tmpRoot: string;
let exePath: string;
let server: LocalServer | null = null;

async function publish(release: Release): Promise<void> {
  server = await startServer((req, res, base) => {
    if (req.url === `/api/v${VERSION}`) {
      const assets: unknown[] = [
        { name: `Vibisual-${VERSION}.dmg`, browser_download_url: `${base}/intel`, digest: `sha256:${OTHER_SHA}` },
        { name: DMG, browser_download_url: `${base}/dmg`, size: release.size ?? BODY.length, digest: release.digest },
      ];
      if (release.sums !== undefined) assets.push({ name: 'SHA256SUMS.txt', browser_download_url: `${base}/sums` });
      res.end(JSON.stringify({ tag_name: `v${VERSION}`, assets }));
    } else if (req.url === '/dmg') {
      if (release.sendDmg) release.sendDmg(res);
      else res.writeHead(200, { 'Content-Length': BODY.length }).end(BODY);
    } else if (req.url === '/sums') {
      if (release.sendSums) release.sendSums(res);
      else res.end(release.sums);
    } else {
      res.writeHead(404).end();
    }
  });
}

function prepare(io: SelfInstallIo = {}, signal?: AbortSignal): Promise<SelfInstallPrep> {
  return prepareSelfInstall({
    version: VERSION,
    arch: 'arm64',
    exePath,
    signal,
    io: { httpGet: plainGet, idleTimeoutMs: 20_000, releaseApi: `${server?.base}/api`, tmpRoot, ...io },
  });
}

/** 해시 대조를 통과한 받기는 이미지 열기까지 간다. 내용이 dmg 가 아니므로 어느 OS 에서든 거기서 멈춘다. */
const PASSED_CHECKSUM = { ok: false, code: 'mount-failed' };

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'vibisual-self-install-test-'));
  tmpRoot = path.join(root, 'tmp');
  mkdirSync(tmpRoot);
  exePath = path.join(root, 'Vibisual.app', 'Contents', 'MacOS', 'Vibisual');
  mkdirSync(path.dirname(exePath), { recursive: true });
});

afterEach(async () => {
  await server?.close();
  server = null;
  rmSync(root, { recursive: true });
});

describe('prepareSelfInstall — 대조할 해시를 고르는 순서', () => {
  it('자산 digest 로 대조하고, 있으면 SHA256SUMS.txt 는 묻지 않는다', async () => {
    await publish({ digest: `sha256:${SHA.toUpperCase()}`, sums: `${OTHER_SHA}  ${DMG}\n` });
    await expect(prepare()).resolves.toMatchObject(PASSED_CHECKSUM);
    expect(server?.hits).toEqual([`/api/v${VERSION}`, '/dmg']);
  });

  it('digest 가 내용과 다르면 목록에 맞는 값이 있어도 버린다', async () => {
    await publish({ digest: `sha256:${OTHER_SHA}`, sums: `${SHA}  ${DMG}\n` });
    await expect(prepare()).resolves.toMatchObject({ ok: false, code: 'checksum-mismatch' });
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it('값이 빈 digest 는 대조를 건너뛰는 길이 아니다', async () => {
    await publish({ digest: 'sha256:', sums: `${SHA}  ${DMG}\n` });
    await expect(prepare()).resolves.toMatchObject({ ok: false, code: 'checksum-mismatch' });
  });

  it('digest 가 없으면 같은 릴리스의 SHA256SUMS.txt 로 대조한다', async () => {
    await publish({ sums: `${OTHER_SHA}  Vibisual-${VERSION}.dmg\n${SHA}  ${DMG}\n` });
    await expect(prepare()).resolves.toMatchObject(PASSED_CHECKSUM);
    expect(server?.hits).toEqual([`/api/v${VERSION}`, '/sums', '/dmg']);
  });

  it('SHA256SUMS.txt 의 값과 다르면 버린다', async () => {
    await publish({ sums: `${OTHER_SHA}  ${DMG}\n` });
    await expect(prepare()).resolves.toMatchObject({ ok: false, code: 'checksum-mismatch' });
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it('digest 도 목록도 없으면 받지 않고 이유를 알린다', async () => {
    await publish({});
    await expect(prepare()).resolves.toMatchObject({ ok: false, code: 'checksum-missing' });
    expect(server?.hits).toEqual([`/api/v${VERSION}`]);
  });

  it('목록에 이 파일 이름이 없으면 받지 않는다 — 비슷한 이름의 값을 쓰지 않는다', async () => {
    await publish({ sums: `${SHA}  Vibisual-${VERSION}.dmg\n${SHA}  old/${DMG}\n${SHA}  ${DMG}.blockmap\n` });
    await expect(prepare()).resolves.toMatchObject({ ok: false, code: 'checksum-missing' });
    expect(server?.hits).not.toContain('/dmg');
  });

  it('목록을 받지 못한 것은 "해시 없음"이 아니라 다시 받을 수 있는 실패다', async () => {
    await publish({ sums: '', sendSums: (res) => res.writeHead(500).end() });
    await expect(prepare()).resolves.toMatchObject({ ok: false, code: 'download-failed' });
    expect(server?.hits).not.toContain('/dmg');
  });
});

describe('prepareSelfInstall — 실패하면 임시 폴더를 지우고 끝난다', () => {
  const digest = `sha256:${SHA}`;

  it('도중에 끊긴 뒤 다시 부르면 처음부터 받는다', async () => {
    let attempt = 0;
    await publish({
      digest,
      sendDmg: (res) => {
        attempt += 1;
        res.writeHead(200, { 'Content-Length': BODY.length });
        if (attempt === 1) res.write(BODY.subarray(0, 20_000), () => res.destroy());
        else res.end(BODY);
      },
    });
    await expect(prepare()).resolves.toMatchObject({ ok: false, code: 'download-failed' });
    expect(readdirSync(tmpRoot)).toEqual([]);

    await expect(prepare()).resolves.toMatchObject(PASSED_CHECKSUM);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it('본문이 멈추면 실패로 끝난다', async () => {
    await publish({
      digest,
      sendDmg: (res) => {
        res.writeHead(200, { 'Content-Length': BODY.length });
        res.write(BODY.subarray(0, 20_000));
      },
    });
    const result = await prepare({ idleTimeoutMs: 300 });
    expect(result).toMatchObject({ ok: false, code: 'download-failed', message: expect.stringMatching(/stalled/) });
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it('릴리스가 밝힌 크기와 다르면 실패로 끝난다', async () => {
    await publish({ digest, size: BODY.length + 1 });
    await expect(prepare()).resolves.toMatchObject({ ok: false, code: 'download-failed' });
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it('취소하면 끊고 임시 폴더를 지운다', async () => {
    const abort = new AbortController();
    await publish({
      digest,
      sendDmg: (res) => {
        res.writeHead(200, { 'Content-Length': BODY.length });
        res.write(BODY.subarray(0, 20_000), () => abort.abort());
      },
    });
    await expect(prepare({}, abort.signal)).resolves.toMatchObject({ ok: false, message: 'cancelled' });
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it('릴리스 조회가 안 되거나 임시 폴더를 못 만들어도 던지지 않는다', async () => {
    await publish({ digest });
    await expect(prepare({ releaseApi: `${server?.base}/none` })).resolves.toMatchObject({
      ok: false,
      code: 'download-failed',
      message: 'release lookup failed (HTTP 404)',
    });
    await expect(prepare({ tmpRoot: path.join(root, 'missing') })).resolves.toMatchObject({
      ok: false,
      code: 'download-failed',
    });
  });

  it('이 아키텍처 파일이 없으면 다른 파일로 대신 받지 않는다', async () => {
    server = await startServer((_req, res, base) => {
      res.end(JSON.stringify({ assets: [{ name: `Vibisual-${VERSION}.dmg`, browser_download_url: `${base}/intel`, digest }] }));
    });
    await expect(prepare()).resolves.toMatchObject({ ok: false, code: 'download-failed' });
    expect(server.hits).toEqual([`/api/v${VERSION}`]);
  });
});

describe('sha256FromSums', () => {
  it('두 표기(글·이진)와 CRLF 를 읽고 이름이 정확히 같은 줄만 고른다', () => {
    expect(sha256FromSums(`${SHA}  ${DMG}\r\n${OTHER_SHA}  x${DMG}\r\n`, DMG)).toBe(SHA);
    expect(sha256FromSums(`${SHA.toUpperCase()} *${DMG}\n`, DMG)).toBe(SHA);
  });

  it('없는 이름·깨진 줄·서로 다른 값이 둘이면 null', () => {
    expect(sha256FromSums(`${SHA}  ${DMG}\n`, DMG.toLowerCase())).toBeNull();
    expect(sha256FromSums(`${SHA.slice(1)}  ${DMG}\n<html>`, DMG)).toBeNull();
    expect(sha256FromSums(`${SHA}  ${DMG}\n${OTHER_SHA}  ${DMG}\n`, DMG)).toBeNull();
    expect(sha256FromSums(`${SHA}  ${DMG}\n${SHA}  ${DMG}\n`, DMG)).toBe(SHA);
  });
});
