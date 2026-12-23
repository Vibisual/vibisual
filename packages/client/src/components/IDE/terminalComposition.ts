// §4 (CMD 2차 ⑫(K)) — 터미널의 한글·일본어·중국어 조합 입력. xterm(5.5.0)은 확정된 음절을 타이머로 늦게 보내면서 자리와 표시를 하나씩만 들어,
// 화면이 바쁘면 다음 음절이 앞 음절을 덮는다. 그 셈만 여기서 대신하고 조합 글자를 그리는 일은 xterm 에 둔다.
import type { Terminal } from '@xterm/xterm';

const DEL = String.fromCharCode(127);
const IME_PROCESS_KEY = 229;
/** 글자도 명령도 아닌 키 — Shift·Ctrl·Alt, 그리고 CapsLock·한/영·한자. 조합을 끊지 않는다. */
const MODIFIER_KEYS = new Set([16, 17, 18]);
const IME_MODE_KEYS = new Set([20, 21, 25]);

/** 우리가 기대는 xterm 안쪽. 공개 API 에는 조합을 다루는 자리가 없다. */
export interface XtermCompositionHelper {
  _isComposing: boolean;
  _isSendingComposition: boolean;
  _compositionView: Pick<HTMLElement, 'classList'>;
  compositionstart(): void;
  keydown(ev: KeyboardEvent): boolean;
  _finalizeComposition(waitForPropagation: boolean): void;
  _handleAnyTextareaChanges(): void;
}

const HELPER_METHODS = ['compositionstart', 'keydown', '_finalizeComposition', '_handleAnyTextareaChanges'] as const;

function compositionHelperOf(term: Terminal): XtermCompositionHelper | null {
  const core = (term as unknown as { _core?: { _compositionHelper?: Partial<XtermCompositionHelper> } })._core;
  const helper = core?._compositionHelper;
  if (!helper?._compositionView || HELPER_METHODS.some((name) => typeof helper[name] !== 'function')) return null;
  return helper as XtermCompositionHelper;
}

const settlers = new WeakMap<object, () => void>();

/** 아직 안 보낸 조합 글을 지금 보낸다 — 줄바꿈·붙여넣기처럼 뒤따르는 것이 앞지르지 않게 그 앞에서 부른다. */
export function settleTerminalComposition(term: object): void {
  settlers.get(term)?.();
}

/** 붙이고, 걷는 함수를 돌려준다. `term.open(host)` 뒤에 부르고 `onData` 를 걷기 **전에** 걷는다(남은 글을 보내고 끝난다). */
export function attachTerminalComposition(term: Terminal, host: HTMLElement): () => void {
  const area = term.textarea;
  const helper = compositionHelperOf(term);
  if (!area || !helper) return () => {};

  const stock = {
    compositionstart: helper.compositionstart,
    keydown: helper.keydown,
    _finalizeComposition: helper._finalizeComposition,
    _handleAnyTextareaChanges: helper._handleAnyTextareaChanges,
  };

  // 안 보낸 글 = `value[from, 길이 - tail)`. 우클릭이 남긴 선택 글을 덮어쓸 수 있어 끝이 아니라 커서 자리로 잡는다.
  let from: number | null = null;
  let tail = 0;
  let before = '';
  // 입력기 키가 눌려 있는 동안의 글자는 우리가, 뗀 뒤의 글자(이모지 창 등)는 xterm 의 input 처리기가 보낸다 — 겹치면 두 번 간다.
  let imeKeyDown = false;

  const mark = (): void => {
    from = from === null ? area.selectionStart : Math.min(from, area.selectionStart);
    tail = area.value.length - area.selectionEnd;
    before = area.value;
  };

  /** 안 보낸 글을 보낸다. 더 올 수 있으면 보낸 데까지만 표시해 두어 다음에는 나머지만 간다. */
  const flush = (): boolean => {
    helper._isSendingComposition = false;
    if (from === null) return false;
    // 선택이 그대로면 입력기가 아직 아무것도 안 넣었다 — 선택된 글은 친 글이 아니다.
    const untouched = !helper._isComposing && area.selectionStart !== area.selectionEnd;
    const end = untouched ? area.selectionStart : Math.max(0, area.value.length - tail);
    const text = area.value.slice(from, end);
    from = helper._isComposing || imeKeyDown ? end : null;
    if (text) term.input(text);
    return text !== '';
  };

  const settle = (): void => {
    if (helper._isComposing) helper._finalizeComposition(false);
    else flush();
  };

  /** 남은 글을 보내고 입력기의 차례를 끝낸다. 스페이스 한 번도 229 다음에 진짜 키가 이어 온다 — 안 끝내면 그 글자가 두 번 간다. */
  const close = (): void => {
    settle();
    imeKeyDown = false;
    from = null;
  };

  helper.compositionstart = () => {
    flush();
    stock.compositionstart.call(helper);
    mark();
  };

  helper.keydown = (ev) => {
    const modeKey = IME_MODE_KEYS.has(ev.keyCode);
    if (modeKey && (helper._isComposing || helper._isSendingComposition)) return false;
    if (ev.keyCode === IME_PROCESS_KEY) imeKeyDown = true;
    else if (!modeKey && !MODIFIER_KEYS.has(ev.keyCode)) close();
    return stock.keydown.call(helper, ev);
  };

  helper._finalizeComposition = (waitForPropagation) => {
    helper._compositionView.classList.remove('active');
    if (!waitForPropagation) {
      flush();
      helper._isComposing = false;
      return;
    }
    helper._isComposing = false;
    helper._isSendingComposition = true;
    // 확정에 이어 입력기가 넣는 글자(예: `안2` 의 2)까지 함께 줍는다. 그 사이 다음 조합이 섰으면 거기서 이미 보냈다.
    setTimeout(() => { if (!helper._isComposing) flush(); }, 0);
  };

  // 조합 없이 입력기를 거친 키(숫자·문장부호·안드로이드 자판의 지우기)는 자리만 적고 `onInput` 이 보낸다 — 타이머는 글자보다 먼저 돌 수 있다.
  helper._handleAnyTextareaChanges = mark;

  const onInput = (ev: Event): void => {
    if (ev.target !== area || from === null || helper._isComposing || helper._isSendingComposition) return;
    if (!flush()) {
      if (area.value.length < before.length) term.input(DEL);
      else if (area.value.length === before.length && area.value !== before) term.input(area.value);
    }
    before = area.value;
  };
  const onKeyUp = (ev: Event): void => {
    if (ev.target !== area) return;
    imeKeyDown = false;
    if (!helper._isComposing && !helper._isSendingComposition) from = null;
  };
  const onBlur = (ev: Event): void => {
    if (ev.target === area) close();
  };
  // input 은 bubble 로 — xterm 이 스스로 보낸 것은 거기서 멈춰 여기 오지 않는다. blur 는 capture 로 — xterm 이 입력칸을 비우기 전에 돌아야 한다.
  host.addEventListener('input', onInput);
  host.addEventListener('keyup', onKeyUp, true);
  host.addEventListener('blur', onBlur, true);
  settlers.set(term, settle);

  return () => {
    close();
    settlers.delete(term);
    host.removeEventListener('input', onInput);
    host.removeEventListener('keyup', onKeyUp, true);
    host.removeEventListener('blur', onBlur, true);
    Object.assign(helper, stock);
  };
}
