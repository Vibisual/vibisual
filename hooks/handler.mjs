/**
 * Hook bridge (pure Node.js, no deps): stdin JSON → POST /api/hook-event → stdout. Stop 이면 서버 답(되돌림)을 전한 뒤 대기열 다음 명령을 claude --resume 으로 실행.
 * §5.3 #12-1 · §3.6 — PreToolUse 는 승인 게이트 헤더로 한 번 보내 판정과 추적을 같이 맡긴다(ask 면 최대 60s 홀드). 타임아웃·불통은 통과 — 관할 밖 세션을 깨지 않게.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The packaged helper may run inside Electron's Node runtime. Its resumed Claude
// or user status-line child must not inherit Electron's helper-only launch mode.
delete process.env['ELECTRON_RUN_AS_NODE'];

// §3.6 — 권한 창구 답 → 훅 출력 변환(입구와 같이 쓰는 한 곳). 못 읽으면 승인 게이트만 비켜 서고 나머지 이벤트는 그대로 돈다.
const gate = await import('./lib/hookGate.mjs').catch(() => null);

// §3.6 — the installer writes --server <url> into settings.json; fallback VIBISUAL_SERVER_URL, then http://127.0.0.1:4800.
// No git-marker discovery (dev-only) — this file stays self-contained.
function readArg(flag) {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag && i + 1 < args.length) return args[i + 1];
    if (args[i].startsWith(flag + '=')) return args[i].slice(flag.length + 1);
  }
  return null;
}

const BASE = (readArg('--server') ?? process.env['VIBISUAL_SERVER_URL'] ?? 'http://127.0.0.1:4800').replace(/\/+$/, '');
const SERVER_URL = `${BASE}/api/hook-event`;
const COMMANDS_URL = `${BASE}/api/commands`;
const PERMISSION_CHECK_URL = `${BASE}/api/permission-check`;
const ASK_USER_QUESTION_URL = `${BASE}/api/ask-user-question`;
// §4 — 플랜 한도 사용률의 유일한 공식 경로가 statusLine stdin JSON 이라 `--statusline` 이면 그 값만 푸시한다.
const RATE_LIMITS_URL = `${BASE}/api/rate-limits`;
// §4 — 서브에이전트 행 수집기의 토큰 사용량. BASE 에서 조립한다 — `SERVER_URL` 에 붙이면 `/api/hook-event/api/…` 가 돼 전부 404.
const SUBAGENT_STATUSLINE_URL = `${BASE}/api/subagent-statusline`;

// Per-launch token from the installer (--token <hex>). Missing (stale settings.json) → no header → 401 until an app restart rewrites it.
const TOKEN = readArg('--token');

/** §3.6 · §5.10 — 폐기된 기억 카드 주입 모드. 옛 설치문이 아직 부르므로 조용히 끝낸다 — 일반 처리하면 `PostToolUse` 가 두 번 추적돼 편집 이력이 두 벌 쌓인다. */
const BRAIN_NOTES_ONLY = process.argv.includes('--brain-notes-only');
function hookHeaders(extra) {
  const h = { 'Content-Type': 'application/json', ...extra };
  if (TOKEN) h['x-vibisual-hook-token'] = TOKEN;
  return h;
}

function readStdin() {
  return new Promise((resolve) => {
    const chunks = [];
    process.stdin.on('data', (chunk) => chunks.push(chunk));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    process.stdin.on('error', () => resolve(''));
  });
}

/** 대기열에서 1번 명령 꺼내기 */
async function popCommand(sessionId) {
  try {
    const res = await fetch(`${COMMANDS_URL}/${sessionId}/pop`, { method: 'POST', headers: hookHeaders({}) });
    const data = await res.json();
    return data.command ?? null;
  } catch {
    return null;
  }
}

/** claude --resume으로 명령 실행 */
function executeCommand(sessionId, text) {
  const child = spawn('claude', ['--resume', sessionId, '-p', text], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
}

/** 승인 게이트 응답 상한 — 서버의 승인 대기(60s)보다 길게 잡아 서버 쪽 안전 거부가 먼저 나게 한다. */
const GATE_TIMEOUT_MS = 65_000;
/** Stop 답 상한 — 입구가 5초에 통과로 답하므로 그보다 조금 길게. */
const STOP_REPORT_TIMEOUT_MS = 5_500;

/**
 * §3.6 「승인 게이트·프롬프트 주입도 HTTP 로」 — 판정과 추적을 한 번에 보낸다. 입구가 권한 창구를 부르고 답을 훅 출력으로 바꿔
 * 돌려준 뒤 같은 본문을 추적 이벤트로 세운다(변환은 `lib/hookGate.mjs` 한 곳). 처리 표시가 없으면 게이트를 모르는 입구라
 * 추적만 됐으므로 판정은 종전 창구에 따로 묻는다. 불통·에러 → `{continue:true}`(CLI 자체 권한 처리).
 */
async function gatePreToolUse(payload, trackingBody) {
  const parentAgentId = process.env.VIBISUAL_PARENT_AGENT_ID;
  let res;
  try {
    const controller = new AbortController();
    // 실패 경로에서도 타이머를 걷는다 — 남으면 답을 낸 뒤에도 프로세스가 65초를 더 살고, CLI 는 훅 프로세스가
    //   끝나야 넘어가므로 앱이 꺼진 동안 모든 세션의 호출이 그만큼 멈춘다(2026-10-15 실측 68.9초).
    const tid = setTimeout(() => controller.abort(), GATE_TIMEOUT_MS);
    res = await fetch(SERVER_URL, {
      method: 'POST',
      headers: hookHeaders({
        [gate.HOOK_GATE_HEADER]: gate.HOOK_GATE_PRE_TOOL_USE,
        ...(parentAgentId ? { [gate.PARENT_AGENT_ID_HEADER]: parentAgentId } : {}),
      }),
      body: trackingBody,
      signal: controller.signal,
    }).finally(() => clearTimeout(tid));
  } catch {
    return { continue: true };
  }
  if (res.headers.get(gate.HOOK_GATE_HEADER) === gate.HOOK_GATE_HANDLED) {
    if (!res.ok) return { continue: true };
    const data = await res.json().catch(() => null);
    return data && typeof data === 'object' ? data : { continue: true };
  }
  return payload.tool_name === 'AskUserQuestion' ? checkAskUserQuestion(payload) : checkPermission(payload);
}

/** 종전 창구로 묻는 판정(게이트를 모르는 입구 전용). 답 → 훅 출력은 `lib/hookGate.mjs`. */
async function askLegacyGate(url, body, mapAnswer) {
  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), GATE_TIMEOUT_MS);
    const res = await fetch(url, {
      method: 'POST',
      headers: hookHeaders({}),
      body: JSON.stringify(body),
      signal: controller.signal,
    }).finally(() => clearTimeout(tid));
    if (!res.ok) return { continue: true };
    return mapAnswer(await res.json().catch(() => null));
  } catch {
    return { continue: true };
  }
}

function legacyIds() {
  return { subAgentId: process.env.VIBISUAL_SUBAGENT_ID, parentAgentId: process.env.VIBISUAL_PARENT_AGENT_ID };
}

/** §5.3 #12-2 — AskUserQuestion 카드. */
function checkAskUserQuestion(payload) {
  return askLegacyGate(ASK_USER_QUESTION_URL, gate.buildAskUserQuestionBody(payload, legacyIds()), gate.mapAskUserQuestionAnswer);
}

/** §5.3 #12-1 — 권한 승인 창구. */
function checkPermission(payload) {
  return askLegacyGate(PERMISSION_CHECK_URL, gate.buildPermissionCheckBody(payload, legacyIds()), gate.mapPermissionAnswer);
}

/**
 * §5.11 (F) ② — `Stop` 을 먼저 신고하고 서버 답을 기다린다. 정독 게이트가 `decision: block` 을 내면 그대로 CLI 에 넘긴다
 * (종전엔 답을 보기 전에 `{continue:true}` 를 써 되돌림이 한 번도 닿지 않았다). 불통·기한 초과 → 통과.
 */
async function reportStop(trackingBody) {
  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), STOP_REPORT_TIMEOUT_MS);
    const res = await fetch(SERVER_URL, {
      method: 'POST',
      headers: hookHeaders({}),
      body: trackingBody,
      signal: controller.signal,
    }).catch(() => null).finally(() => clearTimeout(tid));
    const data = res && res.ok ? await res.json().catch(() => null) : null;
    if (data && data.decision === 'block' && typeof data.reason === 'string' && data.reason) {
      return { decision: 'block', reason: data.reason };
    }
  } catch {
    // 서버 불통 — 종전과 같이 통과.
  }
  return { continue: true };
}

/**
 * §4 — statusLine 모드: CLI 가 렌더마다(최대 300ms) 세션 JSON 을 주고 그 `rate_limits` 가 한도 사용률의 유일한 공식 경로다.
 * 값이 바뀌었거나 최소 간격이 지났을 때만 푸시한다. 상태줄은 보관된 사용자 원래 명령이 있으면 같은 stdin 으로 passthrough.
 * 어떤 실패도 CLI 를 막지 않는다 — 늘 한 줄 내고 끝낸다.
 */
const STATUSLINE_STATE_FILE = path.join(os.homedir(), '.vibisual', 'statusline-state.json');
const STATUSLINE_MIN_POST_INTERVAL_MS = 20_000;

/**
 * 마지막 전송 값·시각. 초당 3회 POST → 전체 스냅샷 브로드캐스트 폭주를 막는 스로틀.
 * 설정 홈(= 계정, SCENARIO §4 Claude 계정 여러 개 (M))별로 따로 둔다 — 한 벌이면 두 계정의 세션이 서로를 값이 바뀐 것으로 읽어 렌더마다 보낸다.
 */
function readStatusLineStates() {
  try {
    const all = JSON.parse(fs.readFileSync(STATUSLINE_STATE_FILE, 'utf-8'));
    return all && typeof all.byDir === 'object' && all.byDir ? all.byDir : {};
  } catch {
    return {};
  }
}

function writeStatusLineState(dirKey, state) {
  try {
    const byDir = { ...readStatusLineStates(), [dirKey]: state };
    // 지운 슬롯의 칸이 쌓이지 않게 하루 넘은 것은 걷는다.
    for (const key of Object.keys(byDir)) {
      if (Date.now() - (byDir[key]?.at ?? 0) > 86_400_000) delete byDir[key];
    }
    fs.mkdirSync(path.dirname(STATUSLINE_STATE_FILE), { recursive: true });
    fs.writeFileSync(STATUSLINE_STATE_FILE, JSON.stringify({ byDir }), 'utf-8');
  } catch {
    // 상태 파일은 최적화용 — 못 써도 동작엔 지장 없다(매번 전송될 뿐).
  }
}

/**
 * 보관된 "사용자 원본"이 실은 우리 명령인가 — CLI 가 settings.json 을 다시 쓰면 `_vibisualManaged` 가 사라져 우리 명령이 원본으로 보관될 수 있고,
 * 그러면 자기 자신을 passthrough 하는 무한 사슬(상태줄 멈춤·프로세스 누적)이 된다.
 */
function isOwnStatusLineCommand(command) {
  if (typeof command !== 'string') return false;
  if (!command.includes('handler.mjs')) return false;
  // 인스톨러가 조립하는 모양이 `node "…handler.mjs" --statusline …` 이라 앞 공백까지 함께 본다.
  return command.includes(' --statusline') || command.includes(' --subagent-statusline');
}

/** `~/.claude/settings.json` 에 보관된 사용자 원래 statusLine 명령 (설치 시 인스톨러가 저장). */
function readPassthroughCommand() {
  try {
    const p = path.join(os.homedir(), '.claude', 'settings.json');
    const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
    const prev = parsed?.statusLine?._vibisualPrevStatusLine;
    if (typeof prev?.command !== 'string' || !prev.command) return null;
    if (isOwnStatusLineCommand(prev.command)) return null; // 자기 자신 재귀 차단
    return prev.command;
  } catch {
    return null;
  }
}

/** 보관된 사용자 명령을 같은 stdin 으로 실행하고 stdout 을 그대로 돌려준다. */
function runPassthrough(command, input) {
  return new Promise((resolve) => {
    try {
      const child = spawn(command, { shell: true, stdio: ['pipe', 'pipe', 'ignore'] });
      let out = '';
      const done = (v) => resolve(v);
      const timer = setTimeout(() => { try { child.kill(); } catch { /* already gone */ } done(null); }, 2000);
      child.stdout.on('data', (c) => { out += c.toString('utf-8'); });
      child.on('error', () => { clearTimeout(timer); done(null); });
      child.on('close', () => { clearTimeout(timer); done(out.replace(/\n+$/, '')); });
      child.stdin.on('error', () => { /* 자식이 stdin 을 안 읽고 끝낼 수 있다 */ });
      child.stdin.end(input);
    } catch {
      resolve(null);
    }
  });
}

/** passthrough 가 없을 때 쓰는 기본 상태줄. 이모지 ❌ — 터미널 폭·폰트 흔들림 방지. */
function buildDefaultStatusLine(payload, five, seven) {
  const parts = [];
  const model = payload?.model?.display_name;
  if (typeof model === 'string' && model) parts.push(model);
  const dir = payload?.workspace?.current_dir;
  if (typeof dir === 'string' && dir) parts.push(path.basename(dir));
  const ctx = payload?.context_window?.used_percentage;
  if (typeof ctx === 'number') parts.push(`ctx ${Math.round(ctx)}%`);
  if (typeof five === 'number') parts.push(`5h ${Math.round(five)}%`);
  if (typeof seven === 'number') parts.push(`7d ${Math.round(seven)}%`);
  return parts.join('  ·  ');
}

async function runStatusLine(input) {
  let payload = null;
  try {
    payload = JSON.parse(input);
  } catch {
    payload = null;
  }

  const rl = payload?.rate_limits ?? null;
  const five = typeof rl?.five_hour?.used_percentage === 'number' ? rl.five_hour.used_percentage : undefined;
  const seven = typeof rl?.seven_day?.used_percentage === 'number' ? rl.seven_day.used_percentage : undefined;
  // resets_at 은 epoch **초** — Vibisual 의 RateLimitInfo.resetAt* 는 epoch ms 라 여기서 환산.
  const fiveReset = typeof rl?.five_hour?.resets_at === 'number' ? rl.five_hour.resets_at * 1000 : undefined;
  const sevenReset = typeof rl?.seven_day?.resets_at === 'number' ? rl.seven_day.resets_at * 1000 : undefined;

  // 먼저 화면부터 채운다 — 서버가 죽어 있어도 상태줄은 정상 동작해야 한다.
  const passthrough = readPassthroughCommand();
  const line = passthrough
    ? (await runPassthrough(passthrough, input)) ?? buildDefaultStatusLine(payload, five, seven)
    : buildDefaultStatusLine(payload, five, seven);
  process.stdout.write(line + '\n');

  if (five === undefined && seven === undefined) return; // Pro/Max 구독이 아니거나 첫 응답 전

  // 이 세션이 띄워진 설정 홈 — 서버가 고른 계정의 보고만 받는다(없으면 기본 계정).
  const configDir = typeof process.env.CLAUDE_CONFIG_DIR === 'string' ? process.env.CLAUDE_CONFIG_DIR.trim() : '';
  const prev = readStatusLineStates()[configDir] ?? null;
  const changed = !prev || prev.five !== five || prev.seven !== seven;
  const stale = !prev || Date.now() - (prev.at ?? 0) >= STATUSLINE_MIN_POST_INTERVAL_MS;
  if (!changed && !stale) return;

  const body = {};
  if (five !== undefined) body.used5h = five;
  if (seven !== undefined) body.used7d = seven;
  if (fiveReset !== undefined) body.resetAt5h = fiveReset;
  if (sevenReset !== undefined) body.resetAt7d = sevenReset;
  if (configDir) body.configDir = configDir;

  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 500);
    const res = await fetch(RATE_LIMITS_URL, {
      method: 'POST',
      headers: hookHeaders({}),
      body: JSON.stringify(body),
      signal: controller.signal,
    }).catch(() => null).finally(() => clearTimeout(tid));
    // 실제로 도달했을 때만 스로틀 상태를 기록한다. 앱이 꺼져 있던 동안의 실패를
    // "보냈다" 로 남기면 앱을 켠 뒤 최대 20초간 값이 비어 보인다.
    if (res && res.ok) writeStatusLineState(configDir, { five, seven, at: Date.now() });
  } catch {
    // 앱이 꺼져 있으면 조용히 통과 — 다음 렌더에서 다시 시도한다.
  }
}

/**
 * §4 — `subagentStatusLine`: 틱마다 서브에이전트 행(`tasks[]`)을 서버로 넘긴다(실시간 토큰 사용량의 유일한 경로).
 * stdout 에 쓰지 않는다 — 쓰면 그 행의 렌더를 우리가 가져간다.
 */
async function runSubagentStatusLine(input) {
  if (!input) return;
  let payload;
  try {
    payload = JSON.parse(input);
  } catch {
    return;
  }
  const tasks = Array.isArray(payload?.tasks) ? payload.tasks : null;
  if (!tasks || tasks.length === 0) return;

  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 2000);
    await fetch(SUBAGENT_STATUSLINE_URL, {
      method: 'POST',
      headers: hookHeaders({}),
      body: JSON.stringify({ sessionId: payload.session_id, cwd: payload.cwd, tasks }),
      signal: controller.signal,
    }).catch(() => null).finally(() => clearTimeout(tid));
  } catch {
    // 앱이 꺼져 있으면 조용히 통과 — 다음 틱에서 다시 시도한다.
  }
}

async function main() {
  // §4 — 사용량 probe(`claude -p "/usage"`)가 띄운 세션의 훅은 **즉시 빠져나간다.**
  // 그 실행은 사용량을 재려고 서버가 5분마다 도는 계측이라, 캔버스에 버블·활동으로 남으면
  // 사용자가 자기 화면에서 유령 세션을 보게 된다. 서버가 그 세션에만 이 표시를 실어 보낸다.
  if (process.env['VIBISUAL_USAGE_PROBE'] === '1') return;

  const input = await readStdin();

  // §4 — statusLine 모드는 훅 이벤트가 아니라 세션 JSON 을 받는다(별도 경로).
  if (process.argv.includes('--statusline')) {
    await runStatusLine(input);
    return;
  }

  // §4 — 서브에이전트 행 수집기. 별도 경로, stdout 을 쓰지 않는다.
  if (process.argv.includes('--subagent-statusline')) {
    await runSubagentStatusLine(input);
    return;
  }

  // stdin 비면 기본 continue
  if (input.length === 0) {
    process.stdout.write('{"continue":true}\n');
    return;
  }

  let payload;
  try {
    payload = JSON.parse(input);
  } catch {
    process.stdout.write('{"continue":true}\n');
    return;
  }

  const isPreToolUse = payload.hook_event_name === 'PreToolUse';
  const isStop = payload.hook_event_name === 'Stop';
  // §5.11 — 켠 플러그인의 집행을 이 세션에 싣는 유일한 통로(`/api/hook-event` 응답의 additionalContext).
  const isUserPromptSubmit = payload.hook_event_name === 'UserPromptSubmit';

  // §4 — 우리 CMD 의 claude 는 VIBISUAL_OWNER_AGENT_ID 를 물려받아 `_vibisualOwnerAgentId` 로 그 CMD 버블에 귀속된다(별개 Hook 버블 ❌).
  // 시각 귀속 전용 — 권한 검사는 건드리지 않는다(인터랙티브 권한은 CLI 기본 정책).
  const ownerAgentId = process.env.VIBISUAL_OWNER_AGENT_ID;
  // §4 — termId 도 싣는다 — 서버가 termId 별 sessionId 를 기록해 재시작 뒤 `claude --resume` 으로 잇는다.
  const ownerTermId = process.env.VIBISUAL_OWNER_TERM_ID;
  // §5.1 #1-1 (D) — 이 이벤트를 낸 우리 sub. 서버가 소유자 태그로 세션 키를 주인 버블 것으로 바꿔 쓴 뒤에도 앱 작업
  //   귀속이 그 sub 를 잃지 않게 명시로 싣는다(HTTP 훅은 같은 값을 `x-vibisual-subagent-id` 헤더로 보낸다).
  const subAgentId = process.env.VIBISUAL_SUBAGENT_ID;
  const trackingBody = (ownerAgentId || ownerTermId || subAgentId)
    ? JSON.stringify({
        ...payload,
        ...(ownerAgentId ? { _vibisualOwnerAgentId: ownerAgentId } : {}),
        ...(ownerTermId ? { _vibisualOwnerTermId: ownerTermId } : {}),
        ...(subAgentId ? { _vibisualSubAgentId: subAgentId } : {}),
      })
    : input;

  // §5.10 — 옛 `--brain-notes-only` 엔트리는 **한 건도 내보내지 않는다.** 같은 이벤트에
  //   붙은 HTTP 엔트리가 추적을 이미 맡고 있어, 여기서 또 보내면 편집 이력이 두 벌로 쌓인다.
  if (BRAIN_NOTES_ONLY) {
    process.stdout.write('{"continue":true}\n');
    return;
  }

  if (isPreToolUse) {
    // 동기 홀드 — 서버가 Vibisual 관할 + ask 모드면 사용자 승인까지 대기. 추적은 입구가 같은 요청으로 세운다.
    const response = gate ? await gatePreToolUse(payload, trackingBody) : { continue: true };
    process.stdout.write(JSON.stringify(response) + '\n');
    if (!gate) await postTracking(trackingBody);
    return;
  }

  if (isUserPromptSubmit) {
    /*
     * §5.11 — 프롬프트 전에 서버에 물어 켜 둔 플러그인 집행을 그 턴에 얹는다(직접 띄운 세션에도).
     * 이 이벤트만 stdout 을 응답 뒤에 쓰므로 1초로 끊고 어떤 실패도 통과시킨다 — 서버가 꺼져도 프롬프트는 나가야 한다.
     */
    let response = { continue: true };
    try {
      const controller = new AbortController();
      const tid = setTimeout(() => controller.abort(), 1000);
      const res = await fetch(SERVER_URL, {
        method: 'POST',
        headers: hookHeaders({}),
        body: trackingBody,
        signal: controller.signal,
      }).catch(() => null).finally(() => clearTimeout(tid));
      const data = res && res.ok ? await res.json().catch(() => null) : null;
      const extra = data && data.hookSpecificOutput && data.hookSpecificOutput.additionalContext;
      if (typeof extra === 'string' && extra.trim() !== '') {
        response = {
          continue: true,
          hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: extra },
        };
      }
    } catch {
      // 서버 불통 — 종전과 똑같이 통과.
    }
    process.stdout.write(JSON.stringify(response) + '\n');
    return; // 트래킹 전송을 이미 마쳤다(위 fetch 가 그 역할을 겸한다).
  }

  if (isStop) {
    // 추적을 먼저 — 그 답이 되돌림인지 알아야 하고, 대기열 명령의 새 턴이 이 Stop 보다 먼저 서버에 닿지 않는다.
    const response = await reportStop(trackingBody);
    process.stdout.write(JSON.stringify(response) + '\n');
    // 되돌린 턴은 계속 돈다 — 대기열 명령은 그 턴이 진짜 끝나는 다음 Stop 에서 꺼낸다.
    if (response.decision === 'block') return;
    if (payload.session_id) {
      const cmd = await popCommand(payload.session_id);
      if (cmd) {
        executeCommand(payload.session_id, cmd.text);
      }
    }
    return;
  }

  // 그 밖의 이벤트 — 즉시 continue 를 쓰고 짧게만 기다려 추적을 보낸다(훅마다 3s 를 더하지 않게).
  process.stdout.write('{"continue":true}\n');
  await postTracking(trackingBody);
}

/** 추적 신고 — 500ms 안에 못 닿으면 건너뛴다(불통이면 그 이벤트만 빠진다). */
async function postTracking(trackingBody) {
  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 500);
    await fetch(SERVER_URL, {
      method: 'POST',
      headers: hookHeaders({}),
      body: trackingBody,
      signal: controller.signal,
    }).catch(() => {}).finally(() => clearTimeout(tid));
  } catch {
    // ignore
  }
}

main().catch(() => {});

