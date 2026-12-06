// Every content anchor comes from a source line in the immutable artifact.
// Viewers can use different fonts, viewport widths and scroll offsets.
const lineKey = (index) => 'l-' + (index + 1);

function inline(element, text) {
  // Keep unrecognized Markdown and all embedded HTML inert and readable.
  const tokens = /(\x60[^\x60]+\x60|\*\*[^*]+\*\*)/g;
  for (const part of text.split(tokens)) {
    if (!part) continue;
    const code = part.startsWith('\x60') && part.endsWith('\x60');
    const strong = part.startsWith('**') && part.endsWith('**');
    if (code || strong) {
      const mark = document.createElement(code ? 'code' : 'strong');
      mark.textContent = code ? part.slice(1, -1) : part.slice(2, -2);
      element.append(mark);
    } else element.append(document.createTextNode(part));
  }
}

export function renderMarkdown(root, markdown) {
  const fragment = document.createDocumentFragment();
  const anchors = new Map();
  let section = '';
  let fence = null;
  let list = null;
  const lines = markdown.split(/\r\n|\r|\n/);

  function mark(element, index, label = section, line = index + 1) {
    const key = lineKey(index);
    element.dataset.anchor = key;
    anchors.set(key, { element, line, label });
    return element;
  }

  for (const [index, source] of lines.entries()) {
    if (index === 0 && source === '<!-- vibisual-review: evidence-only -->') continue;
    const fenceLine = /^\s{0,3}(\x60{3,}|~{3,})(.*)$/.exec(source);
    if (fence) {
      if (fenceLine && fenceLine[1][0] === fence.char && fenceLine[1].length >= fence.length && !fenceLine[2].trim()) {
        fence = null;
      } else {
        let fileLine;
        if (fence.diff) {
          if (source.startsWith('diff --git ')) { fence.hunk = null; fence.file = ''; }
          const range = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(source);
          if (range) {
            fence.hunk = { before: Number(range[1]), after: Number(range[2]) };
            fileLine = fence.hunk.after || fence.hunk.before;
          } else if (fence.hunk) {
            if (source.startsWith('-')) fileLine = fence.hunk.before++;
            else if (source.startsWith('+')) fileLine = fence.hunk.after++;
            else if (source.startsWith(' ')) { fence.hunk.before++; fileLine = fence.hunk.after++; }
          } else {
            const file = /^(?:--- a\/|\+\+\+ b\/)([^\t]+)|^diff --git a\/.* b\/(.+)$/.exec(source);
            if (file) fence.file = (file[1] || file[2]).slice(0, 150);
          }
        }
        const row = mark(document.createElement('span'), index, fence.file || section, fileLine);
        row.className = 'code-row';
        if (fence.diff) {
          if (source.startsWith('+')) row.classList.add('add');
          else if (source.startsWith('-')) row.classList.add('remove');
          else if (source.startsWith('@@')) row.classList.add('hunk');
        }
        const text = document.createElement('span');
        text.className = 'code-text';
        text.textContent = source || '\u00a0';
        row.append(text);
        fence.code.append(row);
      }
      continue;
    }
    if (fenceLine) {
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      pre.append(code);
      fragment.append(pre);
      fence = { code, char: fenceLine[1][0], length: fenceLine[1].length, diff: /^(?:diff|patch)\s*$/i.test(fenceLine[2].trim()) };
      list = null;
      continue;
    }
    const item = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(source);
    if (item) {
      const tag = item[2] ? 'ol' : 'ul';
      if (list?.localName !== tag) {
        list = document.createElement(tag);
        if (tag === 'ol') list.start = Number(item[2]);
        fragment.append(list);
      }
      const li = mark(document.createElement('li'), index);
      inline(li, item[3]);
      list.append(li);
      continue;
    }
    list = null;
    if (!source.trim()) continue;
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(source)) {
      fragment.append(document.createElement('hr'));
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(source);
    const quote = /^>\s?(.*)$/.exec(source);
    const tag = heading ? 'h' + Math.min(heading[1].length + 1, 6) : quote ? 'blockquote' : 'p';
    if (heading) section = heading[2].replace(/[\x60*]/g, '').slice(0, 100);
    const element = mark(document.createElement(tag), index);
    inline(element, heading?.[2] ?? quote?.[1] ?? source);
    fragment.append(element);
  }
  root.replaceChildren(fragment);
  return anchors;
}
