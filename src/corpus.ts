// The Node.js API docs `npm run seed` ingests, pinned to a release so the
// corpus, and the evals written against it, never drift.
export const NODE_DOCS_TAG = 'v22.11.0';
const NODE_DOCS = ['fs', 'path', 'events', 'stream', 'buffer', 'http', 'process', 'child_process', 'worker_threads', 'crypto', 'url', 'timers'];

export const SEED_URLS = NODE_DOCS.map(
  (n) => `https://raw.githubusercontent.com/nodejs/node/${NODE_DOCS_TAG}/doc/api/${n}.md`,
);
