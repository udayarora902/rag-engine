import type { FastifyRequest } from 'fastify';
import { HttpError } from './errors.ts';

/**
 * Fixed-window limit per client IP, kept in memory. Enough for one API process; several
 * processes behind a load balancer would each count separately.
 */
export function rateLimit(perMinute: number, windowMs = 60_000) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  let nextSweep = 0;

  return async (req: FastifyRequest) => {
    if (perMinute <= 0) return;
    const now = Date.now();
    // Drop finished windows now and then, so memory stays bounded by active clients.
    if (now >= nextSweep) {
      for (const [ip, w] of hits) if (w.resetAt <= now) hits.delete(ip);
      nextSweep = now + windowMs;
    }
    let w = hits.get(req.ip);
    if (!w || w.resetAt <= now) {
      w = { count: 0, resetAt: now + windowMs };
      hits.set(req.ip, w);
    }
    w.count += 1;
    if (w.count > perMinute) {
      const retryAfter = Math.ceil((w.resetAt - now) / 1000);
      throw new HttpError(429, `too many requests, try again in ${retryAfter} s`, { 'retry-after': String(retryAfter) });
    }
  };
}
