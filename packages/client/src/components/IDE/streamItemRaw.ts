/** §9 (F) — 그리지 못한 대화 항목의 원문. 그리기를 거치지 않고 데이터에서 바로 꺼낸다. */

/** 한 번에 보이는 글자 수 상한 — 도구 출력은 수 MB 일 수 있다. */
export const STREAM_ITEM_RAW_MAX = 20_000;

/** 본문이 들어 있는 칸(항목 종류마다 이름이 다르다). 하나도 없으면 데이터 전체를 적는다. */
const TEXT_FIELDS = ['content', 'text'] as const;

export function streamItemRaw(data: unknown): string {
  return clip(readText(data) ?? stringify(data));
}

function readText(data: unknown): string | null {
  if (typeof data === 'string') return data;
  if (typeof data !== 'object' || data === null) return null;
  for (const field of TEXT_FIELDS) {
    const value = (data as Record<string, unknown>)[field];
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return null;
}

function stringify(data: unknown): string {
  try {
    return JSON.stringify(data, null, 2) ?? String(data);
  } catch {
    // 순환 참조 등 — 적을 수 있는 칸만 적는다.
    return Object.entries(data as Record<string, unknown>)
      .map(([key, value]) => `${key}: ${typeof value === 'object' ? '…' : String(value)}`)
      .join('\n');
  }
}

function clip(text: string): string {
  return text.length > STREAM_ITEM_RAW_MAX ? `${text.slice(0, STREAM_ITEM_RAW_MAX)}…` : text;
}
