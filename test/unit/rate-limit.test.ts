import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FastifyRequest } from 'fastify';
import { HttpError } from '../../src/errors.ts';
import { rateLimit } from '../../src/rate-limit.ts';

const from = (ip: string) => ({ ip }) as FastifyRequest;

describe('rateLimit', () => {
  it('allows the budget, then refuses with a retry-after until the window ends', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const limit = rateLimit(2, 60_000);
    await limit(from('a'));
    await limit(from('a'));
    await assert.rejects(limit(from('a')), (err: HttpError) => err.status === 429 && err.headers['retry-after'] === '60');
    await limit(from('b')); // separate budget
    t.mock.timers.tick(60_000);
    await limit(from('a')); // new window
  });

  it('is off at 0', async () => {
    const limit = rateLimit(0);
    for (let i = 0; i < 100; i++) await limit(from('a'));
  });
});
