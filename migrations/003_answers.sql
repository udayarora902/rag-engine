-- Answers Claude already wrote, reused for repeat questions.
--
-- corpus_key fingerprints the ready documents when the question was asked, so
-- ingesting, reprocessing or deleting anything makes every older entry
-- unreachable. Entries under an old key are pruned on the next write.
create table answer_cache (
  id             bigint generated always as identity primary key,
  -- Lowercased, whitespace-collapsed question: the exact-repeat lookup key.
  question_key   text not null,
  question       text not null,
  embedding      vector(384) not null,
  -- '' when the question searched every document, else the sorted document ids.
  scope          text not null,
  corpus_key     text not null,
  -- The reranked passages the answer was written from, best first. A similar
  -- question only reuses the answer if it retrieves the same top passages.
  passage_ids    bigint[] not null,
  response       jsonb not null,
  hits           integer not null default 0,
  created_at     timestamptz not null default now(),
  last_hit_at    timestamptz,
  unique (corpus_key, scope, question_key)
);

-- Similar-question lookups scan only the entries for the current corpus and
-- scope; the cache stays small, so an exact scan beats maintaining an HNSW index.
create index answer_cache_corpus_idx on answer_cache (corpus_key, scope);
