import { readFile, stat } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { answer } from './answer.ts';
import { config } from './config.ts';
import { NODE_DOCS_TAG, SEED_URLS } from './corpus.ts';
import { pool } from './db.ts';
import { deleteDocument, getDocument, type Document } from './documents.ts';
import { HttpError } from './errors.ts';
import { ingestBytes, ingestUrl } from './ingest/sources.ts';
import { search, type SearchMode } from './search.ts';


const usage = `usage:
  npm run ingest -- [--wait] <file-or-url>...   queue files or URLs
  npm run seed   -- [--wait]                    queue the Node.js API docs (${NODE_DOCS_TAG})
  npm run search -- [--mode hybrid|vector|keyword] [--limit n] <question>
  npm run ask    -- [--no-cache] <question>              answer from your documents with Claude
  npm run delete -- <document-id>...            delete documents with their chunks`;

async function ingestOne(source: string): Promise<Document | null> {
  try {
    let result;
    if (/^https?:\/\//i.test(source)) {
      result = await ingestUrl(source);
    } else {
      const info = await stat(source);
      if (!info.isFile()) throw new HttpError(400, 'not a file');
      if (info.size > config.maxUploadBytes) throw new HttpError(413, `larger than ${config.maxUploadBytes / 1024 / 1024} MB`);
      result = await ingestBytes(await readFile(source), source);
    }
    const { document, created } = result;
    console.log(`${created ? 'queued ' : 'exists '} ${document.id}  ${source}`);
    return document;
  } catch (err) {
    console.error(`failed   ${source}: ${(err as Error).message}`);
    process.exitCode = 1;
    return null;
  }
}

async function waitFor(ids: string[]): Promise<void> {
  const pending = new Set(ids);
  console.log(`waiting for ${pending.size} document(s); is the worker running? (npm run worker)`);
  while (pending.size) {
    await new Promise((r) => setTimeout(r, 1000));
    for (const id of pending) {
      const d = await getDocument(id);
      if (!d || d.status === 'ready' || d.status === 'failed') {
        pending.delete(id);
        if (d?.status === 'failed') process.exitCode = 1;
        console.log(d ? `${d.status.padEnd(7)} ${d.id}  ${d.chunkCount} chunks  ${d.error ?? d.title}` : `deleted ${id}`);
      }
    }
  }
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    wait: { type: 'boolean' },
    mode: { type: 'string', default: 'hybrid' },
    limit: { type: 'string', default: '5' },
    'no-cache': { type: 'boolean' },
  },
});
const [command, ...rest] = positionals;

async function runSearch(question: string): Promise<void> {
  const mode = values.mode as SearchMode;
  const limit = Number(values.limit);
  if (!['hybrid', 'vector', 'keyword'].includes(mode) || !Number.isInteger(limit) || limit < 1 || limit > 50) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  const results = await search(question, { mode, limit });
  if (!results.length) console.log('no results');
  results.forEach((r, i) => {
    const ranks = `vector ${r.vectorRank ?? '-'}, keyword ${r.keywordRank ?? '-'}`;
    console.log(`\n${i + 1}. ${r.documentTitle} > ${r.headingPath.slice(1).join(' > ') || '(top)'}  [${ranks}]`);
    console.log(`   ${r.content.replace(/\s+/g, ' ').slice(0, 200)}${r.content.length > 200 ? '...' : ''}`);
  });
}

async function runAsk(question: string): Promise<void> {
  try {
    const a = await answer(question, { cache: !values['no-cache'] });
    console.log(`\n${a.answer}\n`);
    for (const s of a.sources) {
      console.log(`[${s.n}] ${s.documentTitle} > ${s.headingPath.slice(1).join(' > ') || '(top)'}`);
    }
    const t = a.timings;
    const from = a.cached ? `cache (similarity ${a.cached.similarity})` : a.model ?? 'no model call';
    console.log(`\n${from}; retrieve ${t.retrieveMs} ms, rerank ${t.rerankMs} ms, generate ${t.generateMs} ms, total ${t.totalMs} ms`);
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function runDelete(ids: string[]): Promise<void> {
  for (const id of ids) {
    if (!UUID.test(id)) {
      console.error(`not a document id: ${id}`);
      process.exitCode = 2;
      continue;
    }
    const deleted = await deleteDocument(id);
    console.log(`${deleted ? 'deleted  ' : 'not found'} ${id}`);
    if (!deleted) process.exitCode = 1;
  }
}

async function runIngest(): Promise<void> {
  let sources: string[];
  if (command === 'ingest' && rest.length) sources = rest;
  else if (command === 'seed') {
    sources = SEED_URLS;
  } else {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  const docs: Document[] = [];
  // One at a time: polite to the remote host and keeps memory flat.
  for (const s of sources) {
    const d = await ingestOne(s);
    if (d) docs.push(d);
  }
  const unfinished = docs.filter((d) => d.status === 'queued' || d.status === 'processing').map((d) => d.id);
  if (values.wait && unfinished.length) await waitFor(unfinished);
}

try {
  if (command === 'search' && rest.length) await runSearch(rest.join(' '));
  else if (command === 'ask' && rest.length) await runAsk(rest.join(' '));
  else if (command === 'delete' && rest.length) await runDelete(rest);
  else await runIngest();
} finally {
  await pool.end();
}
