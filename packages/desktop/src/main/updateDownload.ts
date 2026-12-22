/**
 * 업데이트 파일 받기(SCENARIO §4 「macOS 자체 설치」 ⑧). 어떤 경우에도 끝이 난다 — 값을 돌려주거나 예외를 던진다.
 * electron 을 부르지 않는 순수 모듈이라 로컬 HTTP 서버로 그대로 시험한다.
 */

import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import type { ClientRequest, IncomingMessage, RequestOptions } from 'node:http';
import https from 'node:https';
import { addAbortSignal } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** 이 시간(ms) 동안 한 바이트도 안 오면 실패로 끝낸다. 전체 시간 상한은 일부러 없다 — 느린 회선도 끝까지 받게. */
export const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000;
/** 리다이렉트 상한. GitHub 자산은 objects.githubusercontent.com 으로 한 번 튄다. */
const MAX_REDIRECTS = 5;
/** 진행 보고 간격(ms) — 매 청크마다 전 창에 broadcast 하면 그것만으로 UI 가 밀린다. */
const PROGRESS_INTERVAL_MS = 300;

/** 다운로드 진행 보고(퍼센트·속도) — `UpdateState` 로 그대로 흘러간다. */
export type ProgressFn = (percent: number, bytesPerSecond: number) => void;

export type HttpGet = (
  url: URL,
  options: RequestOptions,
  onResponse: (res: IncomingMessage) => void,
) => ClientRequest;

export interface TransferOptions {
  /** 취소 신호(앱 종료). */
  signal?: AbortSignal;
  idleTimeoutMs?: number;
  /** 시험용 교체 자리. 기본 `https.get` 은 http 주소를 거절하므로 평문으로 내려가는 리다이렉트도 여기서 막힌다. */
  httpGet?: HttpGet;
}

export interface DownloadOptions extends TransferOptions {
  /** 릴리스가 밝힌 파일 크기. 다르면 받기 전에, 넘치면 넘치는 순간 끊는다. */
  expectedBytes?: number;
  onProgress?: ProgressFn;
}

interface BodyContext {
  res: IncomingMessage;
  signal: AbortSignal;
  /** 바이트가 왔다 — 멈춤 시계를 되감는다. */
  touch: () => void;
}

function requestOnce(
  url: URL,
  options: RequestOptions,
  httpGet: HttpGet,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    // 'error' 는 응답을 받은 뒤에도 온다(소켓 끊김). 리스너를 떼면 잡히지 않은 예외로 앱이 죽는다.
    httpGet(url, options, resolve).on('error', reject);
  });
}

/** 리다이렉트를 따라가 200 응답을 연다. */
async function openBody(
  url: string,
  options: RequestOptions,
  httpGet: HttpGet,
  touch: () => void,
): Promise<IncomingMessage> {
  let target = new URL(url);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await requestOnce(target, options, httpGet);
    touch();
    const status = res.statusCode ?? 0;
    if (status === 200) return res;
    res.destroy();
    const location = res.headers.location;
    if (status < 300 || status >= 400 || !location) throw new Error(`HTTP ${status}`);
    target = new URL(location, target);
  }
  throw new Error('too many redirects');
}

/** 요청 하나의 수명 — 멈춤 시계와 취소를 한 신호로 모아, 어느 단계에서 끊기든 같은 자리로 나온다. */
async function transfer<T>(
  url: string,
  accept: string,
  opts: TransferOptions,
  consume: (ctx: BodyContext) => Promise<T>,
): Promise<T> {
  const { signal: cancelSignal, idleTimeoutMs = DOWNLOAD_IDLE_TIMEOUT_MS, httpGet = https.get } = opts;
  const abort = new AbortController();
  const timer = setTimeout(() => {
    abort.abort(new Error(`stalled: no data for ${Math.round(idleTimeoutMs / 1000)}s`));
  }, idleTimeoutMs);
  const touch = (): void => {
    timer.refresh();
  };
  const cancel = (): void => abort.abort(new Error('cancelled'));
  if (cancelSignal?.aborted) cancel();
  cancelSignal?.addEventListener('abort', cancel, { once: true });

  try {
    const headers = { 'User-Agent': 'vibisual-updater', Accept: accept };
    const res = await openBody(url, { headers, signal: abort.signal }, httpGet, touch);
    addAbortSignal(abort.signal, res);
    return await consume({ res, signal: abort.signal, touch });
  } catch (err) {
    // 끊은 것이 우리면 스트림이 낸 'aborted' 대신 끊은 이유를 말한다.
    throw abort.signal.aborted ? abort.signal.reason : err;
  } finally {
    clearTimeout(timer);
    cancelSignal?.removeEventListener('abort', cancel);
  }
}

/** 파일을 받아 `dest` 에 쓰고 내용의 sha256(소문자 hex)을 돌려준다. 던질 때는 파일 핸들이 이미 닫혀 있다. */
export function downloadFile(url: string, dest: string, opts: DownloadOptions = {}): Promise<string> {
  const { expectedBytes, onProgress } = opts;
  return transfer(url, '*/*', opts, async ({ res, signal, touch }) => {
    const declared = Number(res.headers['content-length']) || 0;
    const total = expectedBytes ?? declared;
    if (declared > 0 && declared !== total) {
      res.destroy();
      throw new Error(`size mismatch: server sends ${declared} bytes, release lists ${total}`);
    }

    const hash = createHash('sha256');
    const startedAt = Date.now();
    let received = 0;
    let lastReport = 0;
    const measure = async function* (source: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
      for await (const chunk of source) {
        touch();
        received += chunk.length;
        if (total > 0 && received > total) throw new Error(`size mismatch: more than ${total} bytes`);
        hash.update(chunk);
        const now = Date.now();
        if (onProgress && now - lastReport >= PROGRESS_INTERVAL_MS) {
          lastReport = now;
          const secs = Math.max(0.001, (now - startedAt) / 1000);
          onProgress(total > 0 ? Math.round((received / total) * 100) : 0, Math.round(received / secs));
        }
        yield chunk;
      }
    };

    const out = createWriteStream(dest);
    try {
      await pipeline(res, measure, out, { signal });
    } catch (err) {
      // 핸들이 열린 채면 뒤따르는 임시 폴더 삭제가 실패하거나 파일이 다시 생긴다.
      if (!out.closed) await new Promise<void>((resolve) => out.once('close', () => resolve()));
      throw err;
    }
    if (total > 0 && received !== total) {
      throw new Error(`size mismatch: truncated download (${received}/${total} bytes)`);
    }
    return hash.digest('hex');
  });
}

/** 작은 글 응답(릴리스 조회·체크섬 목록)을 받는다. `maxBytes` 를 넘으면 끊는다. */
export function fetchText(
  url: string,
  opts: TransferOptions & { maxBytes: number; accept?: string },
): Promise<string> {
  return transfer(url, opts.accept ?? 'text/plain, */*', opts, async ({ res, touch }) => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res as AsyncIterable<Buffer>) {
      touch();
      size += chunk.length;
      if (size > opts.maxBytes) throw new Error(`response larger than ${opts.maxBytes} bytes`);
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  });
}
