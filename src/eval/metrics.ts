export interface EvalQuestion {
  id: string;
  split: 'dev' | 'test';
  question: string;
  /** Title of the document that answers it, or null when nothing in the corpus does. */
  doc: string | null;
  /** Headings of the sections that answer it. Any one of them is enough. */
  relevant: string[];
}

export interface Hit {
  documentTitle: string;
  headingPath: string[];
}

/**
 * Headings are compared without case, spacing or Markdown punctuation, so a
 * label survives small parser changes: `child_process.exec(command[, options])`
 * and `childprocess.exec(command, options)` compare equal.
 */
export function normalizeHeading(text: string): string {
  return text.toLowerCase().replace(/[\s`*_[\]]/g, '');
}

/** The question's labels this result matches: same document, a heading that starts with the label. */
export function matchingLabels(q: EvalQuestion, hit: Hit): string[] {
  if (q.doc === null || hit.documentTitle !== q.doc) return [];
  const headings = hit.headingPath.map(normalizeHeading);
  return q.relevant.filter((label) => {
    const l = normalizeHeading(label);
    return headings.some((h) => h.startsWith(l));
  });
}

/** 1-based rank of the first relevant result, or null if none is relevant. */
export function firstRelevantRank(q: EvalQuestion, hits: Hit[]): number | null {
  const i = hits.findIndex((h) => matchingLabels(q, h).length > 0);
  return i < 0 ? null : i + 1;
}

/** Cut-offs reported for every retrieval run. 8 is how many passages an answer is written from. */
export const HIT_AT = [1, 3, 5, 8] as const;
export const MRR_AT = 10;

export interface RetrievalSummary {
  questions: number;
  /** Share of questions with a relevant result in the top k, keyed by k. */
  hitAt: Record<number, number>;
  /** Mean reciprocal rank of the first relevant result within the top 10. */
  mrr: number;
  p50Ms: number;
  p95Ms: number;
}

export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

export function summarize(ranks: Array<number | null>, latenciesMs: number[]): RetrievalSummary {
  const n = ranks.length;
  const share = (count: number) => (n ? round(count / n) : 0);
  const hitAt: Record<number, number> = {};
  for (const k of HIT_AT) hitAt[k] = share(ranks.filter((r) => r !== null && r <= k).length);
  const mrr = n ? round(ranks.reduce<number>((s, r) => s + (r !== null && r <= MRR_AT ? 1 / r : 0), 0) / n) : 0;
  const sorted = [...latenciesMs].sort((a, b) => a - b);
  return { questions: n, hitAt, mrr, p50Ms: Math.round(percentile(sorted, 50)), p95Ms: Math.round(percentile(sorted, 95)) };
}

export interface AnswerSummary {
  answerable: number;
  /** Answerable questions answered with at least one citation. */
  answeredRate: number;
  /** Answerable questions where at least one citation is a relevant section. */
  groundedRate: number;
  /** Share of all citations, over answerable questions, that point at a relevant section. */
  citationPrecision: number;
  unanswerable: number;
  /** Unanswerable questions where the answer cited nothing, i.e. it declined. */
  abstainRate: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
}

export interface AnswerOutcome {
  q: EvalQuestion;
  /** Null when the request failed. */
  sources: Hit[] | null;
  usage: { inputTokens: number; outputTokens: number } | null;
}

export function summarizeAnswers(outcomes: AnswerOutcome[]): AnswerSummary {
  const ok = outcomes.filter((o) => o.sources !== null) as Array<AnswerOutcome & { sources: Hit[] }>;
  const answerable = ok.filter((o) => o.q.doc !== null);
  const unanswerable = ok.filter((o) => o.q.doc === null);
  const cited = answerable.flatMap((o) => o.sources.map((s) => matchingLabels(o.q, s).length > 0));
  const share = (count: number, of: number) => (of ? round(count / of) : 0);
  return {
    answerable: answerable.length,
    answeredRate: share(answerable.filter((o) => o.sources.length > 0).length, answerable.length),
    groundedRate: share(answerable.filter((o) => o.sources.some((s) => matchingLabels(o.q, s).length > 0)).length, answerable.length),
    citationPrecision: share(cited.filter(Boolean).length, cited.length),
    unanswerable: unanswerable.length,
    abstainRate: share(unanswerable.filter((o) => o.sources.length === 0).length, unanswerable.length),
    errors: outcomes.length - ok.length,
    inputTokens: ok.reduce((s, o) => s + (o.usage?.inputTokens ?? 0), 0),
    outputTokens: ok.reduce((s, o) => s + (o.usage?.outputTokens ?? 0), 0),
  };
}

/** How far a metric may fall below the baseline before --check fails. */
export const TOLERANCE = 0.02;

export type Baseline = Record<string, RetrievalSummary>;

/** Metrics that fell more than TOLERANCE below the baseline. Latency is not compared: it depends on the machine. */
export function regressions(baseline: Baseline, current: Baseline): string[] {
  const out: string[] = [];
  for (const [name, base] of Object.entries(baseline)) {
    const now = current[name];
    if (!now) continue;
    const pairs: Array<[string, number, number]> = [
      ...HIT_AT.map((k): [string, number, number] => [`hit@${k}`, base.hitAt[k] ?? 0, now.hitAt[k] ?? 0]),
      ['mrr', base.mrr, now.mrr],
    ];
    for (const [metric, was, is] of pairs) {
      if (is < was - TOLERANCE) out.push(`${name} ${metric}: ${was} -> ${is}`);
    }
  }
  return out;
}

function round(x: number): number {
  return Math.round(x * 1000) / 1000;
}
