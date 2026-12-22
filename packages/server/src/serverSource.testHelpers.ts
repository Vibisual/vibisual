import { readFileSync } from 'node:fs';

/**
 * 서버 진입 함수의 소스 한 벌 — `index.ts` 의 `register…(app, …)`·`create…({ … })` 자리마다 그 묶음의 본문을 끼워 넣는다.
 * 등록 순서가 그대로라 「A 가 B 보다 먼저」를 보는 시험과 함수 하나를 잘라 내는 시험이 어느 파일인지 묻지 않아도 된다.
 */
export function readServerSource(): string {
  const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  let source = read('./index.ts');
  const routes = [...source.matchAll(/^import \{ ((?:register|create)\w+) \} from '\.\/((?:routes|engine)\/\w+)\.js';$/gm)];
  for (const [, name, file] of routes) {
    const text = read(`./${file}.ts`);
    const body = new RegExp(`^export function ${name}\\([\\s\\S]*?\\)(?:: void)? \\{\\n([\\s\\S]*)\\n\\}\\n$`, 'm').exec(text)?.[1];
    const call = new RegExp(`^  (?:const \\{[^}]*\\} = )?${name}\\([\\s\\S]*?\\);$`, 'm');
    if (body === undefined || !call.test(source)) throw new Error(`경로 묶음을 끼워 넣지 못했다: ${file}`);
    source = source.replace(call, () => body);
  }
  return source;
}
