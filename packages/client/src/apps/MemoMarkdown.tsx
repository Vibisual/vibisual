import { createContext, useContext, type ImgHTMLAttributes, type InputHTMLAttributes, type JSX } from 'react';
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { clipboardBreaks, memoTints, readMemoImage, verbatimNodes } from '@vibisual/memo';

interface MemoMarkdownProps { text: string; onToggleTask?: (offset: number) => void }

const MarkdownData = createContext<{ text: string; toggle: ((offset: number) => void) | null }>({ text: '', toggle: null });
/** 지금 그리는 목록 항목이 원문에서 시작하는 자리. 체크박스는 순번이 아니라 이 자리로 원문 표식을 찾는다. */
const TaskOffset = createContext<number | null>(null);

function TaskBox(props: InputHTMLAttributes<HTMLInputElement>): JSX.Element {
  const { toggle } = useContext(MarkdownData);
  const offset = useContext(TaskOffset);
  if (props.type !== 'checkbox' || !toggle || offset === null) return <input {...props} disabled readOnly />;
  return <input type="checkbox" checked={!!props.checked} onChange={() => toggle(offset)} className="cursor-pointer accent-blue-500" />;
}

interface HastNode { type: string; value?: string; children?: HastNode[]; position?: { start: { offset?: number }; end: { offset?: number } } }
function ImageAlt({ alt, src, title, node }: ImgHTMLAttributes<HTMLImageElement> & { node?: HastNode }): JSX.Element {
  const { text } = useContext(MarkdownData);
  const start = node?.position?.start.offset;
  const end = node?.position?.end.offset;
  const raw = start !== undefined && end !== undefined ? text.slice(start, end) : '';
  const source = readMemoImage(raw) ? raw : `![${alt ?? ''}](${typeof src === 'string' ? src : ''}${title ? ` "${title}"` : ''})`;
  return <span data-md={source} className="text-gray-400">{alt}</span>;
}

const hastText = (node: HastNode | undefined): string => node?.type === 'text' ? node.value ?? '' : (node?.children ?? []).map(hastText).join('');
/** 원문이 보이는 글자와 같은 링크(주소만 적은 것)는 다시 적을 때 대괄호 없이 적는다. */
const bareLink = (node: HastNode | undefined): boolean => {
  const start = node?.position?.start.offset; const end = node?.position?.end.offset;
  return start !== undefined && end !== undefined && end - start === hastText(node).length;
};

// 링크는 누를 수 없는 글자로 그린다: 메모 본문의 주소가 앱 창을 이동시키면 안 된다.
// data-href·data-auto·data-md 는 이 DOM 을 그대로 고치는 편집 칸이 원문을 되적는 데 쓴다(메모 호스트 계약 richEdit).
const components: Components = {
  a: ({ node, children, href, title }) => <span data-href={href ?? ''} {...(title ? { 'data-title': title } : {})} {...(bareLink(node as HastNode | undefined) ? { 'data-auto': '' } : {})}
    className="text-blue-300 underline decoration-blue-300/40 underline-offset-2">{children}</span>,
  // 원격 그림은 불러오지 않는다: 메모를 읽는 것만으로 기기 밖에 요청이 나가면 안 된다.
  img: ImageAlt,
  li: ({ node, children, ...props }) => <li {...props}><TaskOffset.Provider value={node?.position?.start.offset ?? null}>{children}</TaskOffset.Provider></li>,
  input: ({ node: _node, ...props }) => <TaskBox {...props} />,
};
// memoTints 는 verbatimNodes 보다 먼저 — 짝이 맞는 색 칸을 먼저 묶어야 나머지 HTML 만 글자 그대로 남는다(M12 (F)).
const plugins = [remarkGfm, clipboardBreaks, memoTints, verbatimNodes];
// 기본 세척은 `C:/…`·`file:` 를 빈 주소로 바꾼다 — 그러면 편집 칸이 원문을 `[글자]()` 로 되적어 경로를 잃는다.
// 링크는 누를 수 없는 글자(위 `a`)라 이 둘을 남겨도 열리는 길이 없다.
export const memoUrlTransform = (url: string): string => /^(?:[A-Za-z]:[\\/]|file:)/i.test(url) ? url : defaultUrlTransform(url);
const THEME = 'prose prose-sm max-w-none [&_[data-md]]:text-gray-500 [--tw-prose-body:var(--color-gray-200)] [--tw-prose-headings:var(--color-gray-100)] [--tw-prose-links:var(--color-blue-300)] [--tw-prose-bold:var(--color-gray-100)] [--tw-prose-code:var(--color-gray-100)] [--tw-prose-quotes:var(--color-gray-300)] [--tw-prose-quote-borders:var(--color-gray-700)] [--tw-prose-bullets:var(--color-gray-500)] [--tw-prose-counters:var(--color-gray-500)] [--tw-prose-hr:var(--color-gray-800)] [--tw-prose-pre-bg:var(--color-gray-950)] [--tw-prose-pre-code:var(--color-gray-100)] [--tw-prose-th-borders:var(--color-gray-700)] [--tw-prose-td-borders:var(--color-gray-800)] prose-code:text-xs prose-pre:text-xs';

export function MemoMarkdown({ text, onToggleTask }: MemoMarkdownProps): JSX.Element {
  // 평문 한 줄마다 remark/GFM 트리를 만들지 않는다. 서식 가능성이 있으면 기존 렌더러가 맡는다.
  if (/^[\p{L}\p{N}][\p{L}\p{N}\p{Zs},.?!;()%-]*$/u.test(text) && !/^\d+[.)]\s|www\.|\s$/i.test(text)) return <div className={THEME}><p>{text}</p></div>;
  return <MarkdownData.Provider value={{ text, toggle: onToggleTask ?? null }}><div className={THEME}><Markdown remarkPlugins={plugins} components={components} urlTransform={memoUrlTransform}>{text}</Markdown></div></MarkdownData.Provider>;
}
