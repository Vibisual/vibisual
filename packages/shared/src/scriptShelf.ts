/** 스크립트 선반의 상한과 정화(§5.20). */
import type { ShelfIconName, ShelfItemKind } from './types.js';

// ─── §5.20 — 스크립트 선반 (Shelf) ───

/** 선반 버블 기본 크기 — 항목 4~5줄이 보이는 크기. */
export const SHELF_BUBBLE_DEFAULT_WIDTH = 260;
export const SHELF_BUBBLE_DEFAULT_HEIGHT = 220;

/**
 * 선반 한 장이 가질 수 있는 항목 개수 상한 — **키 개수에 두는 캡**(§9).
 * 값 길이만 자르고 개수를 안 막으면 체크포인트가 조용히 부푼다.
 */
export const SHELF_MAX_ITEMS = 40;

/** 프로젝트당 보관할 선반 개수 상한. 넘으면 오래된 것부터 버린다. */
export const SHELF_BUBBLES_MAX_PER_PROJECT = 20;

/** 선반 이름·항목 이름의 글자 상한. */
export const SHELF_TITLE_MAX = 60;
export const SHELF_LABEL_MAX = 48;

/** 명령·프롬프트 본문 길이 상한. */
export const SHELF_COMMAND_MAX = 2_000;
export const SHELF_PROMPT_MAX = 8_000;

/** 셸 항목 한 번의 실행에 주는 시간. 넘으면 프로세스 트리를 정리하고 `failed` 로 적는다. */
export const SHELF_RUN_TIMEOUT_MS = 120_000;

/** 결과에 남기는 출력 꼬리 길이. 넘으면 앞을 버리고 `outputTruncated=true`. */
export const SHELF_RUN_OUTPUT_MAX_CHARS = 8_000;

/** 프롬프트 항목이 새로 만드는 카드를 놓을 자리 — 선반 오른쪽으로 이만큼 띄운다. */
export const SHELF_CARD_OFFSET_X = 320;

/** 내보내기 파일 스키마 버전. 모르는 버전은 가져오기에서 거절한다. */
export const SHELF_EXPORT_VERSION = 1;

/**
 * §5.20 — 항목 글리프 고정 목록. 클라이언트가 이 이름과 1:1로 인라인 stroke SVG 를 그린다.
 * 여기 없는 이름은 저장 단계에서 기본값으로 되돌린다(이모지·임의 문자열 차단).
 */
export const SHELF_ICONS: readonly ShelfIconName[] = [
  'terminal',
  'play',
  'rocket',
  'wrench',
  'bug',
  'sparkles',
  'refresh',
  'package',
  'database',
  'search',
  'doc',
  'shield',
] as const;

/** 항목 기본 글리프 — 셸은 터미널, 프롬프트는 반짝임. */
export const SHELF_DEFAULT_ICON: Record<ShelfItemKind, ShelfIconName> = {
  command: 'terminal',
  prompt: 'sparkles',
};

/**
 * §5.20 — 항목 색 팔레트. 캔버스 버블 색과 부딪히지 않도록 **채도를 한 단계 낮춘 600 계열**만 쓴다.
 * 여기 없는 값은 저장 단계에서 기본값으로 되돌린다.
 */
export const SHELF_ITEM_COLORS: readonly string[] = [
  '#0891B2', // cyan-600 — 선반 기본
  '#2563EB', // blue-600
  '#7C3AED', // violet-600
  '#059669', // emerald-600
  '#CA8A04', // yellow-600
  '#EA580C', // orange-600
  '#475569', // slate-600
  '#BE123C', // rose-700
] as const;

/** 항목 기본 색 — 선반 자신의 색과 같다. */
export const SHELF_DEFAULT_ITEM_COLOR = SHELF_ITEM_COLORS[0]!;

/** 내보내기 파일이 담을 수 있는 항목 수 — 가져오기에서 이 개수까지만 받는다. */
export const SHELF_IMPORT_MAX_ITEMS = SHELF_MAX_ITEMS;

/** 목록 밖 글리프 이름이면 기본값으로 되돌린다. */
export function normalizeShelfIcon(icon: unknown, kind: ShelfItemKind): ShelfIconName {
  return typeof icon === 'string' && (SHELF_ICONS as readonly string[]).includes(icon)
    ? (icon as ShelfIconName)
    : SHELF_DEFAULT_ICON[kind];
}

/** 팔레트 밖 색이면 기본값으로 되돌린다(대소문자만 다른 값은 받아 준다). */
export function normalizeShelfColor(color: unknown): string {
  if (typeof color !== 'string') return SHELF_DEFAULT_ITEM_COLOR;
  const upper = color.trim().toUpperCase();
  const hit = SHELF_ITEM_COLORS.find((c) => c.toUpperCase() === upper);
  return hit ?? SHELF_DEFAULT_ITEM_COLOR;
}

/** §5.20 — 가져오기가 만들어 내는 항목 초안(서버가 id·시각을 붙인다). */
export interface ShelfImportDraftItem {
  label: string;
  kind: ShelfItemKind;
  command?: string;
  prompt?: string;
  icon: ShelfIconName;
  color: string;
}

/** §5.20 — 가져오기 판정 결과. 거절도 값으로 돌려준다(던지지 않는다 — 화면이 사유를 보여야 한다). */
export interface ShelfImportResult {
  ok: boolean;
  /** 거절 사유(사람이 읽는 한 줄). `ok=false` 일 때만. */
  error?: string;
  /** 파일이 말한 선반 이름 — 새 선반을 만들 때 제안값으로만 쓴다. */
  title?: string;
  items: ShelfImportDraftItem[];
  /** 상한·빈 본문에 걸려 버린 항목 수. 0 이면 전부 받았다. */
  dropped: number;
}

/**
 * §5.20 — 가져온 JSON 을 믿지 않는다(클라·서버 공용): 모르는 스키마 버전 거절 · 런타임 필드(id·lastRun·에이전트 id·`cwd`) 무시 ·
 * 아이콘·색은 고정 목록으로 · 본문 길이 상한 · 개수는 `SHELF_IMPORT_MAX_ITEMS` 까지.
 */
export function normalizeShelfImport(raw: unknown): ShelfImportResult {
  if (raw === null || typeof raw !== 'object') {
    return { ok: false, error: 'not a shelf file', items: [], dropped: 0 };
  }
  const obj = raw as Record<string, unknown>;
  const version = typeof obj['version'] === 'number' ? obj['version'] : 0;
  if (version !== SHELF_EXPORT_VERSION) {
    return { ok: false, error: `unsupported version: ${version}`, items: [], dropped: 0 };
  }
  const rawItems = Array.isArray(obj['items']) ? obj['items'] : null;
  if (!rawItems) {
    return { ok: false, error: 'items must be an array', items: [], dropped: 0 };
  }

  const items: ShelfImportDraftItem[] = [];
  let dropped = 0;
  for (const entry of rawItems) {
    if (entry === null || typeof entry !== 'object') {
      dropped += 1;
      continue;
    }
    const it = entry as Record<string, unknown>;
    const kind: ShelfItemKind = it['kind'] === 'prompt' ? 'prompt' : 'command';
    const label = typeof it['label'] === 'string' ? it['label'].trim().slice(0, SHELF_LABEL_MAX) : '';
    const command = typeof it['command'] === 'string' ? it['command'].trim().slice(0, SHELF_COMMAND_MAX) : '';
    const prompt = typeof it['prompt'] === 'string' ? it['prompt'].trim().slice(0, SHELF_PROMPT_MAX) : '';
    // 실행 내용이 비어 있으면 눌러도 아무 일도 없는 줄이다 — 받지 않는다.
    const body = kind === 'command' ? command : prompt;
    if (!body || items.length >= SHELF_IMPORT_MAX_ITEMS) {
      dropped += 1;
      continue;
    }
    items.push({
      label: label || body.split('\n')[0]!.slice(0, SHELF_LABEL_MAX),
      kind,
      ...(kind === 'command' ? { command } : { prompt }),
      icon: normalizeShelfIcon(it['icon'], kind),
      color: normalizeShelfColor(it['color']),
    });
  }

  const title = typeof obj['title'] === 'string' ? obj['title'].trim().slice(0, SHELF_TITLE_MAX) : '';
  return { ok: true, ...(title ? { title } : {}), items, dropped };
}
