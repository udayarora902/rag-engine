import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chunkBlocks } from '../../src/ingest/chunk.ts';
import type { Block } from '../../src/ingest/types.ts';

// One token per word keeps the arithmetic in these tests readable.
const countTokens = (s: string) => s.split(/\s+/).filter(Boolean).length;
const words = (n: number, w = 'word') => Array.from({ length: n }, (_, i) => `${w}${i}`).join(' ');
const opts = { maxTokens: 20, overlapTokens: 6, countTokens };

describe('chunkBlocks', () => {
  it('returns nothing for no blocks', () => {
    assert.deepEqual(chunkBlocks([], opts), []);
  });

  it('packs small blocks of one section into one chunk', () => {
    const blocks: Block[] = [
      { headingPath: ['A'], text: 'one two' },
      { headingPath: ['A'], text: 'three four' },
    ];
    const chunks = chunkBlocks(blocks, opts);
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0]!.content, 'one two\n\nthree four');
    assert.deepEqual(chunks[0]!.headingPath, ['A']);
  });

  it('never mixes two sections in one chunk', () => {
    const chunks = chunkBlocks([
      { headingPath: ['A'], text: 'alpha' },
      { headingPath: ['A', 'B'], text: 'beta' },
      { headingPath: ['C'], text: 'gamma' },
    ], opts);
    assert.deepEqual(chunks.map((c) => [c.headingPath.join('/'), c.content]), [['A', 'alpha'], ['A/B', 'beta'], ['C', 'gamma']]);
  });

  it('keeps every chunk within the budget and loses no text', () => {
    const blocks: Block[] = Array.from({ length: 12 }, (_, i) => ({ headingPath: ['S'], text: `${words(5, `b${i}w`)}.` }));
    const chunks = chunkBlocks(blocks, opts);
    assert.ok(chunks.length > 1);
    for (const c of chunks) assert.ok(c.tokenCount <= opts.maxTokens, `chunk has ${c.tokenCount} tokens`);
    const all = chunks.map((c) => c.content).join(' ');
    for (const b of blocks) assert.ok(all.includes(b.text), `lost "${b.text}"`);
  });

  it('repeats trailing context from the previous chunk', () => {
    const blocks: Block[] = Array.from({ length: 6 }, (_, i) => ({ headingPath: [], text: `${words(5, `p${i}w`)}.` }));
    const [first, second] = chunkBlocks(blocks, opts);
    const lastOfFirst = first!.content.split('\n\n').at(-1)!;
    assert.ok(second!.content.startsWith(lastOfFirst), 'second chunk should begin with the overlap');
  });

  it('splits an oversized paragraph on sentence boundaries', () => {
    const text = Array.from({ length: 8 }, (_, i) => `Sentence ${i} has exactly six words.`).join(' ');
    const chunks = chunkBlocks([{ headingPath: [], text }], opts);
    assert.ok(chunks.length > 1);
    for (const c of chunks) {
      assert.ok(c.tokenCount <= opts.maxTokens);
      assert.match(c.content, /\.$/, 'chunks should end at a sentence boundary');
    }
  });

  it('hard-splits a single sentence longer than the budget', () => {
    const chunks = chunkBlocks([{ headingPath: [], text: words(50) }], opts);
    assert.ok(chunks.length >= 3);
    for (const c of chunks) assert.ok(c.tokenCount <= opts.maxTokens);
  });

  it('cuts an unbreakable token by characters', () => {
    const chars = (s: string) => Math.ceil(s.length / 4);
    const chunks = chunkBlocks([{ headingPath: [], text: 'x'.repeat(400) }], { maxTokens: 20, overlapTokens: 0, countTokens: chars });
    assert.ok(chunks.length >= 5);
    assert.equal(chunks.map((c) => c.content).join('').replace(/\s/g, ''), 'x'.repeat(400));
  });

  it('re-fences each part of an oversized code block', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `line${i} = ${i};`).join('\n');
    const chunks = chunkBlocks([{ headingPath: ['Code'], text: `\`\`\`js\n${lines}\n\`\`\``, code: true }], { ...opts, overlapTokens: 0 });
    assert.ok(chunks.length > 1);
    for (const c of chunks) {
      assert.ok(c.content.startsWith('```js\n'), c.content);
      assert.ok(c.content.endsWith('\n```'), c.content);
      assert.ok(c.tokenCount <= opts.maxTokens);
    }
  });

  it('records the page of the first block in a chunk', () => {
    const chunks = chunkBlocks([
      { headingPath: [], text: 'page one', page: 1 },
      { headingPath: [], text: 'page two', page: 2 },
    ], opts);
    assert.equal(chunks[0]!.page, 1);
  });
});
