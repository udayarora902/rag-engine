import { extractText, getDocumentProxy, getMeta } from 'unpdf';
import { collapseWhitespace, normalizeText } from '../normalize.ts';
import { PermanentError, type Block, type Parsed } from '../types.ts';

export async function parsePdf(bytes: Uint8Array): Promise<Parsed> {
  let pdf;
  try {
    // pdf.js may detach the buffer it is given, so hand it a copy.
    pdf = await getDocumentProxy(new Uint8Array(bytes));
  } catch (err) {
    throw new PermanentError(`could not open PDF: ${(err as Error).message}`);
  }
  try {
    const { text: pages } = await extractText(pdf, { mergePages: false });
    const meta = await getMeta(pdf).catch(() => undefined);
    const info = meta?.info as { Title?: unknown } | undefined;
    const title = typeof info?.Title === 'string' && info.Title.trim() ? info.Title.trim() : undefined;

    const blocks: Block[] = [];
    pages.forEach((pageText, i) => {
      const text = normalizeText(pageText).replace(/(\w)-\n(\w)/g, '$1$2');
      for (const para of text.split(/\n\s*\n/)) {
        const body = collapseWhitespace(para.replace(/\n/g, ' '));
        if (body) blocks.push({ headingPath: [], text: body, page: i + 1 });
      }
    });
    return { title, blocks };
  } finally {
    // Frees pdf.js worker memory; missing from unpdf's bundled types.
    await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.();
  }
}
