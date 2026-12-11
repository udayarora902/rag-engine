import { createHash } from 'node:crypto';
import { pool, withTransaction } from './db.ts';
import { HttpError } from './errors.ts';
import type { Format } from './ingest/types.ts';

export type DocumentStatus = 'queued' | 'processing' | 'ready' | 'failed';

export interface Document {
  id: string;
  title: string;
  sourceType: 'upload' | 'url';
  sourceUri: string;
  format: Format;
  byteSize: number;
  status: DocumentStatus;
  attempts: number;
  error: string | null;
  chunkCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewDocument {
  title: string;
  sourceType: 'upload' | 'url';
  sourceUri: string;
  format: Format;
  body: Uint8Array;
}

const COLUMNS = `id, title, source_type, source_uri, format, byte_size, status, attempts,
  error, chunk_count, created_at, updated_at`;

interface Row {
  id: string;
  title: string;
  source_type: 'upload' | 'url';
  source_uri: string;
  format: Format;
  byte_size: number;
  status: DocumentStatus;
  attempts: number;
  error: string | null;
  chunk_count: number;
  created_at: Date;
  updated_at: Date;
}

function toDocument(r: Row): Document {
  return {
    id: r.id,
    title: r.title,
    sourceType: r.source_type,
    sourceUri: r.source_uri,
    format: r.format,
    byteSize: r.byte_size,
    status: r.status,
    attempts: r.attempts,
    error: r.error,
    chunkCount: r.chunk_count,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export const NOTIFY_CHANNEL = 'ingest';

/**
 * Store a document and queue it for processing. Idempotent on content: the
 * same bytes return the existing document, and a failed one is queued again.
 * Safe under concurrent identical submissions thanks to the unique hash.
 */
export async function createDocument(input: NewDocument): Promise<{ document: Document; created: boolean }> {
  if (input.body.byteLength === 0) throw new HttpError(400, 'document is empty');
  const hash = createHash('sha256').update(input.body).digest('hex');

  return withTransaction(async (client) => {
    const { rows } = await client.query<Row & { inserted: boolean }>(
      `insert into documents (title, source_type, source_uri, format, content_hash, byte_size)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (content_hash) do update
         set status = 'queued', attempts = 0, error = null, available_at = now(), updated_at = now()
         where documents.status = 'failed'
       returning ${COLUMNS}, (xmax = 0) as inserted`,
      [input.title.slice(0, 500), input.sourceType, input.sourceUri.slice(0, 2048), input.format, hash, input.body.byteLength],
    );

    const row = rows[0];
    if (!row) {
      const existing = await client.query<Row>(`select ${COLUMNS} from documents where content_hash = $1`, [hash]);
      return { document: toDocument(existing.rows[0]!), created: false };
    }
    if (row.inserted) {
      await client.query('insert into document_sources (document_id, body) values ($1, $2)', [row.id, input.body]);
    }
    // Delivered on commit, so the worker never sees a document before its bytes.
    await client.query('select pg_notify($1, $2)', [NOTIFY_CHANNEL, row.id]);
    return { document: toDocument(row), created: true };
  });
}

export async function getDocument(id: string): Promise<Document | null> {
  const { rows } = await pool.query<Row>(`select ${COLUMNS} from documents where id = $1`, [id]);
  return rows[0] ? toDocument(rows[0]) : null;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

function encodeCursor(d: Document): string {
  return Buffer.from(`${d.createdAt.toISOString()}|${d.id}`).toString('base64url');
}

function decodeCursor(cursor: string): [string, string] {
  const [createdAt, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  if (!createdAt || !id || Number.isNaN(Date.parse(createdAt))
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new HttpError(400, 'invalid cursor');
  }
  return [createdAt, id];
}

/** Newest first, keyset-paginated so deep pages stay as fast as the first. */
export async function listDocuments(limit: number, cursor?: string): Promise<Page<Document>> {
  const params: unknown[] = [limit + 1];
  let where = '';
  if (cursor) {
    params.push(...decodeCursor(cursor));
    where = 'where (created_at, id) < ($2::timestamptz, $3::uuid)';
  }
  const { rows } = await pool.query<Row>(
    `select ${COLUMNS} from documents ${where} order by created_at desc, id desc limit $1`,
    params,
  );
  const items = rows.slice(0, limit).map(toDocument);
  return { items, nextCursor: rows.length > limit ? encodeCursor(items.at(-1)!) : null };
}

/**
 * Delete a document with its stored bytes and chunks (both cascade). A worker holding it
 * notices on its next lock refresh and drops the job. Cached answers stop matching on
 * their own: the cache is keyed by a fingerprint of the ready documents.
 */
export async function deleteDocument(id: string): Promise<boolean> {
  const { rowCount } = await pool.query('delete from documents where id = $1', [id]);
  return rowCount === 1;
}
