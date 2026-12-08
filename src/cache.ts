import { pool } from './db.ts';
import { toSqlVector } from './embed.ts';

/**
 * Fingerprint of the searchable corpus. The worker writes a document's chunks
 * and marks it ready in one transaction, so any change to what search can
 * return changes this value. Read it before retrieving: if an ingest commits
 * mid-request, the answer is stored under the old key, which nobody looks up
 * any more, instead of a stale answer landing under the new one.
 */
const CORPUS_KEY_SQL = `
  select count(*) || ':' || coalesce(sum(chunk_count), 0) || ':' ||
         coalesce(extract(epoch from max(updated_at))::text, '0')
    from documents where status = 'ready'`;

export async function corpusKey(): Promise<string> {
  const { rows } = await pool.query<{ key: string }>(`select (${CORPUS_KEY_SQL}) as key`);
  return rows[0]!.key;
}

/** Cache scope: '' for the whole corpus, else the sorted, de-duplicated document ids. */
export function scopeKey(documentIds?: string[]): string {
  return documentIds?.length ? [...new Set(documentIds)].sort().join(',') : '';
}

/** Case, whitespace and trailing punctuation don't make a different question. */
export function questionKey(question: string): string {
  return question.toLowerCase().replace(/\s+/g, ' ').trim().replace(/[\s?.!]+$/, '');
}

export interface CacheEntry<T> {
  id: number;
  question: string;
  similarity: number;
  passageIds: number[];
  response: T;
}

interface Row {
  id: string;
  question: string;
  similarity: number;
  passage_ids: string[];
  response: unknown;
}

const toEntry = <T>(r: Row): CacheEntry<T> => ({
  id: Number(r.id),
  question: r.question,
  similarity: r.similarity,
  passageIds: r.passage_ids.map(Number),
  response: r.response as T,
});

export async function findExact<T>(question: string, scope: string, corpus: string): Promise<CacheEntry<T> | null> {
  const { rows } = await pool.query<Row>(
    `select id, question, 1::float8 as similarity, passage_ids, response from answer_cache
      where corpus_key = $1 and scope = $2 and question_key = $3`,
    [corpus, scope, questionKey(question)],
  );
  return rows[0] ? toEntry<T>(rows[0]) : null;
}

/** The most similar answered question for this corpus and scope, if it clears `minSimilarity`. */
export async function findSimilar<T>(
  vector: number[],
  scope: string,
  corpus: string,
  minSimilarity: number,
): Promise<CacheEntry<T> | null> {
  const { rows } = await pool.query<Row>(
    `select id, question, (1 - (embedding <=> $1::vector))::float8 as similarity, passage_ids, response
       from answer_cache
      where corpus_key = $2 and scope = $3
      order by embedding <=> $1::vector
      limit 1`,
    [toSqlVector(vector), corpus, scope],
  );
  const best = rows[0];
  return best && best.similarity >= minSimilarity ? toEntry<T>(best) : null;
}

export async function recordHit(id: number): Promise<void> {
  await pool.query('update answer_cache set hits = hits + 1, last_hit_at = now() where id = $1', [id]);
}

export async function store(entry: {
  question: string;
  vector: number[];
  scope: string;
  corpus: string;
  passageIds: number[];
  response: unknown;
}): Promise<void> {
  // Written only while the corpus is still the one the answer was built from:
  // a request that started before an ingest finished stores nothing, and so
  // never prunes the newer entries. Pruning removes answers for older corpora.
  // Two identical questions racing both miss and both pay for an answer; the
  // second write is dropped rather than failing the request.
  await pool.query(
    `with current_corpus as (${CORPUS_KEY_SQL}),
     pruned as (
       delete from answer_cache
        where corpus_key <> $5 and $5 = (select * from current_corpus)
     )
     insert into answer_cache (question_key, question, embedding, scope, corpus_key, passage_ids, response)
     select $1, $2, $3::vector, $4, $5, $6, $7
      where $5 = (select * from current_corpus)
     on conflict (corpus_key, scope, question_key) do nothing`,
    [
      questionKey(entry.question),
      entry.question,
      toSqlVector(entry.vector),
      entry.scope,
      entry.corpus,
      entry.passageIds,
      JSON.stringify(entry.response),
    ],
  );
}
