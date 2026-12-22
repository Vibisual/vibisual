#!/usr/bin/env node
/**
 * 린트를 패키지마다 따로 띄워 동시에 돌린다 — 타입 정보가 필요한 규칙이 있어 한 프로세스로 돌리면 몇 분이 걸린다.
 *   pnpm lint            기준선에 없는 위반이 있으면 실패
 *   pnpm lint:prune      고쳐서 사라진 만큼 기준선을 줄인다(새 위반을 받아 주지 않는다)
 *   pnpm lint:baseline   지금 걸리는 것을 전부 새 기준선으로 얼린다
 * 패키지 이름을 붙이면 그것만 본다: `pnpm lint server`. 기준선 갱신은 언제나 전체다.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SUPPRESSIONS = path.join(ROOT, 'eslint-suppressions.json');
/** 파일이 많은 패키지 — 먼저 시작하고, 코어가 넉넉하면 안에서도 둘로 나눈다. */
const HEAVY = ['client', 'server'];

/** 큰 것부터. 남은 자리는 작은 것들이 채운다. */
export function orderPackages(names) {
  const rank = (name) => { const i = HEAVY.indexOf(name); return i < 0 ? HEAVY.length : i; };
  return [...names].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
}

/** 동시에 띄울 수 — 프로세스마다 타입 정보를 몇 GB 까지 들고 있어 코어와 메모리 중 적은 쪽에 맞춘다. */
export function planPool(cores, memoryBytes) {
  const byMemory = Math.floor(memoryBytes / (4 * 1024 ** 3));
  const processes = Math.max(1, Math.min(cores - 1, byMemory));
  return { processes, threadsForHeavy: cores >= 12 && byMemory >= 6 ? 2 : 1 };
}

/** 패키지별로 나온 기준선을 하나로 — 이름순이라 바뀐 줄만 diff 에 뜬다. */
export function mergeSuppressions(parts) {
  const merged = Object.assign({}, ...parts);
  return Object.fromEntries(Object.keys(merged).sort().map((file) => [file, merged[file]]));
}

/** 기준선에서 그 패키지 몫만. 남의 몫을 주면 "사라진 위반"으로 센다. */
export function suppressionsOf(all, name) {
  return Object.fromEntries(Object.entries(all).filter(([file]) => file.startsWith(`packages/${name}/`)));
}

function eslintBin() {
  return path.join(path.dirname(createRequire(import.meta.url).resolve('eslint/package.json')), 'bin', 'eslint.js');
}

function run(name, args, threads) {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [
      '--max-old-space-size=8192', eslintBin(), `packages/${name}/src`, `--concurrency=${threads}`, ...args,
    ], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => { out += chunk; });
    }
    const done = (code, text) => resolve({ name, code, out: text, seconds: Math.round((Date.now() - started) / 1000) });
    child.on('error', (err) => done(2, String(err)));
    child.on('close', (code) => done(code ?? 2, out));
  });
}

async function main(argv) {
  const mode = argv.includes('--baseline') ? 'baseline' : argv.includes('--prune') ? 'prune' : 'check';
  const every = fs.readdirSync(path.join(ROOT, 'packages')).filter((name) => fs.existsSync(path.join(ROOT, 'packages', name, 'src')));
  const asked = argv.filter((arg) => !arg.startsWith('-'));
  const unknown = asked.filter((name) => !every.includes(name));
  if (unknown.length > 0) {
    console.error(`없는 패키지입니다: ${unknown.join(', ')} (있는 것: ${every.join(', ')})`);
    return 2;
  }
  const names = orderPackages(mode === 'check' && asked.length > 0 ? asked : every);
  const { processes, threadsForHeavy } = planPool(os.availableParallelism(), os.totalmem());
  const frozen = fs.existsSync(SUPPRESSIONS) ? JSON.parse(fs.readFileSync(SUPPRESSIONS, 'utf8')) : {};
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'vib-lint-'));
  const started = Date.now();
  const failed = [];
  const crashed = [];
  const parts = [];
  try {
    const queue = [...names];
    const worker = async () => {
      for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
        // 같은 파일을 여럿이 고쳐 쓰면 서로 지운다 — 패키지마다 제 몫만 떼어 주고 끝난 뒤 합친다.
        const file = path.join(work, `${name}.json`);
        fs.writeFileSync(file, JSON.stringify(mode === 'baseline' ? {} : suppressionsOf(frozen, name)));
        const flags = ['--suppressions-location', file];
        if (mode === 'baseline') flags.push('--suppress-all');
        if (mode === 'prune') flags.push('--prune-suppressions');
        const result = await run(name, flags, HEAVY.includes(name) ? threadsForHeavy : 1);
        parts.push(JSON.parse(fs.readFileSync(file, 'utf8')));
        if (result.code !== 0) failed.push(name);
        // ESLint 는 위반이면 1, 끝까지 못 돌았으면 그 밖의 값을 준다.
        if (result.code > 1 || result.code < 0) crashed.push(name);
        console.log(result.code === 0 ? `${name} ${result.seconds}초` : `\n── ${name} ${result.seconds}초\n${result.out.trim()}\n`);
      }
    };
    await Promise.all(Array.from({ length: Math.min(processes, names.length) }, worker));
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (mode !== 'check' && crashed.length > 0) {
    console.error(`기준선을 그대로 두었습니다 — 끝까지 돌지 못한 패키지가 있습니다: ${crashed.join(', ')}`);
  } else if (mode !== 'check') {
    fs.writeFileSync(SUPPRESSIONS, `${JSON.stringify(mergeSuppressions(parts), null, 2)}\n`);
    console.log(`기준선을 다시 적었습니다: ${path.relative(ROOT, SUPPRESSIONS)}`);
  }
  console.log(failed.length === 0
    ? `린트 통과 (${names.length}개 패키지, ${seconds}초)`
    : `\n린트 실패: ${failed.join(', ')} (${seconds}초)\n위반을 고쳤는데 "suppressions left" 가 뜨면 \`pnpm lint:prune\` 을 돌립니다.`);
  return failed.length === 0 ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
