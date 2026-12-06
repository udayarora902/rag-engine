import { readFile, stat } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { config } from './config.ts';
import { pool } from './db.ts';
import { getDocument, type Document } from './documents.ts';
import { HttpError } from './errors.ts';
import { ingestBytes, ingestUrl } from './ingest/sources.ts';

// Node.js API docs, pinned to a release so the corpus (and later the evals) never drift.
const NODE_DOCS_TAG = 'v22.11.0';
const NODE_DOCS = ['fs', 'path', 'events', 'stream', 'buffer', 'http', 'process', 'child_process', 'worker_threads', 'crypto', 'url', 'timers'];

const usage = `usage:
  npm run ingest -- [--wait] <file-or-url>...   queue files or URLs
  npm run seed   -- [--wait]                    queue the Node.js API docs (${NODE_DOCS_TAG})`;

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

const { values, positionals } = parseArgs({ allowPositionals: true, options: { wait: { type: 'boolean' } } });
const [command, ...rest] = positionals;

try {
  let sources: string[];
  if (command === 'ingest' && rest.length) sources = rest;
  else if (command === 'seed') {
    sources = NODE_DOCS.map((n) => `https://raw.githubusercontent.com/nodejs/node/${NODE_DOCS_TAG}/doc/api/${n}.md`);
  } else {
    console.error(usage);
    process.exit(2);
  }
  const docs: Document[] = [];
  // One at a time: polite to the remote host and keeps memory flat.
  for (const s of sources) {
    const d = await ingestOne(s);
    if (d) docs.push(d);
  }
  const unfinished = docs.filter((d) => d.status === 'queued' || d.status === 'processing').map((d) => d.id);
  if (values.wait && unfinished.length) await waitFor(unfinished);
} finally {
  await pool.end();
}
