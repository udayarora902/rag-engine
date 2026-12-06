import { buildApp } from './app.ts';
import { config } from './config.ts';
import { pool } from './db.ts';

const app = await buildApp();
await app.listen({ host: config.host, port: config.port });

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, async () => {
    await app.close(); // stop accepting, finish in-flight requests
    await pool.end();
  });
}
