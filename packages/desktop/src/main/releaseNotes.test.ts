import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MAX_NOTES_CHARS, htmlToMarkdown, toReleaseNotesMarkdown } from './releaseNotes';

/** §4 [바뀐 점] — 밖에서 온 글을 태그 없이 옮기는가, 그리고 우리가 적는 릴리스 노트에서 "What changed" 절만 남기는가. */

const REPO = path.resolve(__dirname, '../../../..');

/** GitHub 릴리스 피드가 실제로 주는 모양(앞에 다운로드 안내, 뒤에 이력 링크). */
const GITHUB_HTML = `<h2>Download</h2>
<p>Find your operating system — that row has the only file you need.</p>
<table><thead><tr><th>Your machine</th><th>Download</th></tr></thead><tbody><tr><td><strong>Windows</strong></td><td><a href="https://example.com/setup.exe"><code>setup.exe</code></a></td></tr></tbody></table>
<div class="highlight"><pre>curl -fsSL https://example.com/install.sh <span>|</span> sh</pre></div>
<hr>
<h2>What changed in 0.2.9</h2>
<h3>Added</h3>
<ul>
<li><strong>Paste compaction.</strong> Long text pasted into the input drops noise &amp; shows &quot;Use original&quot;.</li>
<li>Codex subagents are turned off through <code>agents.enabled</code>
<ul>
<li>on newer versions</li>
</ul>
</li>
</ul>
<h3>Fixed</h3>
<p>See <a href="https://example.com/x">the guide</a>.</p>
<p><strong>Full history:</strong> <a href="https://example.com/CHANGELOG.md">CHANGELOG.md</a></p>`;

describe('릴리스 노트에서 바뀐 점만 남긴다', () => {
  it('다운로드 안내와 이력 링크를 걷고 제목·목록·굵게·코드를 옮긴다', () => {
    expect(toReleaseNotesMarkdown(GITHUB_HTML)).toBe([
      '### Added',
      '',
      '- **Paste compaction.** Long text pasted into the input drops noise & shows "Use original".',
      '- Codex subagents are turned off through `agents.enabled`',
      '  - on newer versions',
      '',
      '### Fixed',
      '',
      'See the guide.',
    ].join('\n'));
  });

  it('그 절이 없는 노트는 전부 보인다', () => {
    expect(toReleaseNotesMarkdown('<p>Small fixes.</p>')).toBe('Small fixes.');
    expect(toReleaseNotesMarkdown('## Notes\n\n- one')).toBe('## Notes\n\n- one');
  });

  it('우리 릴리스 본문 생성기가 적는 글에서도 같은 절을 찾는다 — 제목을 바꾸면 여기서 걸린다', async () => {
    const script = pathToFileURL(path.join(REPO, '.github/scripts/release-notes.mjs')).href;
    const { renderNotes } = (await import(/* @vite-ignore */ script)) as {
      renderNotes: (input: { version: string; assets: unknown[]; changelog: string }) => string;
    };
    const body = renderNotes({ version: '9.9.9', assets: [], changelog: '### Added\n\n- **New thing.** It works.' });
    expect(body).toContain('## Download');
    expect(toReleaseNotesMarkdown(body)).toBe('### Added\n\n- **New thing.** It works.');
  });
});

describe('밖에서 온 글을 그대로 넘기지 않는다', () => {
  it('스크립트·그림·링크 주소·주석은 버리고 글자만 남긴다', () => {
    const out = toReleaseNotesMarkdown(
      '<p>Hi<script>alert(1)</script><!-- note --><img src="https://evil.example/x.png" onerror="alert(1)"> <a href="javascript:alert(1)">click</a></p><iframe src="https://evil.example"></iframe>',
    );
    expect(out).toBe('Hi click');
  });

  it('글자로 적힌 태그와 서식 기호는 글자로 남는다', () => {
    expect(htmlToMarkdown('<p>&lt;b&gt; *a* [x](y) snake_case _z_ `q`</p>'))
      .toBe('\\<b\\> \\*a\\* \\[x\\](y) snake_case \\_z\\_ \\`q\\`');
    expect(htmlToMarkdown('<p># not a title</p><p>1. not a list</p><p>- nor this</p>'))
      .toBe('\\# not a title\n\n1\\. not a list\n\n\\- nor this');
  });

  it('짝이 어긋나거나 닫지 않은 태그도 견딘다', () => {
    expect(htmlToMarkdown('<ul><li><strong>open<li>next</ul></strong></em>')).toBe('- **open**\n- next');
    expect(htmlToMarkdown('<p>tail <b')).toBe('tail');
    expect(htmlToMarkdown('<pre>a\n```\nb</pre>')).toBe('````\na\n```\nb\n````');
  });

  it('서식 표시 안쪽의 빈칸은 밖으로 나간다', () => {
    expect(htmlToMarkdown('<p><strong>Name </strong>text <em></em>end</p>')).toBe('**Name** text end');
  });

  it('잘못된 문자 번호는 버린다', () => {
    expect(htmlToMarkdown('<p>a&#0;b&#xD800;c&#x110000;d&#39;e&unknown;</p>')).toBe("abcd'e\\&unknown;");
  });
});

describe('크기와 빈 값', () => {
  it('글이 없거나 글자가 아니면 없는 것이다', () => {
    for (const raw of [undefined, null, '', '   ', [], '<p></p>', '<script>x</script>']) {
      expect(toReleaseNotesMarkdown(raw), String(raw)).toBeUndefined();
    }
  });

  it('길면 줄 끝에서 자르고 잘렸음을 남긴다', () => {
    const out = toReleaseNotesMarkdown(`<ul>${'<li>line of text</li>\n'.repeat(5_000)}</ul>`)!;
    expect(out.length).toBeLessThanOrEqual(MAX_NOTES_CHARS + 3);
    expect(out.endsWith('- line of text\n\n…')).toBe(true);
  });

  it('닫지 않은 태그만 잔뜩 와도 금방 끝난다', () => {
    const started = performance.now();
    for (const piece of ['<b>', '<ul><li>', '<!--', '<', '<pre>`', '&#']) toReleaseNotesMarkdown(`<p>${piece.repeat(60_000)}`);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
