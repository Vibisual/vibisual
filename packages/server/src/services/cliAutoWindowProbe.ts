import { spawn } from 'node:child_process';
import os from 'node:os';
import { claudeSpawnEnv, noteClaudeSpawnFailure } from './claudeBin.js';
import { buildCliInvocation } from './claudeCliRun.js';
import { CLI_MODEL_LIST_ARGS } from './cliModelListProbe.js';

/**
 * §4 상태바 자동 압축 칸 (C) — `auto` 가 지금 몇 토큰인지 설치된 CLI 에 묻는다.
 * `/autocompact` 는 로컬 명령이라 모델을 부르지 않는다(비용 0 — 실측 2.1.354). 근거: 공개 문서 code.claude.com/docs/en/model-config.
 */

/** 서버가 맞춘 창은 뜬 지 몇 초 뒤에 온다. 그 전의 답은 모델 창이라, 이만큼은 다시 묻는다. */
const SETTLE_MS = 8_000;
const RETRY_GAP_MS = 1_000;
const TIMEOUT_MS = 20_000;

export interface CliAutoWindow {
  window: number;
  /** CLI 가 이 모델에 따로 맞춘 창인가. 아니면 모델 창 그대로다. */
  tuned: boolean;
}

const UNIT = { k: 1_000, m: 1_000_000 } as const;

/** `auto (400k tokens)` → 맞춘 창, `200k tokens (default for this model)` → 모델 창. 환경 변수·설정이 정한 답과 모르는 글은 `null`. */
export function parseAutoWindowAnswer(text: string): CliAutoWindow | null {
  const line = text.split('\n', 1)[0] ?? '';
  const m = /\bauto \((\d+(?:\.\d+)?)([km]) tokens\)/i.exec(line) ?? /:\s*(\d+(?:\.\d+)?)([km]) tokens \(default for this model\)/i.exec(line);
  if (!m) return null;
  const window = Math.round(Number(m[1]) * UNIT[m[2]!.toLowerCase() as keyof typeof UNIT]);
  return window > 0 ? { window, tuned: / auto \(/i.test(line) } : null;
}

/** 프롬프트 없이 띄운 CLI 에 물어 답을 받는다. 훅·MCP·세션 기록은 끈다(모델 목록 묻기와 같은 인자). 못 받으면 `null`. */
export function askCliAutoWindow(
  binPath: string,
  model: string,
  { spawnFn = spawn, platform = process.platform, settleMs = SETTLE_MS, retryGapMs = RETRY_GAP_MS }: {
    spawnFn?: typeof spawn; platform?: NodeJS.Platform; settleMs?: number; retryGapMs?: number;
  } = {},
): Promise<CliAutoWindow | null> {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let last: CliAutoWindow | null = null;
    let buffer = '';
    let done = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let child: ReturnType<typeof spawn>;
    try {
      const invocation = buildCliInvocation(binPath, [...CLI_MODEL_LIST_ARGS, '--model', model], platform);
      child = spawnFn(invocation.file, invocation.args, {
        shell: invocation.shell,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
        cwd: os.homedir(),
        env: claudeSpawnEnv(process.env, binPath),
      });
    } catch {
      resolve(null);
      return;
    }
    const finish = (): void => {
      if (done) return;
      done = true;
      clearTimeout(retry);
      clearTimeout(timer);
      // stdin 을 닫으면 스스로 끝난다. 안 끝나는 판만 내린다.
      try { child.stdin?.end(); } catch { /* 이미 닫힘 */ }
      const reap = setTimeout(() => { try { child.kill(); } catch { /* 이미 끝남 */ } }, 2_000);
      reap.unref?.();
      child.once('close', () => clearTimeout(reap));
      resolve(last);
    };
    const timer = setTimeout(finish, TIMEOUT_MS);
    const ask = (): void => {
      if (done) return;
      child.stdin?.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: '/autocompact' } })}\n`);
    };
    child.stdin?.on('error', () => finish());
    child.on('error', (err) => { noteClaudeSpawnFailure(err); finish(); });
    child.on('close', finish);
    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      for (let nl = buffer.indexOf('\n'); nl >= 0; nl = buffer.indexOf('\n')) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        if (!line.includes('"type":"result"')) continue;
        let result: unknown;
        try { result = (JSON.parse(line) as { result?: unknown }).result; } catch { continue; }
        const answer = typeof result === 'string' ? parseAutoWindowAnswer(result) : null;
        // 모르는 답이면 더 묻지 않는다 — 이 명령을 모르는 판에 되풀이해 보내지 않는다.
        if (!answer) { finish(); return; }
        last = answer;
        if (answer.tuned || Date.now() - startedAt >= settleMs) { finish(); return; }
        retry = setTimeout(ask, retryGapMs);
      }
    });
    ask();
  });
}
