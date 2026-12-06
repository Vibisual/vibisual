import { beforeEach, describe, expect, it, vi } from 'vitest';
import { publishTeamReview } from './teamReviewPublisher.js';

const { execFile, resolveBinary } = vi.hoisted(() => ({ execFile: vi.fn(), resolveBinary: vi.fn() }));
vi.mock('./binLocator.js', () => ({ resolveBinary }));
vi.mock('node:child_process', async original => ({ ...await original<typeof import('node:child_process')>(), execFile }));

const input = { repository: 'org/repo', summary: 'A specific review preview\n' };

describe('GitHub CLI review transport', () => {
  beforeEach(() => { execFile.mockReset(); resolveBinary.mockReset(); });

  it('reports missing gh without spawning a process', async () => {
    resolveBinary.mockReturnValue(null);
    expect(await publishTeamReview(input)).toEqual({ ok: false, error: 'gh-unavailable' });
    expect(resolveBinary).toHaveBeenCalledWith('gh');
    expect(execFile).not.toHaveBeenCalled();
  });

  it('pins the host, writes the preview to stdin and removes private error output', async () => {
    resolveBinary.mockReturnValue('path-to-gh');
    const posted: string[] = [];
    const base = '1'.repeat(40);
    execFile.mockImplementation((binary, args: string[], options, done: (error: Error | null, stdout: string, stderr: string) => void) => {
      expect(binary).toBe('path-to-gh');
      expect(args.slice(0, 4)).toEqual(['api', '--hostname', 'github.com', '--method']);
      expect(options.windowsHide).toBe(true);
      expect(options.shell).toBeUndefined();
      expect(options.env.GH_PROMPT_DISABLED).toBe('1');
      expect(args.join(' ')).not.toContain(input.summary);
      const endpoint = args[5]!;
      return {
        stdin: {
          on() {},
          end(data?: string) {
            if (args[4] === 'POST') {
              expect(args.slice(6)).toEqual(['--input', '-']);
              posted.push(JSON.parse(data!).tree[0].content);
              done(new Error('auth details'), '', 'private diagnostics (HTTP 403)');
              return;
            }
            let json: unknown;
            if (endpoint === 'repos/org/repo') json = { id: 7, full_name: 'org/repo', default_branch: 'main', private: true, visibility: 'private' };
            else if (endpoint.includes('/pulls?')) json = [];
            else if (endpoint.includes('/git/ref/heads/vibisual/')) {
              done(new Error('not found'), '', 'gh: Not Found (HTTP 404)');
              return;
            } else if (endpoint.endsWith('/git/ref/heads/main')) json = { ref: 'refs/heads/main', object: { type: 'commit', sha: base } };
            else if (endpoint.endsWith('/git/commits/' + base)) json = { tree: { sha: base } };
            else throw new Error('Unexpected endpoint: ' + endpoint);
            done(null, JSON.stringify(json), '');
          },
        },
      };
    });
    expect(await publishTeamReview(input)).toEqual({ ok: false, error: 'publish-failed' });
    expect(posted).toEqual([input.summary]);
  });
});
