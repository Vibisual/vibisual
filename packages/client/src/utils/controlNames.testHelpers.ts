import ts from 'typescript';
import { parseSource } from '../i18n/sourceKeys.testHelpers.js';

/** 이름을 주는 속성. `title` 은 화면 낭독기가 다른 이름이 없을 때 읽는다. */
const NAMING_ATTRS = ['aria-label', 'aria-labelledby', 'title'];
/** 글자는 부르는 쪽이 채우는 우리 버튼 — 쓰는 자리마다 `button` 과 똑같이 본다. */
const BUTTON_TAGS = new Set(['button', 'SoundButton', 'MemoButton']);
const FIELD_TAGS = new Set(['input', 'select', 'textarea']);

type Element = ts.JsxElement | ts.JsxSelfClosingElement;

interface Attrs {
  readonly named: ReadonlyMap<string, ts.JsxAttribute>;
  readonly spreads: readonly ts.Expression[];
}

function openingOf(el: Element): ts.JsxOpeningLikeElement {
  return ts.isJsxElement(el) ? el.openingElement : el;
}

function attrsOf(el: Element): Attrs {
  const named = new Map<string, ts.JsxAttribute>();
  const spreads: ts.Expression[] = [];
  for (const prop of openingOf(el).attributes.properties) {
    if (ts.isJsxSpreadAttribute(prop)) spreads.push(prop.expression);
    else named.set(prop.name.getText(), prop);
  }
  return { named, spreads };
}

/** 값이 빈 글자로 적힌 속성은 없는 것과 같다. */
function isFilled(attr: ts.JsxAttribute | undefined): boolean {
  if (!attr) return false;
  const value = attr.initializer && ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : attr.initializer;
  return !(value && ts.isStringLiteralLike(value) && value.text.trim() === '');
}

/** 숨긴 것은 이름이 필요 없다 — `aria-hidden` · `aria-hidden="true"` · `aria-hidden={true}`. */
function isHidden(attr: ts.JsxAttribute | undefined): boolean {
  return !!attr && !/false/.test(attr.initializer?.getText() ?? '');
}

const isReadable = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);

/** 이 조각이 읽을 글자를 그리는가. `×`·`+` 같은 기호만으로는 이름이 되지 않는다. */
function rendersText(node: ts.Node): boolean {
  if (ts.isJsxText(node)) return isReadable(node.text);
  if (ts.isJsxExpression(node)) return !!node.expression && rendersText(node.expression);
  if (ts.isParenthesizedExpression(node)) return rendersText(node.expression);
  if (ts.isConditionalExpression(node)) return rendersText(node.whenTrue) || rendersText(node.whenFalse);
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return rendersText(node.right);
    return rendersText(node.left) || rendersText(node.right);
  }
  if (ts.isStringLiteralLike(node)) return isReadable(node.text);
  if (ts.isJsxFragment(node)) return node.children.some(rendersText);
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
    const tag = openingOf(node).tagName.getText();
    const { named } = attrsOf(node);
    if (tag === 'svg' || isHidden(named.get('aria-hidden'))) return false;
    if (tag === 'img') return isFilled(named.get('alt'));
    if (NAMING_ATTRS.some((name) => isFilled(named.get(name)))) return true;
    // 자식 없이 부르는 우리 컴포넌트는 대개 그림이다 — 글자를 그리는 것은 그 글자를 `label` 로 받는다.
    return ts.isJsxElement(node) ? node.children.some(rendersText) : isFilled(named.get('label'));
  }
  if (node.kind === ts.SyntaxKind.NullKeyword || node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) return !/(icon|glyph|undefined)$/i.test(node.getText());
  if (ts.isCallExpression(node)) return !/icon|glyph/i.test(node.expression.getText());
  return true;
}

/** 파일 안 `const X = { … }` 를 펼친 자리에 이름(또는 `<label htmlFor>` 가 찾을 `id`)이 들어 있는가. */
function spreadCarriesName(source: ts.SourceFile, spread: ts.Expression): boolean {
  if (!ts.isIdentifier(spread)) return false;
  // 부르는 쪽 속성을 통째로 넘기는 얇은 감싸개 — 이름은 부르는 쪽에 있다.
  if (/^(props|rest)$/.test(spread.text)) return true;
  let found = false;
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && node.name.getText() === spread.text && node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
      found ||= node.initializer.properties.some((prop) => !!prop.name && /^['"]?(aria-label|aria-labelledby|id)['"]?$/.test(prop.name.getText()));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function insideLabel(el: Element): boolean {
  for (let up: ts.Node = el.parent; !ts.isSourceFile(up); up = up.parent) {
    if (ts.isJsxElement(up) && up.openingElement.tagName.getText() === 'label') return true;
  }
  return false;
}

function fieldHasName(source: ts.SourceFile, el: Element, { named, spreads }: Attrs): boolean {
  if (NAMING_ATTRS.some((name) => isFilled(named.get(name))) || isFilled(named.get('placeholder'))) return true;
  if (insideLabel(el) || spreads.some((spread) => spreadCarriesName(source, spread))) return true;
  const id = named.get('id')?.initializer?.getText();
  return id !== undefined && source.text.includes(`htmlFor=${id}`);
}

/** 이름 없이 서는 아이콘 버튼과 입력 칸의 `줄 <태그>`. 화면 낭독기는 이런 것을 "버튼"·"편집"으로만 읽는다. */
export function findUnnamedControls(path: string, text: string): string[] {
  const source = parseSource(path, text);
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = openingOf(node).tagName.getText();
      const attrs = attrsOf(node);
      if ((BUTTON_TAGS.has(tag) || FIELD_TAGS.has(tag)) && !isHidden(attrs.named.get('aria-hidden')) && !isNamed(source, node, tag, attrs)) {
        out.push(`${source.getLineAndCharacterOfPosition(node.getStart()).line + 1} <${tag}>`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

function isNamed(source: ts.SourceFile, el: Element, tag: string, attrs: Attrs): boolean {
  if (FIELD_TAGS.has(tag)) {
    const type = attrs.named.get('type')?.initializer?.getText() ?? '';
    return /hidden|file/.test(type) || fieldHasName(source, el, attrs);
  }
  if (NAMING_ATTRS.some((name) => isFilled(attrs.named.get(name)))) return true;
  const children = ts.isJsxElement(el) ? el.children : [];
  if (children.some(rendersText)) return true;
  return children.length === 0 && attrs.spreads.some((spread) => spreadCarriesName(source, spread));
}
