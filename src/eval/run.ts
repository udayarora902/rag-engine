import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { answer, type CreateMessage } from '../answer.ts';
import { SEED_URLS } from '../corpus.ts';
import { pool } from '../db.ts';
import { HttpError } from '../errors.ts';
import { passageText, RERANK_CANDIDATES, rerank } from '../rerank.ts';
import { search } from '../search.ts';
import {
  firstRelevantRank,
  HIT_AT,
  matchingLabels,
  MRR_AT,
  regressions,
  summarize,
  summarizeAnswers,
  TOLERANCE,
  type AnswerOutcome,
  type AnswerSummary,
  type Baseline,
  type EvalQuestion,
  type Hit,
  type RetrievalSummary,
} from './metrics.ts';

export const QUESTIONS_FILE = new URL('../../evals/questions.json', import.meta.url);
export const BASELINE_FILE = new URL('../../evals/baseline.json', import.meta.url);
export const RUNS_DIR = new URL('../../evals/runs/', import.meta.url);

/** The commit a saved run measured, so runs can be told apart. Null outside a git checkout. */
function gitCommit(): string | null {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

type Retriever = (question: string, documentIds: string[]) => Promise<Hit[]>;

export const RETRIEVERS: Record<string, Retriever> = {
  keyword: (q, documentIds) => search(q, { mode: 'keyword', limit: MRR_AT, documentIds }),
  vector: (q, documentIds) => search(q, { mode: 'vector', limit: MRR_AT, documentIds }),
  hybrid: (q, documentIds) => search(q, { mode: 'hybrid', limit: MRR_AT, documentIds }),
  // What /v1/answers does: hybrid candidates, reordered by the cross-encoder.
  'hybrid+rerank': async (q, documentIds) => {
    const candidates = await search(q, { mode: 'hybrid', limit: RERANK_CANDIDATES, documentIds });
    return (await rerank(q, candidates, passageText, MRR_AT));
  },
};

export async function loadQuestions(file: URL = QUESTIONS_FILE): Promise<EvalQuestion[]> {
  const { questions } = JSON.parse(await readFile(file, 'utf8')) as { questions: EvalQuestion[] };
  const ids = new Set<string>();
  for (const q of questions) {
    if (ids.has(q.id)) throw new Error(`duplicate question id ${q.id}`);
    ids.add(q.id);
    if (q.split !== 'dev' && q.split !== 'test') throw new Error(`${q.id}: split must be dev or test`);
    if ((q.doc === null) !== (q.relevant.length === 0)) throw new Error(`${q.id}: a question needs both a doc and labels, or neither`);
  }
  return questions;
}

/** The seeded Node.js docs. Evals search only these, so other ingested documents don't move the numbers. */
export async function corpusDocuments(): Promise<string[]> {
  const { rows } = await pool.query<{ id: string }>(
    `select id from documents where source_uri = any($1) and status = 'ready'`,
    [SEED_URLS],
  );
  if (rows.length !== SEED_URLS.length) {
    throw new Error(`found ${rows.length} of the ${SEED_URLS.length} seed documents; run npm run worker and npm run seed -- --wait`);
  }
  return rows.map((r) => r.id);
}

/** Labels that match no chunk in the corpus: a typo, or a parser change renamed the section. */
export async function unmatchedLabels(questions: EvalQuestion[], documentIds: string[]): Promise<string[]> {
  const { rows } = await pool.query<{ document_title: string; heading_path: string[] }>(
    `select distinct d.title as document_title, c.heading_path
     from chunks c join documents d on d.id = c.document_id
     where d.id = any($1)`,
    [documentIds],
  );
  const hits: Hit[] = rows.map((r) => ({ documentTitle: r.document_title, headingPath: r.heading_path }));
  const missing: string[] = [];
  for (const q of questions) {
    for (const label of q.relevant) {
      const one = { ...q, relevant: [label] };
      if (!hits.some((h) => matchingLabels(one, h).length > 0)) missing.push(`${q.id}: ${q.doc} > ${label}`);
    }
  }
  return missing;
}

export interface QuestionResult {
  id: string;
  question: string;
  rank: number | null;
  ms: number;
  top: string;
}

export async function evaluateRetrieval(
  retriever: Retriever,
  questions: EvalQuestion[],
  documentIds: string[],
): Promise<{ summary: RetrievalSummary; results: QuestionResult[] }> {
  const results: QuestionResult[] = [];
  for (const q of questions.filter((x) => x.doc !== null)) {
    const t = performance.now();
    const hits = await retriever(q.question, documentIds);
    const ms = performance.now() - t;
    const top = hits[0] ? `${hits[0].documentTitle} > ${hits[0].headingPath.slice(1).join(' > ')}` : '';
    results.push({ id: q.id, question: q.question, rank: firstRelevantRank(q, hits), ms: Math.round(ms), top });
  }
  return { summary: summarize(results.map((r) => r.rank), results.map((r) => r.ms)), results };
}

export async function evaluateAnswers(
  questions: EvalQuestion[],
  documentIds: string[],
  create?: CreateMessage,
): Promise<{ summary: AnswerSummary; outcomes: AnswerOutcome[] }> {
  const outcomes: AnswerOutcome[] = [];
  for (const q of questions) {
    try {
      const a = await answer(q.question, { documentIds, cache: false }, create);
      outcomes.push({ q, sources: a.sources, usage: a.usage });
    } catch (err) {
      // No key, bad key, or rate limited: every other question would fail the same way.
      if (err instanceof HttpError && (err.status === 503 || err.status === 429)) throw err;
      console.error(`  ${q.id}: ${(err as Error).message}`);
      outcomes.push({ q, sources: null, usage: null });
    }
  }
  return { summary: summarizeAnswers(outcomes), outcomes };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`.padStart(7);

function printRetrieval(rows: Array<[string, RetrievalSummary]>): void {
  console.log(`\n${'retriever'.padEnd(15)}${HIT_AT.map((k) => `hit@${k}`.padStart(8)).join('')}${'MRR@10'.padStart(8)}${'p50'.padStart(8)}${'p95'.padStart(8)}`);
  for (const [name, s] of rows) {
    const hits = HIT_AT.map((k) => ` ${pct(s.hitAt[k] ?? 0)}`).join('');
    console.log(`${name.padEnd(15)}${hits}${s.mrr.toFixed(3).padStart(8)}${`${s.p50Ms}ms`.padStart(8)}${`${s.p95Ms}ms`.padStart(8)}`);
  }
}

const usage = `usage: npm run eval -- [options]
  --split dev|test|all      questions to run (default test; tune on dev, report test)
  --retriever <name>        only this retriever: ${Object.keys(RETRIEVERS).join(', ')}
  --misses                  list questions whose answer is not in the top 5
  --json <file>             write every per-question result to a file
  --check                   fail if a metric dropped more than ${TOLERANCE} below evals/baseline.json
  --write-baseline          save this run (test split) as the new baseline
  --save [--label <text>]   keep this run in evals/runs/, where the web UI compares runs
  --answers                 also answer every question with Claude and score the citations (costs money)`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      split: { type: 'string', default: 'test' },
      retriever: { type: 'string' },
      misses: { type: 'boolean' },
      json: { type: 'string' },
      check: { type: 'boolean' },
      'write-baseline': { type: 'boolean' },
      save: { type: 'boolean' },
      label: { type: 'string' },
      answers: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  const split = values.split;
  if (values.help || !['dev', 'test', 'all'].includes(split) || (values.retriever && !RETRIEVERS[values.retriever])) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  if ((values.check || values['write-baseline']) && (split !== 'test' || values.retriever)) {
    console.error('--check and --write-baseline compare the full test split: drop --split and --retriever');
    process.exitCode = 2;
    return;
  }

  const questions = (await loadQuestions()).filter((q) => split === 'all' || q.split === split);
  const documentIds = await corpusDocuments();
  const missing = await unmatchedLabels(questions, documentIds);
  if (missing.length) {
    console.error(`these labels match no section in the corpus:\n  ${missing.join('\n  ')}`);
    process.exitCode = 1;
    return;
  }
  const answerable = questions.filter((q) => q.doc !== null).length;
  console.log(`${answerable} answerable questions (${split} split) over ${documentIds.length} documents`);

  const names = values.retriever ? [values.retriever] : Object.keys(RETRIEVERS);
  const current: Baseline = {};
  const report: Record<string, unknown> = { split, retrieval: {} };
  for (const name of names) {
    const { summary, results } = await evaluateRetrieval(RETRIEVERS[name]!, questions, documentIds);
    current[name] = summary;
    (report.retrieval as Record<string, unknown>)[name] = { summary, results };
    if (values.misses) {
      const misses = results.filter((r) => r.rank === null || r.rank > 5);
      if (misses.length) console.log(`\n${name} misses (rank, question id, top result):`);
      for (const r of misses) console.log(`  ${String(r.rank ?? '>10').padStart(3)}  ${r.id.padEnd(20)} ${r.top}`);
    }
  }
  printRetrieval(Object.entries(current));

  if (values.answers) {
    console.log(`\nanswering ${questions.length} questions with Claude...`);
    const { summary, outcomes } = await evaluateAnswers(questions, documentIds);
    report.answers = { summary, outcomes: outcomes.map((o) => ({ id: o.q.id, sources: o.sources, usage: o.usage })) };
    console.log(`answered with citations  ${pct(summary.answeredRate)}  of ${summary.answerable} answerable`);
    console.log(`cites a right section    ${pct(summary.groundedRate)}`);
    console.log(`citation precision       ${pct(summary.citationPrecision)}`);
    console.log(`declined unanswerable    ${pct(summary.abstainRate)}  of ${summary.unanswerable}`);
    console.log(`errors ${summary.errors}; tokens in ${summary.inputTokens}, out ${summary.outputTokens}`);
  }

  if (values.json) await writeFile(values.json, `${JSON.stringify(report, null, 2)}\n`);
  if (values.save) {
    const createdAt = new Date().toISOString();
    const file = new URL(`${createdAt.slice(0, 19).replace(/[:T]/g, '-')}-${split}.json`, RUNS_DIR);
    await mkdir(RUNS_DIR, { recursive: true });
    await writeFile(file, `${JSON.stringify({ label: values.label ?? null, createdAt, commit: gitCommit(), ...report }, null, 2)}\n`);
    console.log(`\nsaved ${fileURLToPath(file)}`);
  }
  if (values['write-baseline']) {
    await writeFile(BASELINE_FILE, `${JSON.stringify(current, null, 2)}\n`);
    console.log('\nwrote evals/baseline.json');
  }
  if (values.check) {
    const baseline = JSON.parse(await readFile(BASELINE_FILE, 'utf8')) as Baseline;
    const worse = regressions(baseline, current);
    if (worse.length) {
      console.error(`\nworse than evals/baseline.json:\n  ${worse.join('\n  ')}`);
      process.exitCode = 1;
    } else console.log('\nno metric fell below evals/baseline.json');
  }
}

// Run as a script, not when the tests import it.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
