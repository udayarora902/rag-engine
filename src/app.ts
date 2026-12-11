import multipart from '@fastify/multipart';
import { answer, type CreateMessage } from './answer.ts';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { timingSafeEqual } from 'node:crypto';
import { config } from './config.ts';
import { pool } from './db.ts';
import { deleteDocument, getDocument, listDocuments, type Document } from './documents.ts';
import { HttpError } from './errors.ts';
import { ingestBytes, ingestUrl } from './ingest/sources.ts';
import { log } from './log.ts';
import { rateLimit } from './rate-limit.ts';
import { search, type SearchMode } from './search.ts';

export interface AppOptions {
  ingestToken?: string;
  answerToken?: string;
  maxUploadBytes?: number;
  /** Requests per minute per client IP; 0 turns the limit off. */
  answerRateLimit?: number;
  ingestRateLimit?: number;
  /** Replaces the Claude call, for tests. */
  createMessage?: CreateMessage;
}

function serialize(d: Document) {
  return { ...d, createdAt: d.createdAt.toISOString(), updatedAt: d.updatedAt.toISOString() };
}

export async function buildApp(opts: AppOptions = {}) {
  const ingestToken = 'ingestToken' in opts ? opts.ingestToken : config.ingestToken;
  const maxUploadBytes = opts.maxUploadBytes ?? config.maxUploadBytes;

  // trustProxy: the web app forwards the browser's address in X-Forwarded-For, so rate
  // limits count browsers rather than the proxy. Only trusted from TRUST_PROXY addresses.
  const app = Fastify({ loggerInstance: log, bodyLimit: 64 * 1024, trustProxy: config.trustProxy });
  await app.register(multipart, { limits: { fileSize: maxUploadBytes, files: 1, fields: 2, parts: 3 } });

  const answerToken = 'answerToken' in opts ? opts.answerToken : config.answerToken;

  const tokenCheck = (token: string | undefined) => async (req: FastifyRequest) => {
    if (!token) return;
    const given = Buffer.from(req.headers.authorization?.replace(/^Bearer /i, '') ?? '');
    const expected = Buffer.from(token);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new HttpError(401, 'missing or invalid token');
    }
  };
  const requireToken = tokenCheck(ingestToken);
  const requireAnswerToken = tokenCheck(answerToken);
  const limitAnswers = rateLimit(opts.answerRateLimit ?? config.answerRateLimit);
  const limitIngest = rateLimit(opts.ingestRateLimit ?? config.ingestRateLimit);

  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('cache-control', reply.getHeader('cache-control') ?? 'no-store');
  });

  app.setErrorHandler((err: Error & { statusCode?: number; validation?: unknown }, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).headers(err.headers).send({ error: err.message });
    // Fastify's own client errors: validation, body too large, bad content type.
    if (err.statusCode && err.statusCode < 500) {
      return reply.code(err.statusCode).send({ error: err.message });
    }
    req.log.error({ err }, 'request failed');
    return reply.code(500).send({ error: 'internal error' });
  });

  app.get('/healthz', async (_req, reply) => {
    try {
      await pool.query('select 1');
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });

  app.post('/v1/documents', { preHandler: [requireToken, limitIngest] }, async (req: FastifyRequest, reply: FastifyReply) => {
    let result;
    if (req.isMultipart()) {
      const file = await req.file();
      if (!file) throw new HttpError(400, 'expected a file field');
      const body = await file.toBuffer(); // throws a 413 past the size limit
      result = await ingestBytes(body, file.filename, file.mimetype);
    } else {
      const url = (req.body as { url?: unknown } | undefined)?.url;
      if (typeof url !== 'string' || url.length === 0 || url.length > 2048) {
        throw new HttpError(400, 'send a multipart file upload or JSON {"url": "https://..."}');
      }
      result = await ingestUrl(url);
    }
    const { document, created } = result;
    return reply
      .code(created ? 202 : 200)
      .header('location', `/v1/documents/${document.id}`)
      .send(serialize(document));
  });

  app.get<{ Params: { id: string } }>('/v1/documents/:id', {
    schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } }, required: ['id'] } },
  }, async (req) => {
    const document = await getDocument(req.params.id);
    if (!document) throw new HttpError(404, 'document not found');
    return serialize(document);
  });

  app.delete<{ Params: { id: string } }>('/v1/documents/:id', {
    preHandler: requireToken,
    schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } }, required: ['id'] } },
  }, async (req, reply) => {
    if (!(await deleteDocument(req.params.id))) throw new HttpError(404, 'document not found');
    return reply.code(204).send();
  });

  app.get<{ Querystring: { limit: number; cursor?: string } }>('/v1/documents', {
    schema: {
      querystring: {
        type: 'object',
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
          cursor: { type: 'string', maxLength: 200 },
        },
        additionalProperties: false,
      },
    },
  }, async (req) => {
    const page = await listDocuments(req.query.limit, req.query.cursor);
    return { items: page.items.map(serialize), nextCursor: page.nextCursor };
  });

  app.get<{ Querystring: { q: string; limit: number; mode: SearchMode; documentId?: string[] } }>('/v1/search', {
    schema: {
      querystring: {
        type: 'object',
        properties: {
          q: { type: 'string', minLength: 1, maxLength: 500 },
          limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
          mode: { type: 'string', enum: ['hybrid', 'vector', 'keyword'], default: 'hybrid' },
          // Repeat to filter by several documents: ?documentId=a&documentId=b
          documentId: { type: 'array', items: { type: 'string', format: 'uuid' }, maxItems: 20 },
        },
        required: ['q'],
        additionalProperties: false,
      },
    },
  }, async (req) => {
    const q = req.query.q.trim();
    if (!q) throw new HttpError(400, 'q must not be blank');
    const started = performance.now();
    const results = await search(q, { limit: req.query.limit, mode: req.query.mode, documentIds: req.query.documentId });
    return { query: q, mode: req.query.mode, tookMs: Math.round(performance.now() - started), results };
  });

  app.post<{ Body: { question: string; documentIds?: string[]; cache: boolean } }>('/v1/answers', {
    preHandler: [requireAnswerToken, limitAnswers],
    schema: {
      body: {
        type: 'object',
        properties: {
          question: { type: 'string', minLength: 1, maxLength: 500 },
          documentIds: { type: 'array', items: { type: 'string', format: 'uuid' }, maxItems: 20 },
          // false skips reading and writing the cache.
          cache: { type: 'boolean', default: true },
        },
        required: ['question'],
        additionalProperties: false,
      },
    },
  }, async (req) => {
    const { question, documentIds, cache } = req.body;
    return answer(question, { documentIds, cache }, opts.createMessage);
  });

  return app;
}
