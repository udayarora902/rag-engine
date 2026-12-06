import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, describe, it } from 'node:test';
import { migrate, pool } from '../../src/db.ts';
import { createDocument, getDocument, listDocuments } from '../../src/documents.ts';
import { embedQuery, toSqlVector, warmUp } from '../../src/embed.ts';
import { ingestBytes } from '../../src/ingest/sources.ts';
import { MAX_ATTEMPTS, processNext, runWorker } from '../../src/worker.ts';
import { resetDatabase, waitUntil } from './helpers.ts';

const fixture = await readFile(new URL('../fixtures/streams.md', import.meta.url));

before(async () => {
  await warmUp();
});
beforeEach(resetDatabase);
after(() => pool.end());

describe('migrations', () => {
  it('are idempotent', async () => {
    assert.deepEqual(await migrate(), []);
  });
});

describe('createDocument', () => {
  it('returns the existing document for the same bytes', async () => {
    const a = await ingestBytes(fixture, 'streams.md');
    const b = await ingestBytes(fixture, 'copy-of-streams.md');
    assert.equal(a.created, true);
    assert.equal(b.created, false);
    assert.equal(b.document.id, a.document.id);
  });

  it('creates exactly one row for concurrent identical submissions', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => ingestBytes(fixture, 'streams.md')));
    assert.equal(new Set(results.map((r) => r.document.id)).size, 1);
    assert.equal(results.filter((r) => r.created).length, 1);
    const { rows } = await pool.query('select count(*)::int as n from documents');
    assert.equal(rows[0].n, 1);
  });

  it('rejects empty input', async () => {
    await assert.rejects(
      createDocument({ title: 'x', sourceType: 'upload', sourceUri: 'x', format: 'text', body: new Uint8Array() }),
      /empty/,
    );
  });
});

describe('worker', () => {
  it('chunks, embeds and stores a document, keeping its structure', async () => {
    const { document } = await ingestBytes(fixture, 'streams.md');
    assert.equal(await processNext(), true);
    assert.equal(await processNext(), false, 'queue should be empty');

    const done = (await getDocument(document.id))!;
    assert.equal(done.status, 'ready', done.error ?? '');
    assert.equal(done.title, 'Streams');
    assert.ok(done.chunkCount >= 4);

    const { rows } = await pool.query(
      `select ord, heading_path, content, token_count, vector_dims(embedding) as dims
       from chunks where document_id = $1 order by ord`, [document.id]);
    assert.equal(rows.length, done.chunkCount);
    assert.ok(rows.every((r) => r.dims === 384 && r.token_count > 0));
    assert.ok(rows.some((r) => r.heading_path.join(' > ') === 'Streams > Buffering > Backpressure'));
    assert.ok(!rows.some((r) => /introduced_in|#readablepipe/.test(r.content)), 'comments and link definitions are dropped');
  });

  it('embeds meaningfully: a question finds the section that answers it', async () => {
    await ingestBytes(fixture, 'streams.md');
    await processNext();
    const q = toSqlVector(await embedQuery('what should I do when write() returns false?'));
    const { rows } = await pool.query(
      'select heading_path from chunks order by embedding <=> $1::vector limit 1', [q]);
    assert.deepEqual(rows[0].heading_path, ['Streams', 'Buffering', 'Backpressure']);
  });

  it('fails permanently, with a reason, when there is no text', async () => {
    const { document } = await ingestBytes(Buffer.from('<!-- only a comment -->\n'), 'empty.md');
    await processNext();
    const d = (await getDocument(document.id))!;
    assert.equal(d.status, 'failed');
    assert.equal(d.attempts, 1, 'bad input should not be retried');
    assert.match(d.error!, /no extractable text/);
  });

  it('fails permanently on a corrupt PDF', async () => {
    const { document } = await ingestBytes(Buffer.from('%PDF-1.7\nthis is not really a pdf'), 'broken.pdf');
    await processNext();
    const d = (await getDocument(document.id))!;
    assert.equal(d.status, 'failed');
    assert.match(d.error!, /PDF/);
  });

  it('queues a failed document again when it is resubmitted', async () => {
    const bytes = Buffer.from('<!-- nothing -->');
    const first = await ingestBytes(bytes, 'a.md');
    await processNext();
    const again = await ingestBytes(bytes, 'a.md');
    assert.equal(again.created, true);
    assert.equal(again.document.id, first.document.id);
    assert.equal(again.document.status, 'queued');
    assert.equal(again.document.attempts, 0);
  });

  it('reclaims a document whose worker died, and replaces its partial chunks', async () => {
    const { document } = await ingestBytes(fixture, 'streams.md');
    // Simulate a worker that claimed the job, wrote a stray chunk, then crashed.
    await pool.query(`update documents set status = 'processing', attempts = 1, locked_at = now() - interval '5 minutes' where id = $1`, [document.id]);
    await pool.query(`insert into chunks (document_id, ord, content, token_count, embedding)
      values ($1, 999, 'stale', 1, array_fill(0, array[384])::vector)`, [document.id]);

    assert.equal(await processNext(), true);
    const d = (await getDocument(document.id))!;
    assert.equal(d.status, 'ready');
    assert.equal(d.attempts, 2);
    const { rows } = await pool.query(`select count(*)::int as n from chunks where document_id = $1 and content = 'stale'`, [document.id]);
    assert.equal(rows[0].n, 0);
  });

  it('gives up on a document that keeps crashing the worker', async () => {
    const { document } = await ingestBytes(fixture, 'streams.md');
    await pool.query(`update documents set status = 'processing', attempts = $2, locked_at = now() - interval '5 minutes' where id = $1`,
      [document.id, MAX_ATTEMPTS]);
    await processNext();
    const d = (await getDocument(document.id))!;
    assert.equal(d.status, 'failed');
    assert.match(d.error!, /gave up/);
  });

  it('two workers never process the same document', async () => {
    const docs = await Promise.all(['a', 'b', 'c', 'd'].map((t) => ingestBytes(Buffer.from(`# ${t}\n\nSome text about ${t}.`), `${t}.md`)));
    const loop = async () => { let n = 0; while (await processNext()) n++; return n; };
    const [x, y] = await Promise.all([loop(), loop()]);
    assert.equal(x + y, docs.length);
    const { rows } = await pool.query(`select status, attempts from documents`);
    assert.ok(rows.every((r) => r.status === 'ready' && r.attempts === 1));
  });

  it('wakes on NOTIFY instead of waiting for the poll', async () => {
    const controller = new AbortController();
    const running = runWorker(controller.signal);
    await new Promise((r) => setTimeout(r, 200)); // let it LISTEN and go idle
    const { document } = await ingestBytes(fixture, 'streams.md');
    const started = Date.now();
    await waitUntil(async () => (await getDocument(document.id))!.status === 'ready', 8_000);
    assert.ok(Date.now() - started < 8_000);
    controller.abort();
    await running;
  });
});

describe('listDocuments', () => {
  it('pages newest first without gaps or repeats, even when timestamps tie', async () => {
    for (let i = 0; i < 7; i++) await ingestBytes(Buffer.from(`doc ${i}`), `${i}.txt`);
    // Force ties so the id tie-breaker in the cursor is exercised.
    await pool.query(`update documents set created_at = date_trunc('second', now()) where title in ('1.txt', '2.txt', '3.txt', '4.txt')`);
    const expected = (await listDocuments(100)).items.map((d) => d.id);
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await listDocuments(2, cursor);
      seen.push(...page.items.map((d) => d.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    assert.equal(expected.length, 7);
    assert.deepEqual(seen, expected);
  });

  it('rejects a tampered cursor', async () => {
    await assert.rejects(listDocuments(2, 'bm9wZQ'), /invalid cursor/);
  });
});
