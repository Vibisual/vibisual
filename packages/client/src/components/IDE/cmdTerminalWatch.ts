import { CMD_IDLE_MS, CMD_STATE_TICK_MS, type CmdTerminalSignal } from '@vibisual/shared';
import type { PackagedTerminalApi } from '../../transport/install-packaged-transport.js';
import { OscScanner } from './terminalOscScanner.js';
import type { BackgroundScreen } from './terminalScreen.js';
import { TerminalStateTracker } from './terminalStateSniffer.js';

// §4 (CMD 2차 ⑪(C)) — **화면에 없는** CMD 터미널의 감지를 잇는다. 터미널 뷰는 활성 탭 하나만 서므로, 탭을 옮기거나 IDE 를 닫으면 그 터미널의
// 턴 끝·막힘을 들을 곳이 사라진다. PTY 바이트는 그때도 같은 transport 로 계속 온다 — 새 스트림·새 프로세스 없이 그것을 읽는다.

/** 재부착 재생 조각 — 지난 출력이라 새 소식으로 읽지 않는다(`terminalManager` 가 화면 지우기로 시작한다). */
const REPLAY_RESET = ['2J', '3J', 'H'].map((s) => `${String.fromCharCode(27)}[${s}`).join('');
const CMD_TERM_PREFIX = 'term:';

type WatchTransport = Pick<PackagedTerminalApi, 'write' | 'onData' | 'onExit'>;
type CarriedScreen = Pick<BackgroundScreen, 'write' | 'lines' | 'dispose'>;
interface Background { tracker: TerminalStateTracker; scanner: OscScanner; lastDataAt: number; screen?: CarriedScreen }

export function postCmdTerminalSignal(signal: CmdTerminalSignal): void {
  void Promise.resolve(fetch('/api/cmd-terminal-state', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(signal),
  })).catch(() => { /* 표시 전용 — 실패해도 터미널 동작엔 영향 없음 */ });
}

export class CmdTerminalWatch {
  /** 뷰가 붙어 있는 터미널 — 그쪽 감지기가 주인이라 여기서는 듣지 않는다(두 벌이 같은 신호를 올리지 않게). */
  private claimed = new Map<string, TerminalStateTracker>();
  private background = new Map<string, Background>();
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly transport: WatchTransport,
    private readonly post: (signal: CmdTerminalSignal) => void = postCmdTerminalSignal,
  ) {
    transport.onData(({ termId, data }) => this.feed(termId, data));
    transport.onExit(({ termId }) => this.exit(termId));
  }

  /**
   * 뷰가 붙었다. 돌려준 함수를 뗄 때 부르면 그 감지기를 **이어받는다** — 돌던 턴의 끝을 놓치지 않게.
   * `carry` 는 떠나는 화면의 사본을 뜬다 — 바뀐 칸만 오는 출력은 앞 화면 없이는 글이 되지 않는다.
   */
  claim(termId: string, tracker: TerminalStateTracker, carry?: () => CarriedScreen): () => void {
    this.claimed.set(termId, tracker);
    this.drop(termId);
    return () => {
      // 같은 자리에 새 뷰가 먼저 붙었으면 그쪽이 주인이다.
      if (this.claimed.get(termId) !== tracker) return;
      this.claimed.delete(termId);
      const screen = carry?.();
      tracker.readScreen = screen ? () => screen.lines() : null;
      this.background.set(termId, { tracker, scanner: new OscScanner(), lastDataAt: Date.now(), ...(screen ? { screen } : {}) });
      this.startTimer();
    };
  }

  /** 사용자가 끈 터미널 — 끄기는 끝 신호를 내지 않으므로 끈 쪽이 부른다. 뷰가 아직 붙어 있어도 놓는다(떼면서 되살리지 않게). */
  forget(termId: string): void {
    this.claimed.delete(termId);
    this.drop(termId);
  }

  /** 화면을 거치지 않고 우리가 써 넣은 글(경로·스킬 이름) — 뒤따르는 에코를 프로그램의 일로 세지 않게 알린다. */
  noteWrite(termId: string, data: string): void {
    (this.claimed.get(termId) ?? this.background.get(termId)?.tracker)?.noteInput(data);
  }

  private drop(termId: string): void {
    this.background.get(termId)?.screen?.dispose();
    this.background.delete(termId);
  }

  feed(termId: string, data: string, now: number = Date.now()): void {
    if (!termId.startsWith(CMD_TERM_PREFIX) || this.claimed.has(termId) || data.includes(REPLAY_RESET)) return;
    let entry = this.background.get(termId);
    if (!entry) {
      entry = { tracker: new TerminalStateTracker(now), scanner: new OscScanner(), lastDataAt: now };
      this.background.set(termId, entry);
    }
    entry.lastDataAt = now;
    const { engine } = entry.tracker;
    for (const event of entry.scanner.push(data)) {
      if (event.type === 'bell') engine.handleBell(now);
      else if (event.ident === 0 || event.ident === 2) engine.handleWindowTitle(event.data);
      else {
        const answer = engine.handleOsc(event.ident, event.data);
        if (answer) void this.transport.write(termId, answer);
      }
    }
    entry.screen?.write(data);
    entry.tracker.feed(data, now);
    this.startTimer();
  }

  exit(termId: string): void {
    if (!termId.startsWith(CMD_TERM_PREFIX)) return;
    this.claimed.get(termId)?.clear();
    this.drop(termId);
    this.post({ termId, state: 'idle', exited: true });
  }

  /** 한 주기 — 바뀐 것만 올린다. 조용해진 지 오래면 다음 출력까지 시계를 세운다(닫힌 탭이 매초 정규식을 돌리지 않게). */
  tick(now: number = Date.now()): void {
    let live = 0;
    for (const [termId, entry] of this.background) {
      const next = entry.tracker.poll(now);
      if (next) this.post({ termId, ...next });
      if (now - entry.lastDataAt <= CMD_IDLE_MS + CMD_STATE_TICK_MS) live += 1;
    }
    if (live === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  private startTimer(): void {
    this.timer ??= setInterval(() => this.tick(), CMD_STATE_TICK_MS);
  }
}

let shared: CmdTerminalWatch | null = null;

/**
 * 이 창의 감시자 하나. 첫 터미널 뷰가 붙을 때 선다 — 뷰가 한 번도 안 선 창에는 PTY 도 없다.
 * 창 하나의 transport 는 종류가 바뀌지 않는다. 객체로 비교하지 마라 — 모바일 브리지는 부를 때마다 새 객체를 줘서 듣는 귀가 쌓인다.
 */
export function getCmdTerminalWatch(transport: WatchTransport): CmdTerminalWatch {
  shared ??= new CmdTerminalWatch(transport);
  return shared;
}

/** 감시자가 서 있으면 알린다(`noteWrite`) — 알리려고 새로 세우지는 않는다. */
export function noteCmdTerminalWrite(termId: string, data: string): void {
  shared?.noteWrite(termId, data);
}

/** 감시자가 서 있으면 놓게 한다(`forget`). */
export function forgetCmdTerminal(termId: string): void {
  shared?.forget(termId);
}
