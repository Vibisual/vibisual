/**
 * 경로 시험이 띄운 서버 프로세스의 울타리. `node --require` 로 서버보다 먼저 실린다.
 * 임시 폴더 밖 쓰기 · 실제 사용자 폴더 읽기 · 남의 프로세스 끄기 · 진짜 엔진·화면 프로그램 실행을 막고 한 줄씩 적는다. 한 줄이라도 있으면 시험이 실패한다.
 * 막은 호출은 "없는 파일·없는 프로그램"으로 보이게 한다 — 서버가 새 사용자의 PC 에서처럼 계속 돈다.
 * ⚠ CommonJS + `--require` 여야 한다. 워커 스레드도 이 인자를 물려받는데, `--import` 로 실은 것은 워커의 첫 코드보다 늦게 돌아 그 사이의 쓰기를 놓친다.
 */
'use strict';
const childProcess = require('node:child_process');
const fs = require('node:fs');
const { syncBuiltinESMExports } = require('node:module');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');

const CONFIG = process.env.VIBISUAL_TEST_SANDBOX_GUARD;

/** `path.relative` 는 Windows 에서 대소문자를 가리지 않고, mac 은 비교 전에 실경로로 풀어 맞춘다(`canonical`). */
function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}
const raw = { appendFileSync: fs.appendFileSync, realpathSync: fs.realpathSync.native };

/** 있는 데까지 실경로로 푼다 — 임시 폴더 안의 링크를 타고 밖으로 나가는 쓰기를 잡는다. */
function canonical(p) {
  let head = path.resolve(p);
  const tail = [];
  for (;;) {
    try {
      return path.join(raw.realpathSync(head), ...tail);
    } catch {
      const parent = path.dirname(head);
      if (parent === head) return path.resolve(p);
      tail.unshift(path.basename(head));
      head = parent;
    }
  }
}

/** 숫자(fd)·핸들은 null — 여는 자리에서 이미 검사했다. */
function toPath(value) {
  if (typeof value === 'string') return value;
  if (value instanceof URL) return value.protocol === 'file:' ? fileURLToPath(value) : null;
  if (Buffer.isBuffer(value)) return value.toString('utf8');
  return null;
}

/** @param {{ root: string, privateRoots: string[], readable: string[], logFile: string }} config */
function install(config) {
  const note = (entry) => {
    try {
      raw.appendFileSync(config.logFile, `${JSON.stringify(entry)}\n`);
    } catch { /* 임시 폴더가 이미 걷혔다 — 종료 직전 */ }
  };
  const violation = (what, detail) => {
    const at = (new Error().stack ?? '').split('\n').slice(1).filter((l) => !l.includes('sandboxGuard')).slice(0, 6).map((l) => l.trim()).join(' < ');
    note({ kind: 'violation', what, detail: `${detail}  @ ${at}` });
  };

  const isDevNull = (p) => p === os.devNull || p === '/dev/null' || /[\\/]nul$/i.test(p);
  const writable = (p) => isDevNull(p) || isInside(canonical(p), config.root);
  const isPrivate = (p) => {
    const abs = path.resolve(p);
    if (isInside(abs, config.root) || config.readable.some((r) => isInside(abs, r))) return false;
    return config.privateRoots.some((r) => isInside(abs, r));
  };
  const denied = (call, p) =>
    Object.assign(new Error(`ENOENT: blocked by the test sandbox, ${call} '${p}'`), { code: 'ENOENT', errno: -2, syscall: call, path: p });

  // ─── 파일 ─── 판정 함수는 인자를 받아, 막아야 하면 던질 오류를 아니면 null 을 준다.
  const judgeAt = (verb, refused) => (name, ...at) => (args) => {
    for (const i of at) {
      const p = toPath(args[i]);
      if (p !== null && refused(p)) {
        violation(`${verb} ${name}`, p);
        return denied(name, p);
      }
    }
    return null;
  };
  const readAt = judgeAt('read', isPrivate);
  const writeAt = judgeAt('write', (p) => !writable(p));
  const both = (first, second) => (args) => first(args) ?? second(args);
  const { O_WRONLY, O_RDWR, O_CREAT, O_TRUNC, O_APPEND } = fs.constants;
  const opens = (args) => {
    const flags = typeof args[1] === 'string' || typeof args[1] === 'number' ? args[1] : 'r';
    const writes = typeof flags === 'string' ? /[wa+]/.test(flags) : (flags & (O_WRONLY | O_RDWR | O_CREAT | O_TRUNC | O_APPEND)) !== 0;
    return (writes ? writeAt : readAt)('open', 0)(args);
  };

  /** 이름 → 판정. 동기판·콜백판·promises 판이 같은 이름을 쓴다. */
  const judges = {
    open: opens,
    rename: writeAt('rename', 0, 1),
    link: both(readAt('link', 0), writeAt('link', 1)),
    symlink: writeAt('symlink', 1),
    copyFile: both(readAt('copyFile', 0), writeAt('copyFile', 1)),
    cp: both(readAt('cp', 0), writeAt('cp', 1)),
  };
  for (const name of ['writeFile', 'appendFile', 'mkdir', 'mkdtemp', 'rm', 'rmdir', 'unlink', 'truncate', 'chmod', 'lchmod', 'chown', 'lchown', 'utimes', 'lutimes']) {
    judges[name] = writeAt(name, 0);
  }
  for (const name of ['readFile', 'readdir', 'opendir', 'stat', 'lstat', 'statfs', 'access', 'realpath', 'readlink', 'watch', 'watchFile']) {
    judges[name] = readAt(name, 0);
  }

  const wrap = (owner, key, make) => {
    const original = owner[key];
    if (typeof original !== 'function') return;
    const wrapped = make(original);
    // `realpath.native`·`exists[promisify.custom]` 처럼 함수에 붙은 것을 잃지 않게.
    for (const own of Reflect.ownKeys(original)) {
      if (own !== 'length' && own !== 'name' && own !== 'prototype') Object.defineProperty(wrapped, own, Object.getOwnPropertyDescriptor(original, own));
    }
    owner[key] = wrapped;
  };
  const throwing = (judge) => (original) => function sandboxed(...args) {
    const err = judge(args);
    if (err) throw err;
    return original.apply(this, args);
  };

  for (const [name, judge] of Object.entries(judges)) {
    wrap(fs, `${name}Sync`, (original) => function sandboxed(...args) {
      const err = judge(args);
      if (!err) return original.apply(this, args);
      if ((name === 'stat' || name === 'lstat') && args[1]?.throwIfNoEntry === false) return undefined;
      throw err;
    });
    wrap(fs, name, name.startsWith('watch') ? throwing(judge) : (original) => function sandboxed(...args) {
      const err = judge(args);
      if (!err) return original.apply(this, args);
      const cb = args.findLast((a) => typeof a === 'function');
      if (!cb) throw err;
      process.nextTick(() => cb(err));
      return undefined;
    });
    wrap(fs.promises, name, (original) => function sandboxed(...args) {
      const err = judge(args);
      return err ? Promise.reject(err) : original.apply(this, args);
    });
  }
  wrap(fs, 'existsSync', (original) => (...args) => (readAt('exists', 0)(args) ? false : original(...args)));
  wrap(fs, 'createWriteStream', throwing(writeAt('createWriteStream', 0)));
  wrap(fs, 'createReadStream', throwing(readAt('createReadStream', 0)));
  wrap(fs.realpathSync, 'native', throwing(readAt('realpath', 0)));

  // ─── 자식 프로세스 ───
  const ownPids = new Set([process.pid]);
  const blockedFile = path.join(config.root, 'blocked-by-test-sandbox');
  const ENGINE = /^(claude|codex)(\.(exe|cmd|bat|ps1))?$/i;
  const SCREEN = /^(explorer|open|xdg-open|gio|osascript|zenity|kdialog|notepad|code|cursor|start)(\.(exe|cmd))?$/i;
  const KILLER = /^(taskkill|kill|pkill|killall|tskill)(\.exe)?$/i;
  const baseOf = (token) => token.split(/[\\/]/).pop() ?? token;

  /** 띄우면 안 되는 명령이면 그 까닭. 엔진은 임시 폴더의 대역이거나 이름뿐일 때만(PATH 에는 대역만 있다) 허용한다. */
  const refuse = (file, args) => {
    const tokens = [file, ...args.flatMap((a) => a.split(/["'\s]+/))].filter(Boolean);
    const engine = tokens.find((t) => ENGINE.test(baseOf(t)) && /[\\/]/.test(t) && !isInside(canonical(t), config.root));
    if (engine) return `real engine ${engine}`;
    if (SCREEN.test(baseOf(file)) || (/^powershell/i.test(baseOf(file)) && args.includes('-STA'))) return 'desktop window';
    if (KILLER.test(baseOf(file)) || /\bstop-process\b/i.test(args.join(' '))) {
      const pids = [...args.join(' ').matchAll(/\b\d{2,}\b/g)].map((m) => Number(m[0]));
      if (pids.length === 0 || pids.some((pid) => !ownPids.has(pid))) return 'kills a process this server did not start';
    }
    return null;
  };
  const allowed = (file, args) => {
    const reason = refuse(file, args);
    if (reason) violation('spawn', `${reason}: ${file} ${args.join(' ').slice(0, 300)}`);
    return reason === null;
  };

  wrap(childProcess.ChildProcess.prototype, 'spawn', (original) => function sandboxed(options) {
    const args = (options.args ?? []).slice(1);
    // 없는 실행본으로 바꿔 치면 Node 가 평소의 ENOENT 를 비동기로 올려 준다 — 호출부는 "설치 안 됨" 길을 탄다.
    const result = original.call(this, allowed(options.file, args) ? options : { ...options, file: blockedFile, args: [blockedFile] });
    if (this.pid) {
      ownPids.add(this.pid);
      note({ kind: 'spawn', what: options.file, detail: args.join(' ').slice(0, 300), pid: this.pid });
    }
    return result;
  });
  for (const key of ['spawnSync', 'execFileSync', 'execSync']) {
    wrap(childProcess, key, (original) => (...call) => {
      const [file, ...words] = key === 'execSync' ? String(call[0]).split(/\s+/) : [String(call[0]), ...(Array.isArray(call[1]) ? call[1].map(String) : [])];
      if (allowed(file, words)) {
        note({ kind: 'spawn', what: `${file} (sync)`, detail: words.join(' ').slice(0, 300) });
        return original(...call);
      }
      const err = denied(`spawnSync ${file}`, file);
      if (key === 'spawnSync') return { pid: 0, output: [null, '', ''], stdout: '', stderr: '', status: null, signal: null, error: err };
      throw err;
    });
  }
  wrap(process, 'kill', (original) => (pid, signal) => {
    // 신호 0 은 생존 확인이라 누구에게 보내도 해가 없다.
    if (signal !== 0 && !ownPids.has(Math.abs(pid))) {
      violation('kill', `pid=${pid} signal=${String(signal ?? 'SIGTERM')}`);
      throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH', errno: -3, syscall: 'kill' });
    }
    return original.call(process, pid, signal);
  });

  // ─── 바깥 네트워크 ─── 시험이 인터넷 상태에 흔들리지 않게 끊는다. 사용자 자료가 새는 길은 아니라 위반으로 세지 않는다.
  wrap(net.Socket.prototype, 'connect', (original) => function sandboxed(...args) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const target = typeof first === 'object' && first !== null ? first : { port: first, host: typeof args[1] === 'string' ? args[1] : undefined };
    if (target.path || target.host === undefined || /^(localhost|127(\.\d+){3}|::1|0\.0\.0\.0)$/i.test(target.host)) return original.apply(this, args);
    note({ kind: 'network', what: 'connect', detail: `${target.host}:${target.port}` });
    process.nextTick(() => this.destroy(Object.assign(new Error(`connect ECONNREFUSED ${target.host}`), { code: 'ECONNREFUSED', syscall: 'connect' })));
    return this;
  });

  syncBuiltinESMExports();
}

if (CONFIG) install(JSON.parse(CONFIG));
