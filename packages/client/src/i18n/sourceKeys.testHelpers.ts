import ts from 'typescript';

/**
 * 소스가 `t()` 로 부르는 글자 키를 구문 트리에서 모은다. 정규식으로 훑으면 주석·문자열 속 `t(` 까지 잡힌다.
 * 뒤가 실행 중에 정해지는 키(`t(\`a.b.${x}\`)`)는 `open` — 앞머리까지만 안다.
 */
export interface SourceKey {
  text: string;
  open: boolean;
  line: number;
}

/** 감싼 함수의 인자가 들어갈 자리 표시. 소스 글자와 겹치지 않는다. */
const HOLE = '\u0000';

interface Piece {
  text: string;
  open: boolean;
}

type Bindings = ReadonlyMap<string, readonly Piece[]>;

const UNKNOWN: readonly Piece[] = [{ text: '', open: true }];

function join(left: readonly Piece[], right: readonly Piece[]): Piece[] {
  return left.flatMap((l) => (l.open ? [l] : right.map((r) => ({ text: l.text + r.text, open: r.open }))));
}

/** 식이 낼 수 있는 글자들. 모르는 조각을 만나면 거기서 끊고 `open` 으로 남긴다. */
function resolve(node: ts.Expression, consts: Bindings, hole?: string): readonly Piece[] {
  if (ts.isStringLiteralLike(node)) return [{ text: node.text, open: false }];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) {
    return resolve(node.expression, consts, hole);
  }
  if (ts.isIdentifier(node)) {
    if (node.text === hole) return [{ text: HOLE, open: false }];
    return consts.get(node.text) ?? UNKNOWN;
  }
  if (ts.isConditionalExpression(node)) {
    return [...resolve(node.whenTrue, consts, hole), ...resolve(node.whenFalse, consts, hole)];
  }
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap((el) => resolve(el, consts, hole));
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (op === ts.SyntaxKind.PlusToken) return join(resolve(node.left, consts, hole), resolve(node.right, consts, hole));
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
      return [...resolve(node.left, consts, hole), ...resolve(node.right, consts, hole)];
    }
    return UNKNOWN;
  }
  if (ts.isTemplateExpression(node)) {
    return node.templateSpans.reduce<readonly Piece[]>(
      (acc, span) => join(join(acc, resolve(span.expression, consts, hole)), [{ text: span.literal.text, open: false }]),
      [{ text: node.head.text, open: false }],
    );
  }
  return UNKNOWN;
}

/** `t(…)` · `i18n.t(…)` · `ctx.t(…)`. */
function isTranslator(callee: ts.Expression): boolean {
  if (ts.isIdentifier(callee)) return callee.text === 't';
  return ts.isPropertyAccessExpression(callee) && callee.name.text === 't';
}

/** 화살표 함수(또는 `useCallback` 으로 감싼 것)가 바로 돌려주는 식. */
function returnedExpression(init: ts.Expression): { param: string; body: ts.Expression } | null {
  const fn = ts.isCallExpression(init) && init.arguments[0] ? init.arguments[0] : init;
  if (!ts.isArrowFunction(fn)) return null;
  const param = fn.parameters[0]?.name;
  if (!param || !ts.isIdentifier(param)) return null;
  if (!ts.isBlock(fn.body)) return { param: param.text, body: fn.body };
  const only = fn.body.statements.length === 1 ? fn.body.statements[0] : undefined;
  return only && ts.isReturnStatement(only) && only.expression ? { param: param.text, body: only.expression } : null;
}

export function parseSource(path: string, source: string): ts.SourceFile {
  return ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

/** 같은 이름이 한 파일에서 서로 다른 뜻으로 두 번 묶이면 어느 쪽인지 모른다 — 둘 다 버린다. */
function collectBindings(file: ts.SourceFile): { consts: Bindings; wrappers: Bindings } {
  const consts = new Map<string, readonly Piece[]>();
  const wrappers = new Map<string, readonly Piece[]>();
  const seen = new Map<string, string>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const name = node.name.text;
      const init = node.initializer?.getText(file) ?? '';
      const clash = seen.has(name) && seen.get(name) !== init;
      seen.set(name, init);
      if (clash) {
        consts.delete(name);
        wrappers.delete(name);
      } else if (node.initializer) {
        const value = resolve(node.initializer, consts);
        if (value.every((piece) => !piece.open)) consts.set(name, value);
        const wrapped = returnedExpression(node.initializer);
        if (wrapped && ts.isCallExpression(wrapped.body) && isTranslator(wrapped.body.expression) && wrapped.body.arguments[0]) {
          const shape = resolve(wrapped.body.arguments[0], consts, wrapped.param);
          if (shape.every((piece) => piece.text.includes(HOLE))) wrappers.set(name, shape);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { consts, wrappers };
}

/** `t()` 와, 그것을 앞머리만 붙여 감싼 지역 함수(`const label = (k) => t(\`a.b.${k}\`)`)가 부르는 키. */
export function translatorKeys(file: ts.SourceFile): SourceKey[] {
  const { consts, wrappers } = collectBindings(file);
  const out: SourceKey[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.arguments[0]) {
      const wrapper = ts.isIdentifier(node.expression) ? wrappers.get(node.expression.text) : undefined;
      if (wrapper || isTranslator(node.expression)) {
        const args = resolve(node.arguments[0], consts);
        const pieces = wrapper
          ? wrapper.flatMap((shape) => {
            const [head = '', ...rest] = shape.text.split(HOLE);
            return args.map((arg) => (arg.open || shape.open
              ? { text: head + arg.text, open: true }
              : { text: head + arg.text + rest.join(HOLE), open: false }));
          })
          : args;
        const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
        for (const piece of pieces) out.push({ ...piece, line });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

/**
 * 표에 적힌 키(`labelKey: 'panel.a.b'`) — `t(row.labelKey)` 는 호출 자리에서 글자가 안 보여 표 쪽을 본다.
 * 마디 셋 이상만 본다. 둘짜리는 단축키 명령 이름(`ide.tabNext`)과 모양이 같아 가를 수 없다.
 */
export function keyShapedLiterals(file: ts.SourceFile, roots: ReadonlySet<string>): SourceKey[] {
  const out: SourceKey[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) && /^[A-Za-z][\w-]*(\.[\w-]+){2,}$/.test(node.text) && roots.has(node.text.split('.')[0]!)) {
      out.push({ text: node.text, open: false, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1 });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}
