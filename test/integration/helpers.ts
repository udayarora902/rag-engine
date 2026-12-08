import { migrate, pool } from '../../src/db.ts';

/** Integration tests own their database: refuse to wipe anything not named *_test. */
export async function resetDatabase(): Promise<void> {
  const { rows } = await pool.query<{ db: string }>('select current_database() as db');
  if (!rows[0]!.db.endsWith('_test')) throw new Error(`refusing to wipe database "${rows[0]!.db}"`);
  await migrate();
  await pool.query('truncate documents, answer_cache cascade');
}

export async function waitUntil(check: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 50));
  }
}
