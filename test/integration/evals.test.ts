import Anthropic from '@anthropic-ai/sdk';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { pool } from '../../src/db.ts';
import { warmUp } from '../../src/embed.ts';
import { HttpError } from '../../src/errors.ts';
import type { EvalQuestion } from '../../src/eval/metrics.ts';
import { evaluateAnswers, evaluateRetrieval, loadQuestions, RETRIEVERS, unmatchedLabels } from '../../src/eval/run.ts';
import { ingestBytes } from '../../src/ingest/sources.ts';
import { warmUpReranker } from '../../src/rerank.ts';
import { processNext } from '../../src/worker.ts';
import { fakeClaude, message } from '../support/fake-claude.ts';
import { resetDatabase } from './helpers.ts';

const fixture = (name: string) => readFile(new URL(`../fixtures/${name}`, import.meta.url));
let docs: string[];

const questions: EvalQuestion[] = [
  { id: 'backpressure', split: 'test', question: 'what should I do when write() returns false?', doc: 'Streams', relevant: ['Backpressure'] },
  { id: 'mkdir', split: 'test', question: 'create nested directories', doc: 'File system', relevant: ['fs.mkdir('] },
  { id: 'none', split: 'test', question: 'how do I configure webpack aliases', doc: null, relevant: [] },
];

before(async () => {
  await Promise.all([warmUp(), warmUpReranker()]);
  await resetDatabase();
  docs = [
    (await ingestBytes(await fixture('fs.md'), 'fs.md')).document.id,
    (await ingestBytes(await fixture('streams.md'), 'streams.md')).document.id,
  ];
  while (await processNext());
});
after(() => pool.end());

describe('evals', () => {
  it('ship a well-formed question set', async () => {
    const all = await loadQuestions();
    assert.ok(all.length >= 50);
    assert.ok(all.some((q) => q.split === 'dev') && all.some((q) => q.split === 'test'));
    assert.ok(all.some((q) => q.doc === null), 'some questions have no answer in the corpus');
  });

  it('flag labels that match no section', async () => {
    assert.deepEqual(await unmatchedLabels(questions, docs), []);
    const typo = { ...questions[1]!, relevant: ['fs.mkdri('] };
    assert.deepEqual(await unmatchedLabels([typo], docs), ['mkdir: File system > fs.mkdri(']);
  });

  it('rank retrieval results for answerable questions only', async () => {
    for (const name of ['hybrid', 'hybrid+rerank']) {
      const { summary, results } = await evaluateRetrieval(RETRIEVERS[name]!, questions, docs);
      assert.deepEqual(results.map((r) => r.id), ['backpressure', 'mkdir'], name);
      assert.equal(summary.questions, 2);
      assert.equal(summary.hitAt[5], 1, `${name} finds both sections in the top 5`);
    }
  });

  it('score citations and declining, and keep going after one failed answer', async () => {
    let call = 0;
    const claude = fakeClaude((params) => {
      call += 1;
      if (call === 2) throw new Anthropic.APIConnectionError({ message: 'reset' });
      const [first] = params.messages[0]!.content as Array<{ source: string }>;
      // Cite the top passage, except for the webpack question, which it declines.
      return call === 3 ? message([{ text: 'The documents do not cover this.' }]) : message([{ text: 'Yes.', cite: [{ source: first!.source }] }]);
    });
    const { summary } = await evaluateAnswers(questions, docs, claude.create);
    assert.equal(claude.calls.length, 3);
    assert.deepEqual(
      { ...summary },
      {
        answerable: 1,
        answeredRate: 1,
        groundedRate: 1,
        citationPrecision: 1,
        unanswerable: 1,
        abstainRate: 1,
        errors: 1,
        inputTokens: 200,
        outputTokens: 40,
      },
    );
  });

  it('stop at the first answer that fails for want of a key', async () => {
    const claude = fakeClaude(() => {
      throw new Anthropic.AuthenticationError(401, undefined, 'bad key', new Headers());
    });
    await assert.rejects(evaluateAnswers(questions, docs, claude.create), (err) => err instanceof HttpError && err.status === 503);
    assert.equal(claude.calls.length, 1);
  });
});
