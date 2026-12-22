import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { parseSource } from '../../i18n/sourceKeys.testHelpers.js';

const sources = import.meta.glob('../../**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const files = Object.entries(sources).filter(([file]) => !/[.]test[.]tsx$/.test(file));

/** 화면을 덮거나 `LayerRoot` 로 서지만 초점을 가두지 않는 것과 그 이유. */
const NOT_MODAL: Record<string, string> = {
  'BubbleMap/RefLinkBloom.tsx': '메뉴 — 고르거나 바깥을 누르면 사라진다',
  'BubbleMap/RefLinkDragPreview.tsx': '끄는 동안의 그림 — 누를 것이 없다',
  'BubbleMap/TaskEdgeDragPreview.tsx': '끄는 동안의 그림 — 누를 것이 없다',
  'BubbleMap/TaskEdgePopupPreview.tsx': '열리기 직전의 그림 — 누를 것이 없다',
  'CommandPalette/CommandPalette.tsx': '입력 칸 하나가 초점과 Tab 을 스스로 다룬다',
  'IDE/GuardedIDEPane.tsx': '깨진 IDE 창 자리의 복구 화면 — 가두면 뒤 화면으로 빠져나갈 수 없다',
  'IDE/ImageAnnotator.tsx': '`useModalFocus` 를 직접 쓴다 — 제 도구 단축키와 함께 돌아야 한다',
  'IDE/TeamReviewButton.tsx': '브라우저의 `showModal()` 이 가둔다',
  'Inspector/InspectorOverlay.tsx': '화면 위에 겹치는 표시 — 누를 것이 없다',
  'Layout/AppDialogHost.tsx': '확인·입력 창이 스스로 가둔다',
  'Layout/AreaFailurePanel.tsx': '오류 복구 화면 — 가두면 빠져나갈 수 없다',
};

/** 화면을 통째로 덮는 요소(뒤를 가리는 빈 막은 자식이 없어 빠진다)와 `LayerRoot` 가운데 `modal` 을 켜지 않은 것의 줄 번호. */
function uncoveredLayers(path: string, text: string): number[] {
  if (!/\binset-0\b|<LayerRoot\b/.test(text)) return [];
  const source = parseSource(path, text);
  const out: number[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxElement(node)) {
      const { tagName, attributes } = node.openingElement;
      const attr = (name: string): string | undefined => attributes.properties
        .find((prop) => ts.isJsxAttribute(prop) && prop.name.getText() === name)?.getText();
      const className = attr('className') ?? '';
      const covers = tagName.getText() === 'LayerRoot' || (/\bfixed\b/.test(className) && /\binset-0\b/.test(className));
      if (covers && attr('modal') === undefined) out.push(source.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

/** `components/` 아래 이름 — 예외 표의 키. */
function nameOf(file: string): string {
  if (file.startsWith('./')) return `Layout/${file.slice(2)}`;
  return file.replace(/^\.\.\/(\.\.\/)?/, '');
}

const uncovered = files.flatMap(([file, text]) => {
  const lines = uncoveredLayers(file, text);
  return lines.length > 0 ? [{ file: nameOf(file), lines }] : [];
});

describe('§5.4 — 화면을 덮는 창은 초점을 가둔다', () => {
  it('시험이 실제로 소스를 읽고 있다', () => {
    expect(files.filter(([, text]) => /<LayerRoot\b/.test(text)).length).toBeGreaterThan(20);
  });

  it('덮는 창은 `modal` 이거나 예외 표에 이유가 있다', () => {
    expect(uncovered.filter(({ file }) => !NOT_MODAL[file]).map(({ file, lines }) => `${file}:${lines.join(',')}`)).toEqual([]);
  });

  it('예외 표에 사라진 자리가 남아 있지 않다', () => {
    const now = new Set(uncovered.map(({ file }) => file));
    expect(Object.keys(NOT_MODAL).filter((file) => !now.has(file))).toEqual([]);
  });
});
