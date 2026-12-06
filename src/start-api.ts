import { buildApp } from './app.ts';
import { config } from './config.ts';
import { pool } from './db.ts';
import { warmUp } from './embed.ts';
import { log } from './log.ts';

const app = await buildApp();
await app.listen({ host: config.host, port: config.port });
// Load the embedding model in the background so the first search isn't slow.
warmUp().then(() => log.info('embedding model loaded'), (err: unknown) => log.error({ err }, 'could not load embedding model'));

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, async () => {
    await app.close(); // stop accepting, finish in-flight requests
    await pool.end();
  });
}
