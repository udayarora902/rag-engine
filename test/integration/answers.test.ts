import Anthropic from '@anthropic-ai/sdk';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, describe, it } from 'node:test';
import { answer } from '../../src/answer.ts';
import { buildApp } from '../../src/app.ts';
import { pool } from '../../src/db.ts';
import { warmUp } from '../../src/embed.ts';
import { HttpError } from '../../src/errors.ts';
import { ingestBytes } from '../../src/ingest/sources.ts';
import { warmUpReranker } from '../../src/rerank.ts';
import { processNext } from '../../src/worker.ts';
import { fakeClaude, message } from '../support/fake-claude.ts';
import { resetDatabase } from './helpers.ts';

const fixture = (name: string) => readFile(new URL(`../fixtures/${name}`, import.meta.url));
let fsDoc: string;
let streamsDoc: string;

before(async () => {
  await Promise.all([warmUp(), warmUpReranker()]);
  await resetDatabase();
  fsDoc = (await ingestBytes(await fixture('fs.md'), 'fs.md')).document.id;
  streamsDoc = (await ingestBytes(await fixture('streams.md'), 'streams.md')).document.id;
  while (await processNext());
});
beforeEach(() => pool.query('truncate answer_cache'));
after(() => pool.end());

const rejectsWith = (status: number) => (err: unknown) => err instanceof HttpError && err.status === status;

describe('answers', () => {
  it('reranks, sends the best passages to Claude and cites the chunk it quoted', async () => {
    const claude = fakeClaude();
    const a = await answer('what should I do when write() returns false?', {}, claude.create);

    assert.equal(claude.calls.length, 1);
    assert.equal(a.passages[0]!.headingPath.at(-1), 'Backpressure', 'the reranker puts the answering section first');
    assert.ok(a.passages.length <= 8);
    assert.equal(a.answer, 'From the docs.[1]');
    assert.equal(a.answered, true);
    assert.equal(a.sources[0]!.chunkId, a.passages[0]!.chunkId);
    assert.equal(a.sources[0]!.documentId, streamsDoc);
    assert.equal(a.cached, null);
    assert.equal(a.model, 'claude-test');
    for (const k of ['retrieveMs', 'rerankMs', 'generateMs', 'totalMs'] as const) assert.ok(a.timings[k] >= 0);
  });

  it('serves an exact repeat from the cache without calling Claude', async () => {
    const claude = fakeClaude();
    const first = await answer('How do I read a whole file?', {}, claude.create);
    const again = await answer('  how do i read a WHOLE file ', {}, claude.create);
    assert.equal(claude.calls.length, 1);
    assert.deepEqual(again.cached, { question: 'How do I read a whole file?', similarity: 1 });
    assert.equal(again.answer, first.answer);
    const { rows } = await pool.query<{ hits: number }>('select hits from answer_cache');
    assert.equal(rows[0]!.hits, 1);
  });

  it('reuses an answer for a reworded question that retrieves the same passages', async () => {
    const claude = fakeClaude();
    await answer('what should I do when write() returns false?', {}, claude.create);
    const similar = await answer('what does it mean when write returns false', {}, claude.create);
    assert.equal(claude.calls.length, 1);
    assert.ok(similar.cached && similar.cached.similarity < 1 && similar.cached.similarity >= 0.9);
  });

  it('does not reuse an answer for a similar question about something else', async () => {
    const claude = fakeClaude();
    await answer('how do I read a whole file into memory?', {}, claude.create);
    const other = await answer('how do I watch a directory for changes?', {}, claude.create);
    assert.equal(other.cached, null);
    assert.equal(claude.calls.length, 2);
  });

  it('keeps answers for different document filters apart', async () => {
    const claude = fakeClaude();
    await answer('how do I read a whole file?', {}, claude.create);
    const scoped = await answer('how do I read a whole file?', { documentIds: [fsDoc] }, claude.create);
    assert.equal(scoped.cached, null);
    assert.ok(scoped.passages.length > 0);
    const sent = claude.calls[1]!.messages[0]!.content as Array<{ type: string; source?: string }>;
    const ids = sent.filter((b) => b.type === 'search_result').map((b) => Number(b.source!.slice('chunk:'.length)));
    const { rows } = await pool.query<{ document_id: string }>('select distinct document_id from chunks where id = any($1)', [ids]);
    assert.deepEqual(rows.map((r) => r.document_id), [fsDoc]);
  });

  it('skips the cache when asked to', async () => {
    const claude = fakeClaude();
    await answer('how do I read a whole file?', { cache: false }, claude.create);
    await answer('how do I read a whole file?', { cache: false }, claude.create);
    assert.equal(claude.calls.length, 2);
    const { rows } = await pool.query('select 1 from answer_cache');
    assert.equal(rows.length, 0);
  });

  it('forgets cached answers once the corpus changes', async () => {
    const claude = fakeClaude();
    await answer('how do I read a whole file?', {}, claude.create);
    const extra = await ingestBytes(Buffer.from('# Notes\n\nfs.readFile reads the whole file.\n'), 'notes.md');
    while (await processNext());
    const after = await answer('how do I read a whole file?', {}, claude.create);
    assert.equal(after.cached, null);
    assert.equal(claude.calls.length, 2);
    const { rows } = await pool.query('select 1 from answer_cache');
    assert.equal(rows.length, 1, 'the entry for the old corpus is pruned');
    await pool.query('delete from documents where id = $1', [extra.document.id]);
  });

  it('does not cache an answer whose corpus changed while it was being written', async () => {
    let extraId = '';
    const claude = fakeClaude((params) => {
      void params;
      return message([{ text: 'Answer.' }]);
    });
    const slow = async (params: Parameters<typeof claude.create>[0]) => {
      extraId = (await ingestBytes(Buffer.from('# Late\n\nA document that lands mid-answer.\n'), 'late.md')).document.id;
      while (await processNext());
      return claude.create(params);
    };
    await answer('how do I read a whole file?', {}, slow);
    const { rows } = await pool.query('select 1 from answer_cache');
    assert.equal(rows.length, 0);
    await pool.query('delete from documents where id = $1', [extraId]);
  });

  it('marks an answer that cites nothing as not answered', async () => {
    const claude = fakeClaude(() => message([{ text: 'The documents do not cover this.' }]));
    const a = await answer('what is the capital of France?', {}, claude.create);
    assert.equal(a.answered, false);
    assert.deepEqual(a.sources, []);
  });

  it('returns 422 for a refusal and does not cache it', async () => {
    const claude = fakeClaude(() => message([], 'refusal'));
    await assert.rejects(answer('how do I read a whole file?', {}, claude.create), rejectsWith(422));
    const { rows } = await pool.query('select 1 from answer_cache');
    assert.equal(rows.length, 0);
  });

  it('returns 503 when Claude credentials are missing', async () => {
    const claude = fakeClaude(() => {
      throw new Anthropic.AnthropicError('Could not resolve authentication method');
    });
    await assert.rejects(answer('how do I read a whole file?', {}, claude.create), rejectsWith(503));
  });

  it('answers without calling Claude when nothing has been ingested', async () => {
    const claude = fakeClaude();
    const a = await answer('anything?', { documentIds: ['00000000-0000-0000-0000-000000000000'] }, claude.create);
    assert.equal(a.answered, false);
    assert.equal(claude.calls.length, 0);
  });
});

describe('POST /v1/answers', () => {
  it('answers, validates the body and requires the answer token when set', async () => {
    const claude = fakeClaude();
    const app = await buildApp({ answerToken: 'secret', createMessage: claude.create });
    const post = (payload: Record<string, unknown>, token?: string) =>
      app.inject({ method: 'POST', url: '/v1/answers', payload, headers: token ? { authorization: `Bearer ${token}` } : {} });

    assert.equal((await post({ question: 'how do I read a file?' })).statusCode, 401);
    assert.equal((await post({ question: 'how do I read a file?' }, 'wrong')).statusCode, 401);
    assert.equal((await post({ question: '' }, 'secret')).statusCode, 400);
    assert.equal((await post({ question: '   ' }, 'secret')).statusCode, 400);
    assert.equal((await post({ question: 'x'.repeat(501) }, 'secret')).statusCode, 400);
    assert.equal((await post({ question: 'q', documentIds: ['not-a-uuid'] }, 'secret')).statusCode, 400);

    const res = await post({ question: 'how do I read a whole file?' }, 'secret');
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.answered, true);
    assert.equal(body.sources[0].n, 1);
    assert.equal(claude.calls.length, 1);
    await app.close();
  });

  it('is open when no answer token is configured', async () => {
    const app = await buildApp({ answerToken: undefined, createMessage: fakeClaude().create });
    const res = await app.inject({ method: 'POST', url: '/v1/answers', payload: { question: 'how do I read a file?' } });
    assert.equal(res.statusCode, 200);
    await app.close();
  });
});
