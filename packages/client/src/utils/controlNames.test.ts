import { describe, expect, it } from 'vitest';
import { findUnnamedControls } from './controlNames.testHelpers.js';

const sources = {
  ...import.meta.glob('../**/*.tsx', { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob('../../../{memo,plugins,video}/src/**/*.tsx', { query: '?raw', import: 'default', eager: true }),
} as Record<string, string>;

/** 이름을 달지 않아도 되는 자리와 그 이유. */
const EXEMPT: Record<string, string> = {
  '../apps/MemoMarkdown.tsx <input>': '마크다운 할 일 네모 — 바로 옆의 할 일 글이 그 뜻이다',
};

const files = Object.entries(sources).filter(([file]) => !/[.]test[.]tsx$/.test(file));

describe('§5.4 #14-2 (E) — 누를 것·적을 칸에는 이름이 있다', () => {
  it('시험이 실제로 소스를 읽고 있다', () => {
    expect(files.length).toBeGreaterThan(300);
    expect(files.filter(([, text]) => text.includes('<button')).length).toBeGreaterThan(100);
  });

  it('이름 없는 아이콘 버튼·입력 칸이 없다', () => {
    const out = files.flatMap(([file, text]) => findUnnamedControls(file, text)
      .filter((hit) => !EXEMPT[`${file} ${hit.replace(/^\d+ /, '')}`])
      .map((hit) => `${file}:${hit}`));
    expect(out, '아이콘만 있는 버튼에는 aria-label(또는 title)을, 입력 칸에는 aria-label·label·placeholder 중 하나를 다세요').toEqual([]);
  });

  it.each(Object.keys(EXEMPT))('예외 %s 는 아직 필요하다', (entry) => {
    const [file = '', tag = ''] = entry.split(' ');
    expect(findUnnamedControls(file, sources[file] ?? '').some((hit) => hit.endsWith(tag))).toBe(true);
  });
});

describe('findUnnamedControls', () => {
  const hits = (jsx: string): string[] => findUnnamedControls('x.tsx', `const el = ${jsx};`);

  it.each([
    ['그림만 있다', '<button onClick={f}><svg /></button>'],
    ['그림 컴포넌트만 있다', '<button><CloseX className="h-3" /></button>'],
    ['기호뿐이다', '<button>×</button>'],
    ['그림을 고르는 식', '<button>{open ? <UpIcon /> : <DownIcon />}</button>'],
    ['alt 가 빈 그림', '<button><img src={u} alt="" /></button>'],
    ['빈 이름표', '<button aria-label=""><svg /></button>'],
    ['우리 버튼도 같다', '<SoundButton onClick={f}><svg /></SoundButton>'],
    ['이름 없는 고르기 칸', '<select value={v}><option>a</option></select>'],
    ['이름 없는 글 칸 — 조합 표식만 펼쳤다', '<textarea {...IME_ENTER_OWNER} value={v} />'],
  ])('잡는다 — %s', (_why, jsx) => {
    expect(hits(jsx)).toHaveLength(1);
  });

  it.each([
    ['글자가 있다', '<button><svg />{t("a.b")}</button>'],
    ['이름표가 있다', '<button aria-label={t("a.b")}><svg /></button>'],
    ['title 이 있다', '<button title={t("a.b")}><svg /></button>'],
    ['이름을 가진 그림', '<button><img src={u} alt={name} /></button>'],
    ['글자를 label 로 받는 컴포넌트', '<button><HoverTooltip label={name} /></button>'],
    ['숨긴 버튼', '<button aria-hidden tabIndex={-1}><svg /></button>'],
    ['label 안의 칸', '<label>이름 <input value={v} /></label>'],
    ['label 이 가리키는 칸', '<><label htmlFor={id}>이름</label><input id={id} /></>'],
    ['파일 칸', '<input type="file" className="hidden" />'],
  ])('지나간다 — %s', (_why, jsx) => {
    expect(hits(jsx)).toEqual([]);
  });
});
