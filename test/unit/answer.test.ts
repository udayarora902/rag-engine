import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildRequest, formatAnswer } from '../../src/answer.ts';
import { questionKey, scopeKey } from '../../src/cache.ts';
import type { SearchResult } from '../../src/search.ts';
import { message } from '../support/fake-claude.ts';

const passage = (chunkId: number, heading: string): SearchResult => ({
  chunkId,
  documentId: 'doc-1',
  documentTitle: 'Streams',
  sourceUri: 'upload:streams.md',
  headingPath: ['Streams', heading],
  content: `${heading} text`,
  page: null,
  score: 0,
  vectorRank: 1,
  keywordRank: 1,
  similarity: 0.5,
});
const passages = [passage(11, 'Buffering'), passage(12, 'Backpressure'), passage(13, 'Piping')];

describe('formatAnswer', () => {
  it('puts markers on their own line after a closing code fence, so the fence still closes', () => {
    const { text } = formatAnswer(message([
      { text: 'Like this:\n\n```js\nwriter.once("drain", write);\n```', cite: [{ source: 'chunk:12' }] },
      { text: '\n\nDone.' },
    ]), passages);
    assert.equal(text, 'Like this:\n\n```js\nwriter.once("drain", write);\n```\n[1]\n\nDone.');
  });

  it('numbers sources in order of first citation and puts markers before trailing space', () => {
    const { text, sources } = formatAnswer(message([
      { text: 'Writes are buffered ', cite: [{ source: 'chunk:12', text: 'buffered' }] },
      { text: 'until the high water mark. ', cite: [{ source: 'chunk:11' }, { source: 'chunk:12', text: 'buffered' }] },
      { text: 'Then wait for drain.' },
    ]), passages);
    assert.equal(text, 'Writes are buffered[1] until the high water mark.[2][1] Then wait for drain.');
    assert.deepEqual(sources.map((s) => [s.n, s.chunkId]), [[1, 12], [2, 11]]);
    assert.deepEqual(sources[0]!.quotes, ['buffered'], 'the same quote is listed once');
    assert.deepEqual(sources[0]!.headingPath, ['Streams', 'Backpressure']);
  });

  it('ignores citations to chunks it did not send, and non-text blocks', () => {
    const msg = message([{ text: 'Answer.', cite: [{ source: 'chunk:999' }] }]);
    (msg.content as unknown[]).unshift({ type: 'thinking', thinking: '', signature: 's' });
    const { text, sources } = formatAnswer(msg, passages);
    assert.equal(text, 'Answer.');
    assert.equal(sources.length, 0);
  });
});

describe('buildRequest', () => {
  it('sends each passage as a citable search result tagged with its chunk id, then the question', () => {
    const req = buildRequest('what is backpressure?', passages, 'claude-opus-5-5', 'medium');
    assert.equal(req.model, 'claude-opus-5-5');
    assert.deepEqual(req.output_config, { effort: 'medium' });
    assert.equal(req.fallbacks, 'default');
    const content = req.messages[0]!.content as unknown as Array<Record<string, unknown>>;
    assert.equal(content.length, 4);
    assert.deepEqual(content[1], {
      type: 'search_result',
      source: 'chunk:12',
      title: 'Streams > Backpressure',
      content: [{ type: 'text', text: 'Backpressure text' }],
      citations: { enabled: true },
    });
    assert.deepEqual(content[3], { type: 'text', text: 'what is backpressure?' });
  });
});

describe('cache keys', () => {
  it('treats case, spacing and trailing punctuation as the same question', () => {
    assert.equal(questionKey('  How do I  read a file?? '), 'how do i read a file');
    assert.equal(questionKey('How do I read a file.'), questionKey('how do i read a file'));
    assert.notEqual(questionKey('read a file'), questionKey('read a dir'));
  });

  it('scopes by the set of documents, regardless of order or repeats', () => {
    assert.equal(scopeKey(), '');
    assert.equal(scopeKey([]), '');
    assert.equal(scopeKey(['b', 'a', 'b']), scopeKey(['a', 'b']));
  });
});
