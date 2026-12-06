import pg from 'pg';
import { config } from './config.ts';
import { pool, withTransaction } from './db.ts';
import { NOTIFY_CHANNEL } from './documents.ts';
import { EMBEDDING_MODEL, embedPassages, MODEL_MAX_TOKENS, tokenCounter, toSqlVector } from './embed.ts';
import { chunkBlocks, type Chunk } from './ingest/chunk.ts';
import { parseDocument } from './ingest/parse/index.ts';
import { PermanentError, type Format } from './ingest/types.ts';
import { log } from './log.ts';

export const MAX_ATTEMPTS = 3;
/** Content budget per chunk. Leaves room under the model's 512 for the heading prefix. */
export const CHUNK_TOKENS = 350;
export const CHUNK_OVERLAP = 50;
/**
 * Embed one chunk at a time. Measured on fs.md (340 chunks, M-series CPU):
 * batch 32 took 12.0 s and peaked at 1.56 GB RSS; batch 1 took 5.4 s and
 * peaked at 289 MB. onnxruntime already uses every core for a single input,
 * and batching only adds padding to the longest chunk in the batch.
 */
const EMBED_BATCH = 1;
const HEARTBEAT_MS = 15_000;
const INSERT_BATCH = 500;
/** A processing document whose lock is older than this belongs to a dead worker. */
const STALE_LOCK = '2 minutes';
const POLL_MS = 10_000;

interface Job {
  id: string;
  format: Format;
  attempts: number;
}

/** The text that gets embedded: the heading trail gives a chunk its context. */
export function embeddingText(chunk: Chunk): string {
  return chunk.headingPath.length ? `${chunk.headingPath.join(' > ')}\n\n${chunk.content}` : chunk.content;
}

/**
 * Claim the oldest runnable document. SKIP LOCKED lets any number of workers
 * poll the same table without blocking each other or taking the same row.
 */
export async function claimNext(): Promise<Job | null> {
  const { rows } = await pool.query<Job>(
    `update documents set status = 'processing', attempts = attempts + 1,
       locked_at = now(), updated_at = now()
     where id = (
       select id from documents
       where (status = 'queued' and available_at <= now())
          or (status = 'processing' and locked_at < now() - $1::interval)
       order by available_at
       for update skip locked
       limit 1)
     returning id, format, attempts`,
    [STALE_LOCK],
  );
  return rows[0] ?? null;
}

/** Refresh the lock; false means the document was deleted or taken over. */
async function heartbeat(id: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    `update documents set locked_at = now() where id = $1 and status = 'processing'`,
    [id],
  );
  return rowCount === 1;
}

class LostLockError extends Error {}

async function processJob(job: Job): Promise<number> {
  const { rows } = await pool.query<{ body: Buffer }>(
    'select body from document_sources where document_id = $1',
    [job.id],
  );
  if (!rows[0]) throw new PermanentError('source bytes are missing');

  let parsed;
  try {
    parsed = await parseDocument(job.format, rows[0].body);
  } catch (err) {
    if (err instanceof PermanentError) throw err;
    throw new PermanentError(`could not parse ${job.format}: ${(err as Error).message}`);
  }
  if (parsed.blocks.length === 0) {
    throw new PermanentError(job.format === 'pdf'
      ? 'no extractable text (scanned PDFs need OCR, which is not supported)'
      : 'no extractable text');
  }

  const countTokens = await tokenCounter();
  const chunks = chunkBlocks(parsed.blocks, { maxTokens: CHUNK_TOKENS, overlapTokens: CHUNK_OVERLAP, countTokens });
  if (chunks.length > config.maxChunksPerDocument) {
    throw new PermanentError(`document produces ${chunks.length} chunks, limit is ${config.maxChunksPerDocument}`);
  }

  const vectors: string[] = [];
  let lastBeat = Date.now();
  for (let i = 0; i < chunks.length; i += EMBED_BATCH) {
    const batch = chunks.slice(i, i + EMBED_BATCH).map(embeddingText);
    for (const v of await embedPassages(batch)) vectors.push(toSqlVector(v));
    if (Date.now() - lastBeat > HEARTBEAT_MS) {
      if (!(await heartbeat(job.id))) throw new LostLockError();
      lastBeat = Date.now();
    }
  }
  const truncated = chunks.filter((c) => countTokens(embeddingText(c)) > MODEL_MAX_TOKENS - 2).length;
  if (truncated) log.warn({ id: job.id, truncated }, 'chunks longer than the model window were truncated');

  // Replace any chunks left by an earlier attempt that died before finishing.
  await withTransaction(async (client) => {
    await client.query('delete from chunks where document_id = $1', [job.id]);
    for (let i = 0; i < chunks.length; i += INSERT_BATCH) {
      const slice = chunks.slice(i, i + INSERT_BATCH);
      await client.query(
        `insert into chunks (document_id, ord, heading_path, content, token_count, page, embedding)
         select $1, t.ord, string_to_array(t.path, E'\\x1f'), t.content, t.tokens, t.page, t.embedding::vector
         from unnest($2::int[], $3::text[], $4::text[], $5::int[], $6::int[], $7::text[])
           as t(ord, path, content, tokens, page, embedding)`,
        [
          job.id,
          slice.map((_, k) => i + k),
          slice.map((c) => c.headingPath.join('\x1f')),
          slice.map((c) => c.content),
          slice.map((c) => c.tokenCount),
          slice.map((c) => c.page ?? null),
          vectors.slice(i, i + INSERT_BATCH),
        ],
      );
    }
    const done = await client.query(
      `update documents set status = 'ready', chunk_count = $2, title = coalesce($3, title),
         embedding_model = $4, error = null, locked_at = null, updated_at = now()
       where id = $1 and status = 'processing'`,
      [job.id, chunks.length, parsed.title?.slice(0, 500) ?? null, EMBEDDING_MODEL],
    );
    if (done.rowCount !== 1) throw new LostLockError();
  });
  return chunks.length;
}

async function recordFailure(job: Job, err: unknown): Promise<void> {
  const permanent = err instanceof PermanentError || job.attempts >= MAX_ATTEMPTS;
  const message = (err instanceof Error ? err.message : String(err)).slice(0, 1000);
  await pool.query(
    `update documents set status = $2, error = $3, locked_at = null, updated_at = now(),
       available_at = now() + make_interval(secs => $4)
     where id = $1 and status = 'processing'`,
    // Back off 30 s, then 60 s, so a flaky dependency isn't hammered.
    [job.id, permanent ? 'failed' : 'queued', message, 30 * job.attempts],
  );
}

/** Claim and process one document. Returns false when the queue is empty. */
export async function processNext(): Promise<boolean> {
  const job = await claimNext();
  if (!job) return false;

  const started = performance.now();
  if (job.attempts > MAX_ATTEMPTS) {
    // It kept getting stuck in processing: the worker likely crashed on it every time.
    await recordFailure(job, new PermanentError(`gave up after ${MAX_ATTEMPTS} attempts`));
    log.error({ id: job.id }, 'document abandoned after repeated worker crashes');
    return true;
  }
  try {
    const chunks = await processJob(job);
    log.info({ id: job.id, chunks, ms: Math.round(performance.now() - started) }, 'document ready');
  } catch (err) {
    if (err instanceof LostLockError) {
      log.warn({ id: job.id }, 'document was deleted or reclaimed while processing');
      return true;
    }
    log.error({ id: job.id, attempt: job.attempts, err }, 'document failed');
    await recordFailure(job, err);
  }
  return true;
}

/**
 * Process documents until `signal` aborts. LISTEN/NOTIFY wakes the worker as
 * soon as a document arrives; the poll is a fallback for missed notifications
 * and for retries whose backoff has expired.
 */
export async function runWorker(signal: AbortSignal): Promise<void> {
  let wake: (() => void) | undefined;
  // Set by a notification that lands while we are busy, so we don't sleep through it.
  let notified = false;
  let listener: pg.Client | undefined;

  const listen = async () => {
    const client = new pg.Client({ connectionString: config.databaseUrl });
    client.on('notification', () => {
      notified = true;
      wake?.();
    });
    client.on('error', (err) => {
      log.warn({ err }, 'notification connection lost, reconnecting in 5 s');
      listener = undefined;
      client.end().catch(() => {});
      setTimeout(() => { if (!signal.aborted) listen().catch(() => {}); }, 5_000).unref();
    });
    await client.connect();
    await client.query(`listen ${NOTIFY_CHANNEL}`);
    listener = client;
  };
  await listen();
  signal.addEventListener('abort', () => wake?.(), { once: true });

  while (!signal.aborted) {
    let worked = false;
    notified = false;
    try {
      worked = await processNext();
    } catch (err) {
      log.error({ err }, 'worker loop error'); // e.g. database unreachable; retry after the poll delay
    }
    if (worked || notified || signal.aborted) continue;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, POLL_MS);
      wake = () => { clearTimeout(timer); resolve(); };
    });
    wake = undefined;
  }
  await listener?.end().catch(() => {});
}
