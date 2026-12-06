import { parseHTML } from 'linkedom';
import { collapseWhitespace, normalizeText } from '../normalize.ts';
import type { Block, Parsed } from '../types.ts';

// Page chrome that never belongs in the knowledge base.
const DROP = 'script,style,noscript,template,svg,canvas,iframe,nav,header,footer,aside,form,button,dialog,'
  // Hidden from readers, so hidden from the index. Plus Wikipedia's edit links and [1] markers.
  + '[hidden],[aria-hidden="true"],.mw-editsection,sup.reference';
const HEADINGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'BLOCKQUOTE', 'BODY', 'DD', 'DETAILS', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION',
  'FIGURE', 'HR', 'LI', 'MAIN', 'OL', 'P', 'SECTION', 'SUMMARY', 'TABLE', 'TBODY', 'THEAD', 'TFOOT', 'TR', 'UL',
]);

interface DomNode {
  nodeType: number;
  nodeName: string;
  textContent: string | null;
  childNodes: ArrayLike<DomNode>;
}

export function parseHtml(source: string): Parsed {
  const { document } = parseHTML(normalizeText(source));
  const pageTitle = collapseWhitespace(document.querySelector('title')?.textContent ?? '');
  for (const el of document.querySelectorAll(DROP)) el.remove();

  const root = (document.querySelector('main, article, [role="main"]') ?? document.body ?? document.documentElement) as unknown as DomNode | null;
  const blocks: Block[] = [];
  const path: string[] = [];
  let firstH1: string | undefined;
  let inline = '';

  const flush = () => {
    const text = collapseWhitespace(inline);
    if (text) blocks.push({ headingPath: path.filter(Boolean), text });
    inline = '';
  };

  const walk = (node: DomNode) => {
    if (node.nodeType === 3) {
      inline += node.textContent ?? '';
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.nodeName.toUpperCase();

    if (HEADINGS.has(tag)) {
      flush();
      const level = Number(tag[1]);
      const name = collapseWhitespace(node.textContent ?? '');
      if (!name) return;
      path.length = level - 1;
      path[level - 1] = name;
      if (level === 1 && firstH1 === undefined) firstH1 = name;
      return;
    }
    if (tag === 'PRE') {
      flush();
      const code = (node.textContent ?? '').replace(/^\n+|\s+$/g, '');
      if (code) blocks.push({ headingPath: path.filter(Boolean), text: code, code: true });
      return;
    }
    if (tag === 'BR') {
      inline += '\n';
      return;
    }
    const isBlock = BLOCK_TAGS.has(tag);
    if (isBlock) flush();
    for (const child of Array.from(node.childNodes)) walk(child);
    if (tag === 'TD' || tag === 'TH') inline += ' | ';
    if (isBlock) flush();
  };

  if (root) walk(root);
  flush();
  return { title: firstH1 ?? (pageTitle || undefined), blocks };
}
