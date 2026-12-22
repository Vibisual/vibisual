import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportAreaFailure } from '../Layout/areaFailure.js';
import { StreamItemFailure } from './StreamItemFailure.js';

/** 거듭 실패할 때 다시 그려 보는 간격(ms) — 두 배씩 늘리고 상한에서 멈춘다. */
export const STREAM_ITEM_RETRY_MIN_MS = 1_000;
export const STREAM_ITEM_RETRY_MAX_MS = 15_000;

interface StreamItemBoundaryProps {
  readonly itemId: string;
  /** 이 항목의 데이터. 참조가 바뀌면 다시 그려 본다. [원문 보기]도 여기서 꺼낸다. */
  readonly data: unknown;
  readonly children: ReactNode;
}

interface StreamItemBoundaryState {
  readonly failed: boolean;
}

/**
 * §9 (F) — 대화 항목 하나의 오류를 그 줄에 가둔다. 항목 래퍼(`data-stream-item-id`) **안쪽**에 서서 가상 리스트의
 * 키·높이 측정·이동 앵커를 건드리지 않는다.
 */
export class StreamItemBoundary extends Component<StreamItemBoundaryProps, StreamItemBoundaryState> {
  state: StreamItemBoundaryState = { failed: false };

  private failures = 0;
  private failedAt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  static getDerivedStateFromError(): StreamItemBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    this.failures += 1;
    this.failedAt = Date.now();
    reportAreaFailure(`stream-item:${this.props.itemId}`, error, info.componentStack);
  }

  componentDidUpdate(prev: StreamItemBoundaryProps, prevState: StreamItemBoundaryState): void {
    if (prevState.failed && !this.state.failed) {
      this.failures = 0;
      return;
    }
    if (prevState.failed && this.state.failed && prev.data !== this.props.data) this.scheduleRetry();
  }

  componentWillUnmount(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
  }

  /** 스트리밍 중에는 데이터가 초당 수십 번 바뀐다 — 그때마다 던지지 않게 간격을 두되, 마지막 데이터는 반드시 그려 본다. */
  private scheduleRetry(): void {
    if (this.retryTimer !== null) return;
    const gap = Math.min(STREAM_ITEM_RETRY_MIN_MS * 2 ** (this.failures - 1), STREAM_ITEM_RETRY_MAX_MS);
    const wait = Math.max(0, this.failedAt + gap - Date.now());
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.setState({ failed: false });
    }, wait);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return <StreamItemFailure itemId={this.props.itemId} data={this.props.data} />;
  }
}
