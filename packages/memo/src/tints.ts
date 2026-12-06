/**
 * §5.13 MEMO M12 (F) 글자 색·배경 색 — 원문에는 `<span data-color="red" data-bg="yellow">글</span>` 로 적는다(Markdown 그대로 저장).
 * 이름만 받는다(임의 CSS ❌): 테마가 바뀌어도 같은 이름이 같은 뜻이고, 원문에 스타일 주입 구멍이 생기지 않는다.
 */
export const MEMO_TINTS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const;
export type MemoTint = typeof MEMO_TINTS[number];
/** 한 글자에 걸린 색. null 은 기본값. */
export interface Tint { color: MemoTint | null; bg: MemoTint | null }
/** 바꿀 것만 적는다 — undefined 는 그대로, null 은 기본값으로 되돌린다. */
export interface TintPaint { color?: MemoTint | null; bg?: MemoTint | null }

export const NO_TINT: Tint = { color: null, bg: null };

// Tailwind 가 원문에서 찾아 만들 수 있게 클래스 이름은 통째로 적는다.
export const TINT_TEXT: Record<MemoTint, string> = {
  gray: 'text-gray-400', brown: 'text-amber-600', orange: 'text-orange-400', yellow: 'text-yellow-300', green: 'text-emerald-400',
  blue: 'text-sky-400', purple: 'text-violet-400', pink: 'text-pink-400', red: 'text-red-400',
};
export const TINT_BG: Record<MemoTint, string> = {
  gray: 'bg-gray-500/30', brown: 'bg-amber-800/40', orange: 'bg-orange-500/25', yellow: 'bg-yellow-400/25', green: 'bg-emerald-500/25',
  blue: 'bg-sky-500/25', purple: 'bg-violet-500/25', pink: 'bg-pink-500/25', red: 'bg-red-500/25',
};

export function isMemoTint(value: unknown): value is MemoTint {
  return typeof value === 'string' && (MEMO_TINTS as readonly string[]).includes(value);
}
export function tintKey(tint: Tint): string { return `${tint.color ?? ''}|${tint.bg ?? ''}`; }
export function paintTint(tint: Tint, paint: TintPaint): Tint {
  return { color: paint.color === undefined ? tint.color : paint.color, bg: paint.bg === undefined ? tint.bg : paint.bg };
}

/** 색 칸의 클래스. 글자 색은 안쪽 굵게·코드·링크의 테마 색보다 앞선다. */
export function tintClass(tint: Tint): string {
  const parts: string[] = [];
  if (tint.color) parts.push(TINT_TEXT[tint.color], '[&_*]:!text-current');
  if (tint.bg) parts.push(TINT_BG[tint.bg], 'rounded-sm box-decoration-clone');
  return parts.join(' ');
}

export const TINT_CLOSE = '</span>';
export function tintOpen(tint: Tint): string {
  return `<span${tint.color ? ` data-color="${tint.color}"` : ''}${tint.bg ? ` data-bg="${tint.bg}"` : ''}>`;
}
const OPEN = /^<span(?:\s+data-color="([a-z]+)")?(?:\s+data-bg="([a-z]+)")?\s*>$/;
/** 우리가 적는 꼴만 색 칸으로 읽는다. 다른 HTML 은 종전대로 글자 그대로 보존된다(verbatimNodes). */
export function parseTintOpen(html: string): Tint | null {
  const m = OPEN.exec(html.trim());
  if (!m || (!m[1] && !m[2])) return null;
  if ((m[1] && !isMemoTint(m[1])) || (m[2] && !isMemoTint(m[2]))) return null;
  return { color: (m[1] as MemoTint | undefined) ?? null, bg: (m[2] as MemoTint | undefined) ?? null };
}

const TAGS = /<span(?=\s+data-(?:color|bg)=)(?:\s+data-color="[a-z]+")?(?:\s+data-bg="[a-z]+")?\s*>|<\/span>/g;
/** 글로 보이는 곳(목록 미리보기·제목·글자 수)에서 색 태그를 뺀다. 색이 없는 본문은 그대로다. */
export function stripTintTags(text: string): string {
  return text.includes('data-color=') || text.includes('data-bg=') ? text.replace(TAGS, '') : text;
}

interface MarkdownNode { type: string; value?: string; children?: MarkdownNode[]; data?: Record<string, unknown> }

/** 같은 부모 안에서 짝이 맞는 여는·닫는 태그만 색 칸으로 묶는다. 짝이 없으면 HTML 그대로 남아 verbatimNodes 가 보존한다. */
export function memoTints(): (tree: MarkdownNode) => void {
  const pair = (children: MarkdownNode[]): MarkdownNode[] => {
    const out: MarkdownNode[] = [];
    const opens: { at: number; tint: Tint }[] = [];
    for (const child of children) {
      if (child.type === 'html') {
        const tint = parseTintOpen(child.value ?? '');
        if (tint) { opens.push({ at: out.length, tint }); out.push(child); continue; }
        if ((child.value ?? '').trim() === TINT_CLOSE && opens.length) {
          const open = opens.pop()!;
          const inner = out.splice(open.at + 1);
          out.pop();
          out.push({ type: 'memoTint', children: inner, data: { hName: 'span', hProperties: { dataColor: open.tint.color ?? undefined, dataBg: open.tint.bg ?? undefined, className: tintClass(open.tint).split(' ') } } });
          continue;
        }
      }
      out.push(child);
    }
    return out;
  };
  const visit = (node: MarkdownNode): void => {
    if (!node.children) return;
    node.children.forEach(visit);
    node.children = pair(node.children);
  };
  return tree => visit(tree);
}
