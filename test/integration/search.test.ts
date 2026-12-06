import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { buildApp } from '../../src/app.ts';
import { pool } from '../../src/db.ts';
import { warmUp } from '../../src/embed.ts';
import { ingestBytes } from '../../src/ingest/sources.ts';
import { search } from '../../src/search.ts';
import { processNext } from '../../src/worker.ts';
import { resetDatabase } from './helpers.ts';

let fsDoc: string;
let streamsDoc: string;

// Search tests only read, so ingest the two fixtures once for the whole file.
before(async () => {
  await warmUp();
  await resetDatabase();
  fsDoc = (await ingestBytes(await readFile(new URL('../fixtures/fs.md', import.meta.url)), 'fs.md')).document.id;
  streamsDoc = (await ingestBytes(await readFile(new URL('../fixtures/streams.md', import.meta.url)), 'streams.md')).document.id;
  while (await processNext());
});
after(() => pool.end());

const top = async (q: string, mode?: 'hybrid' | 'vector' | 'keyword') =>
  (await search(q, { mode, limit: 3 }))[0]?.headingPath.at(-1);

describe('search', () => {
  it('finds the answering section for natural-language questions', async () => {
    assert.match((await top('read the whole contents of a file'))!, /fs\.readFile/);
    assert.match((await top('get notified when a directory changes'))!, /fs\.watch/);
    assert.equal(await top('what should I do when write() returns false?'), 'Backpressure');
  });

  it('matches code identifiers by their parts and as a whole', async () => {
    // "Buffering" only ever says `highWaterMark`, so finding it for the spaced
    // phrase proves the split matched. (Backpressure may rank first: its text
    // literally says "high water mark".)
    const spaced = await search('high water mark', { mode: 'keyword' });
    assert.ok(spaced.some((r) => r.headingPath.at(-1) === 'Buffering'), 'split identifier should match');
    assert.equal(await top('highWaterMark', 'keyword'), 'Buffering');
    assert.match((await top('existsSync', 'keyword'))!, /fs\.existsSync/);
  });

  it('weights headings above body text', async () => {
    // "mkdir" appears only in one heading; the section under it must win.
    assert.match((await top('mkdir', 'keyword'))!, /fs\.mkdir/);
  });

  it('reports both ranks and orders by fused score', async () => {
    const results = await search('read the whole contents of a file', { limit: 10 });
    assert.ok(results.length > 0);
    for (let i = 1; i < results.length; i++) assert.ok(results[i - 1]!.score >= results[i]!.score);
    const both = results.find((r) => r.vectorRank !== null && r.keywordRank !== null);
    assert.ok(both, 'some result should be found by both retrievers');
    assert.ok(both.similarity! > 0 && both.similarity! <= 1);
    // RRF with k = 60: score is the sum of 1 / (60 + rank) over the retrievers that found it.
    assert.ok(Math.abs(both.score - (1 / (60 + both.vectorRank!) + 1 / (60 + both.keywordRank!))) < 1e-9);
  });

  it('runs each retriever alone in vector and keyword modes', async () => {
    const vector = await search('file system', { mode: 'vector' });
    assert.ok(vector.length > 0 && vector.every((r) => r.keywordRank === null && r.vectorRank !== null));
    const keyword = await search('file system', { mode: 'keyword' });
    assert.ok(keyword.length > 0 && keyword.every((r) => r.vectorRank === null && r.similarity === null));
  });

  it('falls back to vectors when the question is only stopwords', async () => {
    assert.equal((await search('the of and', { mode: 'keyword' })).length, 0);
    assert.ok((await search('the of and')).length > 0);
  });

  it('treats tsquery syntax in the question as plain text', async () => {
    for (const q of [`!!! & | ( ) :* <-> \\`, `'; drop table chunks; --`, 'fs.readFile() || !stream']) {
      await search(q); // must not throw
    }
    const { rows } = await pool.query('select count(*)::int as n from chunks');
    assert.ok(rows[0].n > 0);
  });

  it('returns nothing for a blank question and respects the limit', async () => {
    assert.deepEqual(await search('   '), []);
    assert.equal((await search('file', { limit: 2 })).length, 2);
  });

  it('filters by document', async () => {
    const onlyStreams = await search('read a file', { documentIds: [streamsDoc], limit: 20 });
    assert.ok(onlyStreams.length > 0);
    assert.ok(onlyStreams.every((r) => r.documentId === streamsDoc));
    const both = await search('read a file', { documentIds: [streamsDoc, fsDoc], limit: 20 });
    assert.ok(both.some((r) => r.documentId === fsDoc));
  });
});

describe('GET /v1/search', () => {
  it('returns results with ranks and timing', async () => {
    const app = await buildApp({ ingestToken: 'secret' });
    const res = await app.inject({ method: 'GET', url: '/v1/search?q=read%20a%20whole%20file&limit=3' });
    assert.equal(res.statusCode, 200, 'search stays open when writes need a token');
    const body = res.json();
    assert.equal(body.mode, 'hybrid');
    assert.equal(body.results.length, 3);
    assert.match(body.results[0].headingPath.at(-1), /fs\.readFile/);
    assert.equal(typeof body.tookMs, 'number');
    for (const key of ['vectorRank', 'keywordRank', 'similarity', 'score', 'documentTitle']) assert.ok(key in body.results[0]);
    await app.close();
  });

  it('accepts repeated documentId filters', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: `/v1/search?q=buffer&documentId=${streamsDoc}&documentId=${fsDoc}` });
    assert.equal(res.statusCode, 200);
    const single = await app.inject({ method: 'GET', url: `/v1/search?q=buffer&documentId=${streamsDoc}` });
    assert.equal(single.statusCode, 200, single.body);
    assert.ok(single.json().results.every((r: { documentId: string }) => r.documentId === streamsDoc));
    await app.close();
  });

  it('validates the query', async () => {
    const app = await buildApp();
    for (const url of ['/v1/search', '/v1/search?q=', '/v1/search?q=%20%20', `/v1/search?q=${'x'.repeat(501)}`,
      '/v1/search?q=a&limit=0', '/v1/search?q=a&limit=51', '/v1/search?q=a&mode=fuzzy',
      '/v1/search?q=a&documentId=nope']) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 400, `${url.slice(0, 60)} -> ${res.statusCode} ${res.body.slice(0, 120)}`);
    }
    await app.close();
  });
});
