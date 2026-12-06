create extension if not exists vector;

create table documents (
  id              uuid primary key default gen_random_uuid(),
  title           text not null,
  source_type     text not null check (source_type in ('upload', 'url')),
  source_uri      text not null,
  format          text not null check (format in ('markdown', 'html', 'pdf', 'text')),
  -- sha256 of the raw bytes: the same file submitted twice maps to one document.
  content_hash    text not null unique,
  byte_size       integer not null check (byte_size > 0),
  status          text not null default 'queued'
                  check (status in ('queued', 'processing', 'ready', 'failed')),
  attempts        integer not null default 0,
  available_at    timestamptz not null default now(),
  locked_at       timestamptz,
  error           text,
  chunk_count     integer not null default 0,
  embedding_model text,
  -- Millisecond precision so pagination cursors round-trip through JS dates exactly.
  created_at      timestamptz(3) not null default now(),
  updated_at      timestamptz(3) not null default now()
);

-- The worker only ever looks at unfinished documents.
create index documents_pending_idx on documents (available_at)
  where status in ('queued', 'processing');
-- Keyset pagination for the list endpoint.
create index documents_created_idx on documents (created_at desc, id desc);

-- Raw bytes live apart from the metadata so listing documents never reads them.
-- Kept after processing so documents can be re-chunked when the chunker changes.
create table document_sources (
  document_id uuid primary key references documents (id) on delete cascade,
  body        bytea not null
);

create table chunks (
  id           bigint generated always as identity primary key,
  document_id  uuid not null references documents (id) on delete cascade,
  ord          integer not null,
  heading_path text[] not null default '{}',
  content      text not null,
  token_count  integer not null,
  page         integer,
  embedding    vector(384) not null,
  unique (document_id, ord)
);
