import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { enableLinearRegexpFallback } from './regexpGuard';

/** 새 프로세스에서 — V8 설정은 프로세스 전체에 걸리고 되돌릴 수 없다. */
function run(flags: readonly string[], body: string): string {
  const setup = flags.map((f) => `require('node:v8').setFlagsFromString(${JSON.stringify(f)});`).join('');
  return execFileSync(process.execPath, ['-e', setup + body], { encoding: 'utf8', timeout: 20_000 }).trim();
}

function chosenFlags(): string[] {
  const flags: string[] = [];
  enableLinearRegexpFallback((flag) => flags.push(flag));
  return flags;
}

describe('enableLinearRegexpFallback — 역추적이 폭주하면 선형 엔진으로', () => {
  // 옛 엔진만으로는 2^60 번 — 넘기지 않으면 시간 제한에 걸린다.
  it('지수로 늘어나는 정규식이 끝난다', () => {
    expect(run(chosenFlags(), "console.log(/(x+x+)+y/.exec('x'.repeat(60)))")).toBe('null');
  });

  it('뒤에 띄운 워커에도 걸린다', () => {
    const worker = "require('node:worker_threads').parentPort.postMessage(String(/(x+x+)+y/.exec('x'.repeat(60))))";
    expect(run(chosenFlags(), `new (require('node:worker_threads').Worker)(${JSON.stringify(worker)},{eval:true}).on('message',(m)=>console.log(m))`)).toBe('null');
  });

  it('넘겨 푼 답도 같다 — 자리·묶음', () => {
    const body = "const m=/(a+a+)+(b)(c)?/.exec('z'+'a'.repeat(40)+'b'); console.log(JSON.stringify([m.index,m[0].length,m[2],m[3]??null]))";
    expect(run(['--regexp-backtracks-before-fallback=1', '--enable-experimental-regexp-engine-on-excessive-backtracks'], body)).toBe('[1,41,"b",null]');
  });

  it('이 V8 이 설정을 모르면 조용히 지나간다', () => {
    expect(() => enableLinearRegexpFallback(() => { throw new Error('unknown flag'); })).not.toThrow();
  });
});
