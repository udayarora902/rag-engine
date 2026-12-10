import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildRequest, formatAnswer } from '../../src/answer.ts';
import { buildPrompt, locateQuote, toMessage } from '../../src/claude-cli.ts';
import type { SearchResult } from '../../src/search.ts';

const passage = (chunkId: number, heading: string, content: string): SearchResult => ({
  chunkId,
  documentId: 'doc-1',
  documentTitle: 'Stream',
  sourceUri: 'upload:stream.md',
  headingPath: ['Stream', heading],
  content,
  page: null,
  score: 0,
  vectorRank: 1,
  keywordRank: 1,
  similarity: 0.5,
});

const passages = [
  passage(21, "Event: 'drain'", "If a call to `stream.write(chunk)` returns `false`, the\n  `'drain'` event will be emitted when it is appropriate to resume writing."),
  passage(22, 'writable.write()', 'While a stream is not draining, calls to `write()` will buffer `chunk`, and return false.'),
];

describe('locateQuote', () => {
  it('returns the passage wording for a quote that differs only in whitespace or case', () => {
    assert.equal(
      locateQuote(passages[0]!.content, "the `'drain'` event will be emitted"),
      "the\n  `'drain'` event will be emitted",
    );
    assert.equal(locateQuote(passages[1]!.content, 'WHILE A STREAM is not draining'), 'While a stream is not draining');
  });

  it('rejects quotes the passage does not contain, and quotes too short to mean anything', () => {
    assert.equal(locateQuote(passages[1]!.content, 'pipeline() handles backpressure for you'), null);
    assert.equal(locateQuote(passages[1]!.content, 'false'), null);
  });
});

describe('buildPrompt', () => {
  it('numbers the passages in order and ends with the question', () => {
    const { prompt, results } = buildPrompt(buildRequest('what if write() returns false?', passages));
    assert.equal(results.length, 2);
    assert.match(prompt, /<passage number="1" title="Stream > Event: 'drain'">/);
    assert.match(prompt, /<passage number="2"/);
    assert.match(prompt, /Question: what if write\(\) returns false\?$/);
  });
});

describe('toMessage', () => {
  it('keeps checked quotes as citations, drops invented ones, and formats like an API answer', () => {
    const { results } = buildPrompt(buildRequest('q', passages));
    const message = toMessage(
      {
        blocks: [
          { text: 'Stop writing and wait for drain', citations: [{ passage: 1, quote: "the 'drain' event" }, { passage: 1, quote: 'when it is appropriate to resume writing' }] },
          { text: '. Writes buffer meanwhile', citations: [{ passage: 2, quote: 'calls to `write()` will buffer `chunk`' }, { passage: 9, quote: 'nonexistent passage text' }] },
          { text: ', and pipeline() handles it', citations: [{ passage: 2, quote: 'pipeline() handles backpressure for you' }] },
          { text: '.', citations: [] },
        ],
      },
      results,
      'claude-opus-5-5',
    );
    const { text, sources } = formatAnswer(message, passages);
    assert.equal(text, 'Stop writing and wait for drain[1]. Writes buffer meanwhile[2], and pipeline() handles it.');
    assert.deepEqual(sources.map((s) => [s.chunkId, s.quotes]), [
      [21, ['when it is appropriate to resume writing']],
      [22, ['calls to `write()` will buffer `chunk`']],
    ]);
  });
});
