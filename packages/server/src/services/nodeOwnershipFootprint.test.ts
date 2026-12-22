/** §9 (F) — 사라진 버블의 소속·계층 기록이 저장분에 쌓이지 않는다. 살아 있는 것의 소속·계층·누적 파일 수는 그대로다. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProjectCheckpoint } from '@vibisual/shared';
import { ProjectGraph } from './projectGraph.js';

let tmpRoot: string;

beforeEach(() => {
  tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-ownership-')));
});

afterEach(() => {
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* best effort */ }
});

function read(graph: ProjectGraph, relPath: string): void {
  const abs = path.join(tmpRoot, relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, 'x\n', 'utf8');
  graph.processHookEvent({
    session_id: 'sess-ownership', hook_event_name: 'PostToolUse', tool_name: 'Read',
    tool_use_id: `toolu-${relPath}`, tool_input: { file_path: abs }, cwd: tmpRoot,
  });
}

const clone = (cp: ProjectCheckpoint): ProjectCheckpoint => JSON.parse(JSON.stringify(cp)) as ProjectCheckpoint;
const roots = (cp: ProjectCheckpoint): Record<string, string> => cp.graph.refs.nodeProjectRoots ?? {};
const keyOf = (cp: ProjectCheckpoint, suffix: string): string => {
  const key = Object.keys(cp.graph.nodes).find((k) => k.endsWith(suffix));
  if (!key) throw new Error(`no bubble for ${suffix}`);
  return key;
};

describe('소속 기록의 발자국', () => {
  it('버블을 지우면 소속 기록도 같이 지워지고 다른 버블의 기록은 남는다', () => {
    const graph = new ProjectGraph();
    const project = graph.registerProject(tmpRoot);
    read(graph, 'src/keep.ts');
    read(graph, 'src/gone.ts');
    const before = graph.toProjectCheckpoint(project.name);
    const gone = keyOf(before, 'gone.ts');
    const keep = keyOf(before, 'keep.ts');
    expect(roots(before)[gone]).toBe(project.name);

    graph.removeBubble(before.graph.nodes[gone]!.id);

    const after = graph.toProjectCheckpoint(project.name);
    expect(roots(after)[gone]).toBeUndefined();
    expect(roots(after)[keep]).toBe(project.name);
    // 지운 파일을 다시 만지면 소속도 다시 선다.
    read(graph, 'src/gone.ts');
    expect(roots(graph.toProjectCheckpoint(project.name))[gone]).toBe(project.name);
  });

  it('옛 저장분에 쌓인 주인 없는 기록은 불러올 때 걷히고 다음 저장에서 사라진다', () => {
    const graph = new ProjectGraph();
    const project = graph.registerProject(tmpRoot);
    read(graph, 'src/keep.ts');
    const stale = clone(graph.toProjectCheckpoint(project.name));
    for (let i = 0; i < 500; i += 1) {
      stale.graph.refs.nodeProjectRoots![`old/dir${i}`] = project.name;
      stale.graph.refs.nodeProjectRoots![`old/dir${i}/a.ts`] = project.name;
      stale.graph.hierarchy.childrenMap[`old/dir${i}`] = [`old/dir${i}/a.ts`];
    }
    const revived = new ProjectGraph();
    revived.registerProject(tmpRoot);
    revived.restoreFromCheckpoint(stale);

    const after = revived.toProjectCheckpoint(project.name);
    expect(Object.keys(roots(after)).filter((k) => k.startsWith('old/'))).toEqual([]);
    expect(Object.keys(after.graph.hierarchy.childrenMap).filter((k) => k.startsWith('old/'))).toEqual([]);
    expect(Object.keys(after.graph.nodes).sort()).toEqual(Object.keys(stale.graph.nodes).sort());
  });

  it('버블만 사라진 폴더라도 아래에 살아 있는 버블이 있으면 그 자리를 남긴다', () => {
    const graph = new ProjectGraph();
    const project = graph.registerProject(tmpRoot);
    read(graph, 'src/deep/keep.ts');
    const stale = clone(graph.toProjectCheckpoint(project.name));
    const file = keyOf(stale, 'keep.ts');
    stale.graph.refs.nodeProjectRoots!['lost/parent'] = project.name;
    stale.graph.refs.nodeProjectRoots!['lost'] = project.name;
    stale.graph.hierarchy.childrenMap['lost/parent'] = [file];
    stale.graph.hierarchy.childrenMap['lost'] = ['lost/parent'];

    const revived = new ProjectGraph();
    revived.registerProject(tmpRoot);
    revived.restoreFromCheckpoint(stale);

    const after = revived.toProjectCheckpoint(project.name);
    expect(after.graph.hierarchy.childrenMap['lost/parent']).toEqual([file]);
    expect(after.graph.hierarchy.childrenMap['lost']).toEqual(['lost/parent']);
    expect(roots(after)['lost']).toBe(project.name);
  });

  it('살아 있는 폴더의 누적 파일 수는 파일 버블이 사라지고 껐다 켜도 줄지 않는다', () => {
    const graph = new ProjectGraph();
    const project = graph.registerProject(tmpRoot);
    for (const name of ['a', 'b', 'c']) read(graph, `src/${name}.ts`);
    const before = graph.toProjectCheckpoint(project.name);
    const folder = Object.entries(before.graph.nodes).find(([, n]) => n.childCount === 3)?.[0];
    expect(folder).toBeDefined();
    graph.removeBubble(before.graph.nodes[keyOf(before, 'a.ts')]!.id);

    const revived = new ProjectGraph();
    revived.registerProject(tmpRoot);
    revived.restoreFromCheckpoint(clone(graph.toProjectCheckpoint(project.name)));
    read(revived, 'src/d.ts');
    expect(revived.toProjectCheckpoint(project.name).graph.nodes[folder!]?.childCount).toBe(4);
  });
});
