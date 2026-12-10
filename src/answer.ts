import Anthropic from '@anthropic-ai/sdk';
import type {
  BetaContentBlock,
  BetaMessage,
  BetaSearchResultBlockParam,
  MessageCreateParamsNonStreaming,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import * as cache from './cache.ts';
import { config, type Effort } from './config.ts';
import { embedQuery } from './embed.ts';
import { HttpError } from './errors.ts';
import { log } from './log.ts';
import { passageText, RERANK_CANDIDATES, RERANK_TOP, rerank } from './rerank.ts';
import { search, type SearchResult } from './search.ts';

/** How many of the top reranked passages a similar question must share to reuse an answer. */
export const CACHE_MATCH_PASSAGES = 3;

const SYSTEM = `You answer questions about the user's documents using only the search results provided with the question.

- Lead with the answer. Keep it short: a few sentences, or a short list when there are steps. Add a code example only when the search results contain one that fits.
- Every claim must come from the search results. Do not add facts from your own knowledge, even when you are sure of them.
- If the search results do not answer the question, say so in one sentence, and name what they do cover if that helps. Do not guess.
- Write plain prose, without headings.`;

export interface Source {
  /** The number the answer cites, as in [1]. */
  n: number;
  chunkId: number;
  documentId: string;
  documentTitle: string;
  sourceUri: string;
  headingPath: string[];
  page: number | null;
  /** The passages the answer quotes from this chunk. */
  quotes: string[];
}

export interface Passage {
  chunkId: number;
  documentTitle: string;
  headingPath: string[];
  rerankScore: number;
  /** 1-based rank in hybrid search before reranking. */
  searchRank: number;
}

export interface Answer {
  question: string;
  /** The answer with [n] markers that refer to `sources`. */
  answer: string;
  /** False when the answer cites nothing, such as "the documents don't cover this". */
  answered: boolean;
  sources: Source[];
  /** The reranked passages the answer was written from, best first. */
  passages: Passage[];
  model: string | null;
  usage: { inputTokens: number; outputTokens: number } | null;
}

export interface AnswerResponse extends Answer {
  /** Set when the answer came from the cache. */
  cached: { question: string; similarity: number } | null;
  timings: { retrieveMs: number; rerankMs: number; generateMs: number; totalMs: number };
}

export interface AnswerOptions {
  documentIds?: string[];
  /** Skip reading and writing the cache. */
  cache?: boolean;
}

/** The one Claude call this module makes; tests replace it. */
export type CreateMessage = (params: MessageCreateParamsNonStreaming) => Promise<BetaMessage>;

let client: Anthropic | undefined;

const defaultCreate: CreateMessage = async (params) => {
  if (config.answerProvider === 'cli') {
    const { createMessageViaCli } = await import('./claude-cli.ts');
    return createMessageViaCli(params);
  }
  // Created on first use, so the rest of the API runs without Claude credentials.
  client ??= new Anthropic({ timeout: 60_000 });
  return client.beta.messages.create(params);
};

export function buildRequest(
  question: string,
  passages: SearchResult[],
  model: string = config.answerModel,
  effort: Effort = config.answerEffort,
): MessageCreateParamsNonStreaming {
  const results: BetaSearchResultBlockParam[] = passages.map((p) => ({
    type: 'search_result',
    // The citation echoes `source` back, which maps it to the chunk exactly.
    source: `chunk:${p.chunkId}`,
    title: [p.documentTitle, ...p.headingPath.slice(1)].join(' > '),
    content: [{ type: 'text', text: p.content }],
    citations: { enabled: true },
  }));
  return {
    model,
    max_tokens: 16_000,
    output_config: { effort },
    // If the model declines on a safety classifier, the API retries the same
    // request on a fallback model it picks by refusal category.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    messages: [{ role: 'user', content: [...results, { type: 'text', text: question }] }],
  };
}

/** Turns Claude's cited text blocks into answer text with [n] markers and a numbered source list. */
export function formatAnswer(message: BetaMessage, passages: SearchResult[]): { text: string; sources: Source[] } {
  const byId = new Map(passages.map((p) => [p.chunkId, p]));
  const sources: Source[] = [];
  const numberOf = new Map<number, Source>();
  let text = '';

  for (const block of message.content as BetaContentBlock[]) {
    if (block.type !== 'text') continue; // thinking, fallback markers
    const cited: Source[] = [];
    for (const c of block.citations ?? []) {
      if (c.type !== 'search_result_location') continue;
      const id = Number(c.source.replace(/^chunk:/, ''));
      const passage = byId.get(id);
      if (!passage) continue;
      let source = numberOf.get(id);
      if (!source) {
        source = {
          n: sources.length + 1,
          chunkId: id,
          documentId: passage.documentId,
          documentTitle: passage.documentTitle,
          sourceUri: passage.sourceUri,
          headingPath: passage.headingPath,
          page: passage.page,
          quotes: [],
        };
        numberOf.set(id, source);
        sources.push(source);
      }
      const quote = c.cited_text.trim();
      if (quote && !source.quotes.includes(quote)) source.quotes.push(quote);
      if (!cited.includes(source)) cited.push(source);
    }
    // Markers go after the cited words but before any trailing whitespace.
    const markers = cited.map((s) => `[${s.n}]`).join('');
    const [, body = '', trailing = ''] = /^([\s\S]*?)(\s*)$/.exec(block.text) ?? [];
    // After a closing code fence the markers go on their own line, so the fence still closes.
    text += body + (markers && body.endsWith('```') ? `\n${markers}` : markers) + trailing;
  }
  return { text: text.trim(), sources };
}

function toPassages(ranked: Array<SearchResult & { rerankScore: number; searchRank: number }>): Passage[] {
  return ranked.map((p) => ({
    chunkId: p.chunkId,
    documentTitle: p.documentTitle,
    headingPath: p.headingPath,
    rerankScore: Number(p.rerankScore.toFixed(3)),
    searchRank: p.searchRank,
  }));
}

function sameTopPassages(cached: number[], current: number[]): boolean {
  const n = Math.min(CACHE_MATCH_PASSAGES, current.length);
  if (n === 0 || cached.length < n) return false;
  const a = new Set(cached.slice(0, n));
  return current.slice(0, n).every((id) => a.has(id));
}

function claudeError(err: unknown): HttpError {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new HttpError(503, 'answers are unavailable: the Claude credentials are missing or invalid');
  }
  if (err instanceof Anthropic.RateLimitError) return new HttpError(429, 'Claude is rate limited, try again shortly');
  if (err instanceof Anthropic.APIConnectionError) return new HttpError(502, 'could not reach Claude');
  if (err instanceof Anthropic.APIError) return new HttpError(502, `Claude returned an error (${err.status ?? 'unknown'})`);
  // No API key or sign-in at all: the SDK throws before sending anything.
  if (err instanceof Anthropic.AnthropicError) {
    return new HttpError(503, 'answers are unavailable: set ANTHROPIC_API_KEY to enable them');
  }
  return err instanceof HttpError ? err : new HttpError(500, 'internal error');
}

export async function answer(
  rawQuestion: string,
  opts: AnswerOptions = {},
  create: CreateMessage = defaultCreate,
): Promise<AnswerResponse> {
  const question = rawQuestion.trim();
  if (!question) throw new HttpError(400, 'question must not be blank');
  const useCache = opts.cache !== false;
  const started = performance.now();
  const since = (t: number) => Math.round(performance.now() - t);
  const timings = { retrieveMs: 0, rerankMs: 0, generateMs: 0, totalMs: 0 };
  const done = (a: Answer, cached: AnswerResponse['cached']): AnswerResponse => ({
    ...a,
    cached,
    timings: { ...timings, totalMs: since(started) },
  });

  // Fingerprint before retrieving: see corpusKey().
  const scope = cache.scopeKey(opts.documentIds);
  const corpus = await cache.corpusKey();

  if (useCache) {
    const exact = await cache.findExact<Answer>(question, scope, corpus);
    if (exact) {
      await cache.recordHit(exact.id);
      return done(exact.response, { question: exact.question, similarity: 1 });
    }
  }

  let t = performance.now();
  const vector = await embedQuery(question);
  const candidates = await search(question, {
    limit: RERANK_CANDIDATES,
    documentIds: opts.documentIds,
    queryVector: vector,
  });
  timings.retrieveMs = since(t);

  if (candidates.length === 0) {
    return done({
      question,
      answer: 'There are no documents to search yet. Ingest some first.',
      answered: false,
      sources: [],
      passages: [],
      model: null,
      usage: null,
    }, null);
  }

  t = performance.now();
  const ranked = await rerank(
    question,
    candidates.map((c, i) => ({ ...c, searchRank: i + 1 })),
    passageText,
    RERANK_TOP,
  );
  timings.rerankMs = since(t);
  const passageIds = ranked.map((p) => p.chunkId);

  if (useCache) {
    const similar = await cache.findSimilar<Answer>(vector, scope, corpus, config.cacheSimilarity);
    // Close in meaning is not enough ("spawn synchronously" vs "asynchronously"
    // score 0.95): reuse the answer only if both questions retrieve the same
    // best passages, so it is grounded in the same text.
    if (similar && sameTopPassages(similar.passageIds, passageIds)) {
      await cache.recordHit(similar.id);
      return done(similar.response, { question: similar.question, similarity: Number(similar.similarity.toFixed(4)) });
    }
  }

  t = performance.now();
  let message: BetaMessage;
  try {
    message = await create(buildRequest(question, ranked));
  } catch (err) {
    const httpErr = claudeError(err);
    if (httpErr.status >= 500 && httpErr.status !== 503) log.error({ err }, 'claude request failed');
    throw httpErr;
  }
  timings.generateMs = since(t);

  if (message.stop_reason === 'refusal') {
    throw new HttpError(422, 'Claude declined to answer this question');
  }
  const { text, sources } = formatAnswer(message, ranked);
  if (!text) throw new HttpError(502, 'Claude returned an empty answer');

  const result: Answer = {
    question,
    answer: text,
    answered: sources.length > 0,
    sources,
    passages: toPassages(ranked),
    model: message.model,
    usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
  };
  // A truncated answer is still returned, but never cached.
  if (useCache && message.stop_reason === 'end_turn') {
    await cache.store({ question, vector, scope, corpus, passageIds, response: result }).catch((err: unknown) => {
      log.warn({ err }, 'could not cache answer');
    });
  }
  return done(result, null);
}
