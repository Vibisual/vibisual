/** 디스크에서 읽은 버블·기록을 그래프에 올리기 전에 다듬는 순수 함수들(실행 중이던 표시는 내리고, 사용자가 정한 값은 살린다). */
import type { BubbleData, PlayBubble, SpecDoc, ReviewRequest, ReviewRequestStatus, LabRun, ShelfBubble, ShelfItem, ShelfItemKind, LabVariant, LabVariantConfig } from '@vibisual/shared';
import { LAB_RULES_APPEND_MAX, SHELF_MAX_ITEMS, normalizeShelfIcon, normalizeShelfColor } from '@vibisual/shared';

/**
 * §5.4 #36 (G) — PATCH 로 온 앱 노드 한 변의 길이. 유한한 양수만 받아 `max` 로 자르고, 못 받으면 `null`(칸을 안 건드린다).
 * 하한은 형태마다 달라 그리는 쪽이 자른다.
 */
export function appBubbleDimension(value: unknown, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return Math.min(max, value);
}

export function sanitizePlayBubbleOnLoad(bubble: PlayBubble): PlayBubble {
  const { url: _url, port: _port, attached: _attached, error: _error, ...rest } = bubble;
  return { ...rest, status: 'idle', previewOpen: false };
}

/** §5.15 — 디스크의 스펙 정규화. 구버전·손상 체크포인트에서 빠졌을 필드만 채운다(`items` → 빈 배열, `bodyRevision` → 0). 사람이 쓴 문장은 자르지 않는다. */
export function sanitizeSpecDocOnLoad(doc: SpecDoc): SpecDoc {
  return {
    ...doc,
    title: typeof doc.title === 'string' ? doc.title : '',
    body: typeof doc.body === 'string' ? doc.body : '',
    items: Array.isArray(doc.items) ? doc.items.filter((it) => it && typeof it.id === 'string') : [],
    bodyRevision: typeof doc.bodyRevision === 'number' ? doc.bodyRevision : 0,
  };
}

/** §5.16 — 디스크의 리뷰 정규화. 빠졌을 필드만 채우고 사람이 쓴 반려 사유는 자르지 않는다(판단 근거가 조용히 사라진다). */
export function sanitizeReviewRequestOnLoad(req: ReviewRequest): ReviewRequest {
  const status: ReviewRequestStatus =
    req.status === 'approved' || req.status === 'rejected' || req.status === 'held' ? req.status : 'pending';
  return {
    ...req,
    files: Array.isArray(req.files) ? req.files.filter((f) => f && typeof f.path === 'string') : [],
    diff: typeof req.diff === 'string' ? req.diff : '',
    status,
    decisions: Array.isArray(req.decisions) ? req.decisions.filter((d) => d && typeof d.id === 'string') : [],
  };
}

/** §5.18 — 변형이 흔드는 설정 축만 남긴다(없는 키는 기준 에이전트 설정에서). 빈 문자열은 필드째 뺀다 — 빈 값으로 덮으면 기준 설정의 모델이 사라진다. */
export function sanitizeLabVariantConfig(cfg: LabVariantConfig | undefined): LabVariantConfig {
  const out: LabVariantConfig = {};
  if (!cfg) return out;
  if (typeof cfg.model === 'string' && cfg.model.trim() !== '') out.model = cfg.model.trim();
  if (typeof cfg.effort === 'string' && cfg.effort.trim() !== '') out.effort = cfg.effort.trim();
  if (typeof cfg.permissionMode === 'string' && cfg.permissionMode.trim() !== '') {
    out.permissionMode = cfg.permissionMode.trim();
  }
  if (typeof cfg.maxTurns === 'number' && Number.isFinite(cfg.maxTurns) && cfg.maxTurns > 0) {
    out.maxTurns = Math.floor(cfg.maxTurns);
  }
  if (typeof cfg.rulesAppend === 'string' && cfg.rulesAppend.trim() !== '') {
    out.rulesAppend = cfg.rulesAppend.slice(0, LAB_RULES_APPEND_MAX);
  }
  return out;
}

/** §5.18 — 디스크의 랩 정규화. `running` 잔상을 내린다(플레이 버블과 같은 규율). 사람이 쓴 과제·측정 결과는 손대지 않는다. */
export function sanitizeLabRunOnLoad(run: LabRun): LabRun {
  const variants: LabVariant[] = Array.isArray(run.variants)
    ? run.variants
      .filter((v) => v && typeof v.id === 'string')
      .map((v) => {
        const result = v.result;
        if (!result) return { ...v, config: sanitizeLabVariantConfig(v.config) };
        // 재시작 직후에 도는 변형은 없다 — 끊긴 것으로 표시해 표가 거짓말하지 않게 한다.
        const status = result.status === 'running' || result.status === 'pending' ? 'stopped' : result.status;
        return { ...v, config: sanitizeLabVariantConfig(v.config), result: { ...result, status } };
      })
    : [];
  const hasResult = variants.some((v) => v.result !== undefined);
  return {
    ...run,
    title: typeof run.title === 'string' ? run.title : '',
    task: typeof run.task === 'string' ? run.task : '',
    variants,
    status: hasResult ? 'done' : 'draft',
  };
}

/** §5.20 — 디스크의 선반 정규화. `running` 잔상을 내리고, 아이콘·색은 고정 목록 안으로 되돌린다(옛 값·손으로 고친 체크포인트가 아무 글리프나 그리지 못하게). */
export function sanitizeShelfBubbleOnLoad(bubble: ShelfBubble): ShelfBubble {
  const items: ShelfItem[] = Array.isArray(bubble.items)
    ? bubble.items
      .filter((i) => i && typeof i.id === 'string')
      .slice(0, SHELF_MAX_ITEMS)
      .map((i) => {
        const kind: ShelfItemKind = i.kind === 'prompt' ? 'prompt' : 'command';
        const run = i.lastRun;
        const next: ShelfItem = {
          ...i,
          kind,
          icon: normalizeShelfIcon(i.icon, kind),
          color: normalizeShelfColor(i.color),
        };
        // 재시작 직후에 도는 항목은 없다 — 끊긴 것으로 표시한다.
        if (run && run.status === 'running') {
          next.lastRun = { ...run, status: 'failed', error: run.error ?? 'interrupted by restart' };
        }
        return next;
      })
    : [];
  return {
    ...bubble,
    title: typeof bubble.title === 'string' ? bubble.title : '',
    items,
  };
}
/**
 * §2.4 — 디스크에서 올라온 `active`/`completed` 잔상을 내린다(앱과 함께 죽은 세션의 것). 파일·폴더도 빼지 마라 —
 * `isAlive` 5분 TTL 도 통과해(active 는 늘 alive) 펄스 링을 단 채 영영 남는다. 레거시 `awaiting_input` 도 여기서(유니온에서 빠져 raw 비교).
 */
export function demoteStaleActivityOnLoad(bubble: BubbleData): void {
  if (
    bubble.status === 'active'
    || bubble.status === 'completed'
    || (bubble.status as string) === 'awaiting_input'
  ) {
    bubble.status = 'idle';
    bubble.fadeStartedAt = undefined;
  }
}
