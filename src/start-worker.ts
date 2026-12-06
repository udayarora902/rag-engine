import { pool } from './db.ts';
import { warmUp } from './embed.ts';
import { log } from './log.ts';
import { runWorker } from './worker.ts';

const controller = new AbortController();
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, () => {
    log.info('finishing the current document, then stopping');
    controller.abort();
  });
}

log.info('loading embedding model');
await warmUp();
log.info('worker started');
await runWorker(controller.signal);
await pool.end();
log.info('worker stopped');
