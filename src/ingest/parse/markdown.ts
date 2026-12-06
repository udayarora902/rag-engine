import { collapseWhitespace, normalizeText } from '../normalize.ts';
import type { Block, Parsed } from '../types.ts';

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
// `[label]: https://...` reference definitions carry no prose.
const LINK_DEFINITION = /^ {0,3}\[[^\]]+\]:\s*\S+/;

/** Keep the readable part of inline Markdown: link text, image alt text. */
export function stripInline(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '');
}

function cleanHeading(text: string): string {
  return collapseWhitespace(stripInline(text).replace(/[`*_]/g, ''));
}

export function parseMarkdown(source: string): Parsed {
  let text = normalizeText(source);
  // YAML front matter
  text = text.replace(/^---\n[\s\S]*?\n---\n/, '');

  const blocks: Block[] = [];
  const path: string[] = [];
  let title: string | undefined;
  let paragraph: string[] = [];
  let fence: { marker: string; lines: string[] } | null = null;
  let inComment = false;

  const headingPath = () => path.filter(Boolean);
  const flush = () => {
    const body = collapseWhitespace(stripInline(paragraph.join('\n')));
    if (body) blocks.push({ headingPath: headingPath(), text: body });
    paragraph = [];
  };

  for (const rawLine of text.split('\n')) {
    if (fence) {
      fence.lines.push(rawLine);
      const close = rawLine.match(FENCE);
      if (close?.[1] && close[1][0] === fence.marker[0] && close[1].length >= fence.marker.length
        && rawLine.trim() === close[1]) {
        const code = fence.lines.join('\n').trimEnd();
        // Skip fences with nothing between the markers.
        if (fence.lines.length > 2) blocks.push({ headingPath: headingPath(), text: code, code: true });
        fence = null;
      }
      continue;
    }

    let line = rawLine;
    if (inComment) {
      const end = line.indexOf('-->');
      if (end === -1) continue;
      inComment = false;
      line = line.slice(end + 3);
    }
    line = line.replace(/<!--[\s\S]*?-->/g, '');
    const open = line.indexOf('<!--');
    if (open !== -1) {
      inComment = true;
      line = line.slice(0, open);
    }

    const fenceOpen = line.match(FENCE);
    if (fenceOpen?.[1]) {
      flush();
      fence = { marker: fenceOpen[1], lines: [line] };
      continue;
    }

    const heading = line.match(HEADING);
    if (heading?.[1]) {
      flush();
      const level = heading[1].length;
      const name = cleanHeading(heading[2] ?? '');
      if (!name) continue;
      path.length = level - 1;
      path[level - 1] = name;
      if (level === 1 && title === undefined) title = name;
      continue;
    }

    if (LINK_DEFINITION.test(line)) continue;
    if (line.trim() === '') {
      flush();
      continue;
    }
    paragraph.push(line);
  }

  // An unclosed fence still holds code worth keeping.
  if (fence && fence.lines.length > 1) {
    blocks.push({ headingPath: headingPath(), text: fence.lines.join('\n').trimEnd(), code: true });
  }
  flush();
  return { title, blocks };
}
