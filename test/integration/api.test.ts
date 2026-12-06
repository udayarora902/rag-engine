import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';
import type { InjectOptions } from 'fastify';
import { buildApp } from '../../src/app.ts';
import { pool } from '../../src/db.ts';
import { resetDatabase } from './helpers.ts';

beforeEach(resetDatabase);
after(() => pool.end());

function multipart(name: string, content: string | Buffer, type = 'text/markdown') {
  const boundary = '----rag-engine-test';
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`),
    Buffer.isBuffer(content) ? content : Buffer.from(content),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload: body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

describe('API', () => {
  it('reports health', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    assert.equal(res.statusCode, 200);
    await app.close();
  });

  it('accepts an upload with 202, returns 200 for a duplicate, and serves its status', async () => {
    const app = await buildApp({ ingestToken: undefined });
    const first = await app.inject({ method: 'POST', url: '/v1/documents', ...multipart('notes.md', '# Notes\n\nHello.') });
    assert.equal(first.statusCode, 202);
    const doc = first.json();
    assert.equal(doc.status, 'queued');
    assert.equal(doc.format, 'markdown');
    assert.equal(first.headers.location, `/v1/documents/${doc.id}`);
    assert.equal(doc.contentHash, undefined, 'internal fields stay internal');

    const dup = await app.inject({ method: 'POST', url: '/v1/documents', ...multipart('again.md', '# Notes\n\nHello.') });
    assert.equal(dup.statusCode, 200);
    assert.equal(dup.json().id, doc.id);

    const got = await app.inject({ method: 'GET', url: `/v1/documents/${doc.id}` });
    assert.equal(got.statusCode, 200);
    assert.equal(got.json().title, 'notes.md');

    const list = await app.inject({ method: 'GET', url: '/v1/documents?limit=10' });
    assert.equal(list.json().items.length, 1);
    await app.close();
  });

  it('validates input', async () => {
    const app = await buildApp({ ingestToken: undefined });
    const cases: [InjectOptions, number][] = [
      [{ method: 'GET', url: '/v1/documents/not-a-uuid' }, 400],
      [{ method: 'GET', url: '/v1/documents/00000000-0000-4000-8000-000000000000' }, 404],
      [{ method: 'GET', url: '/v1/documents?limit=1000' }, 400],
      [{ method: 'GET', url: '/v1/documents?cursor=garbage' }, 400],
      [{ method: 'POST', url: '/v1/documents', payload: {} }, 400],
      [{ method: 'POST', url: '/v1/documents', payload: { url: 42 } }, 400],
      [{ method: 'POST', url: '/v1/documents', payload: { url: 'file:///etc/passwd' } }, 400],
      [{ method: 'POST', url: '/v1/documents', payload: { url: 'http://169.254.169.254/latest/meta-data/' } }, 400],
      [{ method: 'POST', url: '/v1/documents', payload: { url: 'http://localhost/' } }, 400],
      [{ method: 'POST', url: '/v1/documents', payload: '{bad json', headers: { 'content-type': 'application/json' } }, 400],
      [{ method: 'POST', url: '/v1/documents', ...multipart('empty.md', '') }, 400],
      [{ method: 'POST', url: '/v1/documents', ...multipart('pic.png', Buffer.from([0x89, 0x50, 0, 0, 0]), 'image/png') }, 415],
    ];
    for (const [req, status] of cases) {
      const res = await app.inject(req);
      assert.equal(res.statusCode, status, `${req.method} ${req.url} ${JSON.stringify(req.payload ?? '').slice(0, 60)} -> ${res.body}`);
      assert.ok(res.json().error, 'errors carry a message');
    }
    await app.close();
  });

  it('rejects uploads over the size limit with 413', async () => {
    const app = await buildApp({ ingestToken: undefined, maxUploadBytes: 1024 });
    const res = await app.inject({ method: 'POST', url: '/v1/documents', ...multipart('big.txt', 'x'.repeat(4096), 'text/plain') });
    assert.equal(res.statusCode, 413);
    const { rows } = await pool.query('select count(*)::int as n from documents');
    assert.equal(rows[0].n, 0);
    await app.close();
  });

  it('requires the token for writes when one is configured', async () => {
    const app = await buildApp({ ingestToken: 's3cret-token' });
    const upload = () => multipart('n.md', '# N\n\nx');
    assert.equal((await app.inject({ method: 'POST', url: '/v1/documents', ...upload() })).statusCode, 401);
    const wrong = upload();
    assert.equal((await app.inject({ method: 'POST', url: '/v1/documents', ...wrong, headers: { ...wrong.headers, authorization: 'Bearer nope' } })).statusCode, 401);
    const right = upload();
    assert.equal((await app.inject({ method: 'POST', url: '/v1/documents', ...right, headers: { ...right.headers, authorization: 'Bearer s3cret-token' } })).statusCode, 202);
    // Reads stay open.
    assert.equal((await app.inject({ method: 'GET', url: '/v1/documents' })).statusCode, 200);
    await app.close();
  });

  it('never leaks internal errors', async () => {
    const app = await buildApp({ ingestToken: undefined });
    app.get('/boom', async () => { throw new Error('password=hunter2 at db.internal:5432'); });
    const res = await app.inject({ method: 'GET', url: '/boom' });
    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.json(), { error: 'internal error' });
    await app.close();
  });
});
