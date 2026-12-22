import { Component, type ErrorInfo, type ReactNode } from 'react';
import { sendMainWindowReady } from '../../utils/mainWindowReadyNotify.js';
import { AreaFailurePanel } from './AreaFailurePanel.js';
import { markAreaFailure, reportAreaFailure } from './areaFailure.js';

/** 복구 화면이 받는 것. */
export interface AreaFailure {
  /** 10초 안에 또 죽었다 — [닫기]를 앞세운다. */
  readonly repeated: boolean;
  readonly retry: () => void;
  /** 닫을 수 없는 구역이면 없다. */
  readonly close?: (() => void) | undefined;
}

interface AreaErrorBoundaryProps {
  /** 진단에 남는 구역 이름. 여럿 서는 창은 `ide-pane:<슬롯>` 처럼 하나하나 가른다(되풀이 판정의 열쇠이기도 하다). */
  readonly area: string;
  /** 그 구역을 띄운 상태를 **실제로 지우는** 함수 — 가리기만 하면 다음 렌더에 다시 떠서 또 죽는다. */
  readonly onClose?: (() => void) | undefined;
  /** 보는 대상(탭·선택·에이전트). 바뀌면 스스로 다시 그려 본다. */
  readonly resetKeys?: readonly unknown[] | undefined;
  /** 기본은 그 자리를 채우는 화면. null 을 돌려주면 아무것도 세우지 않는다(보이지 않는 창). */
  readonly fallback?: ((failure: AreaFailure) => ReactNode) | undefined;
  readonly children: ReactNode;
}

interface AreaErrorBoundaryState {
  readonly failed: boolean;
  readonly repeated: boolean;
}

const HEALTHY: AreaErrorBoundaryState = { failed: false, repeated: false };

function sameKeys(a: readonly unknown[] = [], b: readonly unknown[] = []): boolean {
  return a.length === b.length && a.every((key, i) => Object.is(key, b[i]));
}

/** §9 — 구역 하나의 화면 오류를 그 구역 안에 가둔다. 창 전체 경계(`AppErrorBoundary`)는 이것이 못 막은 것을 받는다. */
export class AreaErrorBoundary extends Component<AreaErrorBoundaryProps, AreaErrorBoundaryState> {
  state: AreaErrorBoundaryState = HEALTHY;

  /** 한 번 죽을 때 오류가 여럿 올라와도(효과 둘이 함께 던짐) 한 번으로 센다. */
  private counted = false;

  static getDerivedStateFromError(): Partial<AreaErrorBoundaryState> {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    reportAreaFailure(this.props.area, error, info.componentStack);
    // §3.7 — 켜는 도중 캔버스가 죽으면 첫 화면 신호가 오지 않는다. 복구 화면이 스플래시 뒤에 숨지 않게 알린다.
    sendMainWindowReady();
    if (this.counted) return;
    this.counted = true;
    if (markAreaFailure(this.props.area)) this.setState({ repeated: true });
  }

  // ⚠ getDerivedStateFromProps 로 옮기지 마라 — 열쇠가 바뀐 그 렌더에서 자식이 던지면 실패 표시가 도로 지워지고,
  //   React 는 같은 경계를 두 번 쓰지 않아 오류가 창 전체로 올라간다.
  componentDidUpdate(prev: AreaErrorBoundaryProps, prevState: AreaErrorBoundaryState): void {
    if (prevState.failed && this.state.failed && !sameKeys(prev.resetKeys, this.props.resetKeys)) this.retry();
  }

  private readonly retry = (): void => {
    this.counted = false;
    this.setState(HEALTHY);
  };

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const { fallback, onClose } = this.props;
    const failure: AreaFailure = { repeated: this.state.repeated, retry: this.retry, close: onClose };
    return fallback ? fallback(failure) : <AreaFailurePanel failure={failure} />;
  }
}
