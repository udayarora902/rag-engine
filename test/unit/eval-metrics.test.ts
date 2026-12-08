import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  firstRelevantRank,
  matchingLabels,
  normalizeHeading,
  percentile,
  regressions,
  summarize,
  summarizeAnswers,
  type Baseline,
  type EvalQuestion,
  type Hit,
} from '../../src/eval/metrics.ts';

const q: EvalQuestion = {
  id: 'cp-exec',
  split: 'dev',
  question: 'run a shell command',
  doc: 'Child process',
  relevant: ['child_process.exec(', 'Shell requirements'],
};
const hit = (documentTitle: string, ...headings: string[]): Hit => ({ documentTitle, headingPath: [documentTitle, ...headings] });

describe('eval labels', () => {
  it('ignore case, spacing and Markdown punctuation', () => {
    assert.equal(normalizeHeading('`child_process.exec(command[, options])`'), 'childprocess.exec(command,options)');
    assert.deepEqual(matchingLabels(q, hit('Child process', 'Async', 'childprocess.exec(command, options)')), ['child_process.exec(']);
  });

  it('match a heading prefix at any depth, in the right document only', () => {
    assert.deepEqual(matchingLabels(q, hit('Child process', 'Shell requirements', 'Notes')), ['Shell requirements']);
    assert.deepEqual(matchingLabels(q, hit('Child process', 'child_process.execFile(file)')), []);
    assert.deepEqual(matchingLabels(q, hit('Process', 'child_process.exec(')), []);
  });

  it('never match an unanswerable question', () => {
    assert.deepEqual(matchingLabels({ ...q, doc: null, relevant: [] }, hit('Child process', 'Shell requirements')), []);
  });

  it('rank the first relevant result from 1', () => {
    const hits = [hit('Child process', 'Event: exit'), hit('Child process', 'Shell requirements')];
    assert.equal(firstRelevantRank(q, hits), 2);
    assert.equal(firstRelevantRank(q, hits.slice(0, 1)), null);
  });
});

describe('summaries', () => {
  it('compute hit@k, MRR@10 and latency percentiles', () => {
    const s = summarize([1, 2, 6, null, 11], [5, 1, 3, 2, 4]);
    assert.equal(s.questions, 5);
    assert.deepEqual(s.hitAt, { 1: 0.2, 3: 0.4, 5: 0.4, 8: 0.6 });
    // 1 + 1/2 + 1/6; rank 11 is outside the top 10
    assert.equal(s.mrr, 0.333);
    assert.equal(s.p50Ms, 3);
    assert.equal(s.p95Ms, 5);
    assert.equal(percentile([], 50), 0);
  });

  it('score answers: grounded, precise, and declining what the corpus lacks', () => {
    const none = { ...q, id: 'none', doc: null, relevant: [] };
    const s = summarizeAnswers([
      { q, sources: [hit('Child process', 'Shell requirements'), hit('Process', 'process.env')], usage: { inputTokens: 100, outputTokens: 10 } },
      { q, sources: [], usage: { inputTokens: 50, outputTokens: 5 } },
      { q: none, sources: [], usage: { inputTokens: 40, outputTokens: 4 } },
      { q: none, sources: [hit('Process', 'process.env')], usage: null },
      { q, sources: null, usage: null },
    ]);
    assert.deepEqual(s, {
      answerable: 2,
      answeredRate: 0.5,
      groundedRate: 0.5,
      citationPrecision: 0.5,
      unanswerable: 2,
      abstainRate: 0.5,
      errors: 1,
      inputTokens: 190,
      outputTokens: 19,
    });
  });
});

describe('baseline check', () => {
  const summary = (hit1: number, mrr: number) => ({ questions: 10, hitAt: { 1: hit1, 3: 0.8, 5: 0.9, 8: 0.9 }, mrr, p50Ms: 10, p95Ms: 20 });
  const base: Baseline = { hybrid: summary(0.6, 0.7) };

  it('allows noise within the tolerance and ignores latency', () => {
    assert.deepEqual(regressions(base, { hybrid: { ...summary(0.59, 0.69), p95Ms: 999 } }), []);
  });

  it('reports each metric that fell further', () => {
    assert.deepEqual(regressions(base, { hybrid: summary(0.5, 0.65) }), ['hybrid hit@1: 0.6 -> 0.5', 'hybrid mrr: 0.7 -> 0.65']);
  });
});
