import * as path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as cli from './codexCli.js';
import { codexInventoryService as service } from './codexInventoryService.js';

const cwd = path.resolve('project-a');
function report(name: string): cli.CodexCliRunResult {
  const text = `<skills_instructions>\n- \`r0\` = \`/skills\`\n- ${name}: Example (file: r0/${name}/SKILL.md)\n</skills_instructions>`;
  return { code: 0, out: JSON.stringify([{ content: [{ text }] }]) };
}
function deferredProbe() {
  let resolve!: (value: cli.CodexCliRunResult) => void;
  const promise = new Promise<cli.CodexCliRunResult>(done => { resolve = done; });
  return { promise, resolve };
}
afterEach(() => { service.invalidate(); vi.restoreAllMocks(); });

it('reads only prompt-input for skills, coalesces the project read and bypasses it on reload', async () => {
  const run = vi.spyOn(cli, 'runCodexCli').mockResolvedValue(report('first'));
  const first = service.getSkills(cwd);
  expect(service.getSkills(cwd)).toBe(first);
  const value = await first;
  expect(value.skills.map(skill => skill.name)).toEqual(['first']);
  expect(await service.getSkills(cwd)).toBe(value);
  expect(run).toHaveBeenCalledExactlyOnceWith(['debug', 'prompt-input'], expect.any(Number), { cwd });
  run.mockResolvedValue(report('after-edit'));
  expect((await service.getSkills(cwd, true)).skills[0]?.name).toBe('after-edit');
  const other = path.resolve('project-b');
  expect(await service.getSkills(other)).not.toBe(value);
  expect(run).toHaveBeenLastCalledWith(['debug', 'prompt-input'], expect.any(Number), { cwd: other });
});

it('returns skills while unrelated CLI probes are pending and keeps the latest skills on full completion', async () => {
  const plugin = deferredProbe();
  const run = vi.spyOn(cli, 'runCodexCli').mockImplementation(async args =>
    args[0] === 'plugin' ? plugin.promise : args[0] === 'debug' ? report('first') : { code: 0, out: '[]' });
  const full = service.refresh(cwd, null);
  expect((await service.getSkills(cwd)).skills[0]?.name).toBe('first');
  run.mockResolvedValue(report('newer'));
  const newer = await service.getSkills(cwd, true);
  plugin.resolve({ code: null, out: '', failure: 'timeout' });
  expect(await full).toMatchObject({ skills: newer.skills, skillsCheckedAt: newer.checkedAt, errors: { plugins: 'timeout' } });
  expect(run.mock.calls.filter(([args]) => args[0] === 'debug')).toHaveLength(2);
});

it('an older read finishing after a skill import cannot repopulate the cache', async () => {
  const slow = deferredProbe();
  vi.spyOn(cli, 'runCodexCli').mockReturnValueOnce(slow.promise).mockResolvedValue(report('imported'));
  const old = service.getSkills(cwd);
  service.invalidate();
  const imported = await service.getSkills(cwd);
  slow.resolve(report('stale'));
  expect((await old).checkedAt).toBeLessThan(imported.checkedAt);
  expect(await service.getSkills(cwd)).toBe(imported);
});
