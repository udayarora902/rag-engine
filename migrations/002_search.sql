-- Postgres' parser keeps identifiers whole ('fs.readfile', 'highwatermark'), so
-- a question saying "read file" or "high water mark" could never match them.
-- This splits camelCase and punctuation so both forms are searchable.
create function split_identifiers(t text) returns text
  language sql immutable parallel safe
  return regexp_replace(regexp_replace(t, '([a-z0-9])([A-Z])', '\1 \2', 'g'), '[^[:alnum:]]+', ' ', 'g');

-- Headings weigh most (A), body text next (B), split identifiers least (D),
-- so an exact identifier match outranks a match on its pieces.
create function chunk_search_vector(heading_path text[], content text) returns tsvector
  language sql immutable parallel safe
  return setweight(to_tsvector('english', array_to_string(heading_path, ' ')), 'A')
      || setweight(to_tsvector('english', content), 'B')
      || setweight(to_tsvector('english', split_identifiers(array_to_string(heading_path, ' ') || ' ' || content)), 'D');

-- OR-combine tsqueries: questions are natural language, so any matching term
-- should count and ranking decides, instead of requiring every word.
create aggregate tsquery_or_agg(tsquery) (sfunc = tsquery_or, stype = tsquery);

alter table chunks
  add column search_vector tsvector
  generated always as (chunk_search_vector(heading_path, content)) stored;

create index chunks_search_idx on chunks using gin (search_vector);
create index chunks_embedding_idx on chunks using hnsw (embedding vector_cosine_ops);
