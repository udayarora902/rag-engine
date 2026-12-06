import type { Block } from './types.ts';

export interface Chunk {
  headingPath: string[];
  content: string;
  tokenCount: number;
  page?: number;
}

export interface ChunkOptions {
  /** Token budget for a chunk's content. Headings are added on top at embed time. */
  maxTokens: number;
  /** How much trailing context from the previous chunk to repeat, within a section. */
  overlapTokens: number;
  countTokens: (text: string) => number;
}

interface Piece {
  text: string;
  tokens: number;
  page?: number;
  /** Separator to put before this piece when it follows another one. */
  joiner: string;
}

const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });

/** Greedily pack `parts` into groups that stay under `max` tokens. */
function pack(parts: string[], max: number, count: (s: string) => number, sep: string): string[] {
  const out: string[] = [];
  let current = '';
  for (const part of parts) {
    const candidate = current ? current + sep + part : part;
    if (current && count(candidate) > max) {
      out.push(current);
      current = part;
    } else {
      current = candidate;
    }
  }
  if (current) out.push(current);
  return out;
}

/** Split one oversized block into pieces that fit, preferring natural breaks. */
function splitBlock(block: Block, opts: ChunkOptions): Piece[] {
  const { maxTokens: max, countTokens: count } = opts;
  const piece = (text: string, joiner: string): Piece => ({ text, tokens: count(text), page: block.page, joiner });

  if (block.code) {
    // Split by lines and re-fence every part so each one stays valid Markdown.
    const lines = block.text.split('\n');
    const open = /^\s*(`{3,}|~{3,})/.exec(lines[0] ?? '');
    const fence = open?.[1];
    const body = fence ? lines.slice(1, lines.at(-1)?.trim().startsWith(fence) ? -1 : undefined) : lines;
    const wrap = (s: string) => (fence ? `${lines[0]}\n${s}\n${fence}` : s);
    const budget = max - (fence ? count(wrap('')) : 0);
    return pack(body, budget, count, '\n')
      .flatMap((group) => (count(group) > budget ? hardSplit(group, budget, count) : [group]))
      .map((group) => piece(wrap(group), '\n\n'));
  }

  const parts = Array.from(sentences.segment(block.text), (s) => s.segment.trim()).filter(Boolean);
  return pack(parts, max, count, ' ')
    .flatMap((group) => (count(group) > max ? hardSplit(group, max, count) : [group]))
    .map((group, i) => piece(group, i === 0 ? '\n\n' : ' '));
}

/** Last resort for a single sentence or line longer than the budget: split on words. */
function hardSplit(text: string, max: number, count: (s: string) => number): string[] {
  const words = text.split(/(\s+)/).filter((w) => w.trim());
  const out = pack(words, max, count, ' ');
  // A single "word" longer than the budget (minified code, base64) gets cut by characters.
  return out.flatMap((part) => {
    if (count(part) <= max) return [part];
    const size = Math.max(1, Math.floor(part.length * (max / count(part))));
    const slices: string[] = [];
    for (let i = 0; i < part.length; i += size) slices.push(part.slice(i, i + size));
    return slices;
  });
}

/**
 * Turn blocks into chunks that never cross a heading boundary, fill up to
 * `maxTokens`, and repeat a little of the previous chunk for context.
 */
export function chunkBlocks(blocks: Block[], opts: ChunkOptions): Chunk[] {
  const chunks: Chunk[] = [];
  let i = 0;

  while (i < blocks.length) {
    // A section is a run of blocks under the same heading path.
    const key = blocks[i]!.headingPath.join('\u0000');
    const section: Block[] = [];
    while (i < blocks.length && blocks[i]!.headingPath.join('\u0000') === key) section.push(blocks[i++]!);
    const headingPath = section[0]!.headingPath;

    const pieces = section.flatMap((block) => {
      const tokens = opts.countTokens(block.text);
      return tokens <= opts.maxTokens ? [{ text: block.text, tokens, page: block.page, joiner: '\n\n' }] : splitBlock(block, opts);
    });

    let current: Piece[] = [];
    let currentTokens = 0;
    const emit = () => {
      if (!current.length) return;
      const content = current.map((p, k) => (k === 0 ? p.text : p.joiner + p.text)).join('');
      chunks.push({ headingPath, content, tokenCount: opts.countTokens(content), page: current[0]!.page });
    };

    for (const piece of pieces) {
      if (current.length && currentTokens + piece.tokens > opts.maxTokens) {
        emit();
        // Carry trailing pieces forward as overlap, as long as they leave room.
        const carried: Piece[] = [];
        let carriedTokens = 0;
        for (let k = current.length - 1; k >= 0; k--) {
          const p = current[k]!;
          if (carriedTokens + p.tokens > opts.overlapTokens) break;
          carried.unshift(p);
          carriedTokens += p.tokens;
        }
        if (carriedTokens + piece.tokens > opts.maxTokens) {
          carried.length = 0;
          carriedTokens = 0;
        }
        current = carried;
        currentTokens = carriedTokens;
      }
      current.push(piece);
      currentTokens += piece.tokens;
    }
    emit();
  }
  return chunks;
}
