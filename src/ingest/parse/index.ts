import { collapseWhitespace, normalizeText } from '../normalize.ts';
import { PermanentError, type Block, type Format, type Parsed } from '../types.ts';
import { parseHtml } from './html.ts';
import { parseMarkdown } from './markdown.ts';
import { parsePdf } from './pdf.ts';

const EXTENSIONS: Record<string, Format> = {
  md: 'markdown', markdown: 'markdown', mdx: 'markdown',
  html: 'html', htm: 'html', xhtml: 'html',
  pdf: 'pdf',
  txt: 'text', text: 'text', rst: 'text', csv: 'text', log: 'text',
};

/**
 * Decide how to parse a file from its bytes first (they can't lie), then its
 * declared type, then its extension. Returns null for anything we can't read.
 */
export function detectFormat(bytes: Uint8Array, name = '', contentType = ''): Format | null {
  const head = new TextDecoder().decode(bytes.subarray(0, 1024)).trimStart().toLowerCase();
  if (head.startsWith('%pdf-')) return 'pdf';

  const mime = contentType.split(';')[0]!.trim().toLowerCase();
  const ext = name.toLowerCase().split(/[?#]/)[0]!.match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  if (mime === 'application/pdf' || ext === 'pdf') return null; // claims PDF, isn't one

  if (bytes.subarray(0, 8192).includes(0)) return null; // binary
  if (mime === 'text/html' || mime === 'application/xhtml+xml') return 'html';
  if (mime === 'text/markdown' || mime === 'text/x-markdown') return 'markdown';
  if (EXTENSIONS[ext]) return EXTENSIONS[ext];
  if (head.startsWith('<!doctype html') || head.startsWith('<html')) return 'html';
  if (mime.startsWith('text/') || mime === '' || mime === 'application/octet-stream') return 'text';
  return null;
}

export function parseText(source: string): Parsed {
  const blocks: Block[] = normalizeText(source)
    .split(/\n\s*\n/)
    .map((p) => collapseWhitespace(p))
    .filter(Boolean)
    .map((text) => ({ headingPath: [], text }));
  return { blocks };
}

export async function parseDocument(format: Format, bytes: Uint8Array): Promise<Parsed> {
  if (format === 'pdf') return parsePdf(bytes);
  const text = new TextDecoder('utf-8').decode(bytes);
  switch (format) {
    case 'markdown': return parseMarkdown(text);
    case 'html': return parseHtml(text);
    case 'text': return parseText(text);
    default: throw new PermanentError(`unsupported format: ${format as string}`);
  }
}
