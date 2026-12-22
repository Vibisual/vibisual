/**
 * §3.2.4 G축 — JSONL 을 고정 청크로 읽는다(통째로 읽으면 피크가 파일의 4~5배 — 실측 2026-08-14 V8 old space 3GB). 결과는 전량 읽기와 같다.
 * ⚠ **마지막 개행까지만** 디코드하고 남은 바이트는 다음 청크에 잇는다 — `0x0A` 는 멀티바이트 시퀀스에 끼지 않는다.
 */
import fs from 'node:fs';
import { JSONL_SCAN_CHUNK_BYTES } from '@vibisual/shared';
import { createFileLineScanner, type FileLineScanner, type LineConsumer } from './transcriptScanCore.js';

export type { ChunkScanResult, LineConsumer } from './transcriptScanCore.js';

/** `[start, end)` 의 **완결된 줄만** 먹인다. 빈 줄은 거른다. 본문은 워커와 함께 쓰는 한 벌이다(`transcriptScanCore`). */
export const scanFileLines: FileLineScanner = createFileLineScanner(fs, JSONL_SCAN_CHUNK_BYTES);

/** 메인 스레드가 한 번에 파싱하는 양 — 몇 ms 다. */
const FOLLOW_SLICE_BYTES = 256 * 1024;

/**
 * §9 — `scanFileLines(at.offset, end)` 와 같은 줄을 같은 순서로 먹이되, 읽기는 libuv 스레드가 하고 조각마다 이벤트 루프에 자리를 내준다.
 * `at.offset` 은 완결된 줄까지만 나아간다. 기다리는 사이 동기 읽기가 같은 `at` 을 앞으로 보냈으면 읽은 조각을 버리고 그 자리부터 잇는다(같은 줄 두 번 ❌).
 * 반환은 개행 없이 남은 꼬리. 동기 읽기가 이미 `end` 를 지나갔으면 `null`(꼬리도 그쪽이 안다).
 */
export async function followFileLines(
  filePath: string,
  end: number,
  at: { offset: number },
  onLine: (line: string) => void,
  sliceBytes: number = FOLLOW_SLICE_BYTES,
): Promise<string | null> {
  if (at.offset >= end) return '';
  const file = await fs.promises.open(filePath, 'r');
  try {
    let slice = sliceBytes;
    while (at.offset < end) {
      const from = at.offset;
      const buf = Buffer.allocUnsafe(Math.min(slice, end - from));
      let got = 0;
      while (got < buf.length) {
        const { bytesRead } = await file.read(buf, got, buf.length - got, from + got);
        if (bytesRead <= 0) break;
        got += bytesRead;
      }
      if (at.offset !== from) continue;
      const atEnd = got < buf.length || from + got >= end;
      const lastNewline = got > 0 ? buf.lastIndexOf(0x0a, got - 1) : -1;
      if (lastNewline < 0) {
        if (atEnd) return buf.toString('utf8', 0, got);
        slice *= 2; // 한 줄이 조각보다 길다 — 들어올 때까지 넓힌다
        continue;
      }
      for (const line of buf.toString('utf8', 0, lastNewline).split('\n')) if (line !== '') onLine(line);
      at.offset = from + lastNewline + 1;
      if (atEnd) return buf.toString('utf8', lastNewline + 1, got);
      slice = sliceBytes;
    }
    return null;
  } finally {
    await file.close().catch(() => { /* 이미 닫혔다 */ });
  }
}

/** 뒤에서 `maxLines` 줄이 시작하는 오프셋(모자라면 0) — 꼬리만 읽어 비용이 쓰는 줄 수에 비례한다. **맨 끝 개행은 세지 않는다**(세면 한 줄씩 밀린다). */
export function findTailLineOffset(
  filePath: string,
  maxLines: number,
  chunkBytes: number = JSONL_SCAN_CHUNK_BYTES,
): number {
  if (maxLines <= 0) return 0;
  let fd: number | null = null;
  try {
    const size = fs.statSync(filePath).size;
    if (size === 0) return 0;
    const step = chunkBytes > 0 ? chunkBytes : JSONL_SCAN_CHUNK_BYTES;
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.allocUnsafe(Math.min(step, size));
    let end = size; // 아직 안 본 구간의 끝(배타)
    let seen = 0;   // 뒤에서부터 센 줄 경계 수
    while (end > 0) {
      const from = Math.max(0, end - buf.length);
      const want = end - from;
      // 부분 읽기 대비 — 요청한 만큼 채운 뒤에 훑는다(안 채우면 그 구간을 영영 못 본다).
      let got = 0;
      while (got < want) {
        const n = fs.readSync(fd, buf, got, want - got, from + got);
        if (n <= 0) break;
        got += n;
      }
      if (got <= 0) break;
      for (let i = got - 1; i >= 0; i--) {
        if (buf[i] !== 0x0a) continue;
        const abs = from + i;
        if (abs === size - 1) continue; // 맨 끝 개행 = 마지막 줄의 종결자
        seen += 1;
        if (seen === maxLines) return abs + 1;
      }
      end = from;
    }
    return 0; // 줄이 maxLines 이하 — 처음부터 읽으면 된다
  } catch {
    return 0;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { /* 무시 */ }
    }
  }
}

/** **마지막 `maxLines` 줄만** 먹인다(= 전량 + `slice(-N)`). 시작점이 개행 뒤라 첫 줄이 반쪽이 안 되고, 개행 없는 마지막 줄도 먹인다. */
export function scanTailLines(
  filePath: string,
  maxLines: number,
  onLine: LineConsumer,
  chunkBytes: number = JSONL_SCAN_CHUNK_BYTES,
): void {
  let size: number;
  try {
    size = fs.statSync(filePath).size;
  } catch {
    return;
  }
  if (size === 0) return;
  const start = findTailLineOffset(filePath, maxLines, chunkBytes);
  const { pendingTail } = scanFileLines(filePath, start, size, onLine, chunkBytes);
  if (pendingTail !== '') onLine(pendingTail);
}

/**
 * **뒤에서 앞으로** 먹인다(`false` 면 멈춤) — `loadEventsBefore` 의 비용이 "기준 줄까지 거리 + N줄"이 된다. 개행에서 먼저 갈라 줄 단위로 디코드한다(경계 안전). 빈 줄 ❌.
 * 반환: 소비자가 멈췄으면 `true`.
 */
export function scanLinesBackward(
  filePath: string,
  onLine: LineConsumer,
  chunkBytes: number = JSONL_SCAN_CHUNK_BYTES,
): boolean {
  let fd: number | null = null;
  try {
    const size = fs.statSync(filePath).size;
    if (size === 0) return false;
    const step = chunkBytes > 0 ? chunkBytes : JSONL_SCAN_CHUNK_BYTES;
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.allocUnsafe(Math.min(step, size));
    let end = size; // 아직 안 본 구간의 끝(배타)
    // 뒤 청크의 첫 개행 앞 바이트 — 이 청크에서 시작한 줄의 뒷부분이다. 이 청크 뒤에 이어 붙인다.
    let carry: Buffer = Buffer.alloc(0);
    while (end > 0) {
      const from = Math.max(0, end - buf.length);
      const want = end - from;
      let got = 0;
      while (got < want) {
        const n = fs.readSync(fd, buf, got, want - got, from + got);
        if (n <= 0) break;
        got += n;
      }
      if (got < want) break; // 파일이 읽는 도중 줄었다 — 반쪽 줄을 먹이느니 여기서 멈춘다.
      const view = carry.length > 0 ? Buffer.concat([buf.subarray(0, got), carry]) : buf.subarray(0, got);
      let lineEnd = view.length;
      for (let i = view.length - 1; i >= 0; i--) {
        if (view[i] !== 0x0a) continue;
        if (i + 1 < lineEnd && onLine(view.subarray(i + 1, lineEnd).toString('utf8')) === false) return true;
        lineEnd = i;
      }
      // `Buffer.from` 으로 복사해야 다음 읽기가 `buf` 를 덮어써도 오염되지 않는다.
      carry = lineEnd > 0 ? Buffer.from(view.subarray(0, lineEnd)) : Buffer.alloc(0);
      end = from;
    }
    // 파일 첫 줄(앞에 개행이 없다).
    if (end === 0 && carry.length > 0 && onLine(carry.toString('utf8')) === false) return true;
    return false;
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { /* 무시 */ }
    }
  }
}

/** 전체를 청크로 훑는다(= `readFileSync(...).split('\n')`). 개행 없는 마지막 줄도 먹인다(`split` 이 내놓는다). */
export function scanWholeFileLines(
  filePath: string,
  onLine: LineConsumer,
  chunkBytes: number = JSONL_SCAN_CHUNK_BYTES,
): void {
  let size: number;
  try {
    size = fs.statSync(filePath).size;
  } catch {
    return;
  }
  const { pendingTail } = scanFileLines(filePath, 0, size, onLine, chunkBytes);
  if (pendingTail !== '') onLine(pendingTail);
}
