import { migrate, pool } from './db.ts';
import { log } from './log.ts';

try {
  const applied = await migrate();
  log.info({ applied }, applied.length ? 'migrations applied' : 'database is up to date');
} catch (err) {
  log.error({ err }, 'migration failed');
  process.exitCode = 1;
} finally {
  await pool.end();
}
