import { withTransaction } from './db.ts';
import { embedQuery, toSqlVector } from './embed.ts';

export type SearchMode = 'hybrid' | 'vector' | 'keyword';

export interface SearchOptions {
  limit?: number;
  mode?: SearchMode;
  /** Restrict results to these documents. */
  documentIds?: string[];
  /** The question's embedding, when the caller already computed it. */
  queryVector?: number[];
}

export interface SearchResult {
  chunkId: number;
  documentId: string;
  documentTitle: string;
  sourceUri: string;
  headingPath: string[];
  content: string;
  page: number | null;
  /** Fused Reciprocal Rank Fusion score; higher is better. */
  score: number;
  /** 1-based rank among vector candidates, or null if not a vector candidate. */
  vectorRank: number | null;
  /** 1-based rank among keyword candidates, or null if no keyword matched. */
  keywordRank: number | null;
  /** Cosine similarity to the query, when it was a vector candidate. */
  similarity: number | null;
}

/** Candidates each retriever contributes before fusion. */
export const CANDIDATES = 50;
/**
 * The RRF constant from Cormack et al. (2009). A larger k flattens the
 * difference between ranks, so agreement between retrievers matters more than
 * being first in one of them.
 */
export const RRF_K = 60;

// One round trip: both retrievers run as CTEs and are fused in SQL.
const SQL = `
with
q as (
  -- OR together the question's terms. Pieces that only exist because an
  -- identifier in the question was split (highWaterMark -> high, water, mark)
  -- may match only the split copy (weight D), so the chunk containing the exact
  -- identifier outranks one that merely uses the same words. Split pieces are
  -- letters and digits only, so building the tsquery text from them is safe.
  select tsquery_or_agg(part) as query
  from (
    select plainto_tsquery('simple', lexeme) as part
    from unnest(tsvector_to_array(to_tsvector('english', $2))) as lexeme
    union all
    select to_tsquery('simple', lexeme || ':D')
    from unnest(tsvector_to_array(to_tsvector('english', split_identifiers($2)))) as lexeme
    where lexeme <> all (tsvector_to_array(to_tsvector('english', $2)))
  ) parts
),
vec as (
  select id, distance, row_number() over (order by distance, id) as r
  from (
    select c.id, c.embedding <=> $1::vector as distance
    from chunks c
    where $5::uuid[] is null or c.document_id = any($5)
    order by c.embedding <=> $1::vector
    limit $3
  ) s
),
kw as (
  select id, row_number() over (order by rank desc, id) as r
  from (
    select c.id, ts_rank_cd(c.search_vector, q.query, 1) as rank
    from chunks c, q
    where c.search_vector @@ q.query
      and ($5::uuid[] is null or c.document_id = any($5))
    order by rank desc
    limit $4
  ) s
),
fused as (
  select id, vec.r as vector_rank, kw.r as keyword_rank, vec.distance,
         coalesce(1.0 / ($6 + vec.r), 0) + coalesce(1.0 / ($6 + kw.r), 0) as score
  from vec full join kw using (id)
)
select c.id as chunk_id, c.document_id, d.title as document_title, d.source_uri,
       c.heading_path, c.content, c.page, f.score::float8 as score,
       f.vector_rank::int, f.keyword_rank::int, (1 - f.distance)::float8 as similarity
from fused f
join chunks c on c.id = f.id
join documents d on d.id = c.document_id
order by f.score desc, c.id
limit $7`;

interface Row {
  chunk_id: string;
  document_id: string;
  document_title: string;
  source_uri: string;
  heading_path: string[];
  content: string;
  page: number | null;
  score: number;
  vector_rank: number | null;
  keyword_rank: number | null;
  similarity: number | null;
}

export async function search(query: string, opts: SearchOptions = {}): Promise<SearchResult[]> {
  const { limit = 10, mode = 'hybrid', documentIds, queryVector } = opts;
  const text = query.trim();
  if (!text) return [];

  const useVector = mode !== 'keyword';
  const useKeyword = mode !== 'vector';
  // Keyword-only search never needs the model, so skip embedding entirely.
  const vector = useVector ? toSqlVector(queryVector ?? (await embedQuery(text))) : null;
  const candidates = Math.max(CANDIDATES, limit);

  return withTransaction(async (client) => {
    // HNSW returns at most ef_search rows, 40 by default, which would silently
    // cap the candidate list. Iterative scans keep filtered searches from
    // coming back short when most nearest neighbours are filtered out.
    await client.query(
      `select set_config('hnsw.ef_search', $1, true), set_config('hnsw.iterative_scan', 'relaxed_order', true)`,
      [String(Math.max(100, candidates))],
    );
    const { rows } = await client.query<Row>(SQL, [
      vector,
      text,
      useVector ? candidates : 0,
      useKeyword ? candidates : 0,
      documentIds?.length ? documentIds : null,
      RRF_K,
      limit,
    ]);
    return rows.map((r) => ({
      chunkId: Number(r.chunk_id),
      documentId: r.document_id,
      documentTitle: r.document_title,
      sourceUri: r.source_uri,
      headingPath: r.heading_path,
      content: r.content,
      page: r.page,
      score: r.score,
      vectorRank: r.vector_rank,
      keywordRank: r.keyword_rank,
      similarity: r.vector_rank === null ? null : r.similarity,
    }));
  });
}
