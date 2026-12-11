function num(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Error(`${name} must be a number from ${min} to ${max}, got "${raw}"`);
  }
  return n;
}

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

function effort(): Effort {
  const raw = process.env.ANSWER_EFFORT || 'medium';
  if (!(EFFORTS as readonly string[]).includes(raw)) {
    throw new Error(`ANSWER_EFFORT must be one of ${EFFORTS.join(', ')}, got "${raw}"`);
  }
  return raw as Effort;
}

function provider(): 'api' | 'cli' {
  const raw = process.env.ANSWER_PROVIDER || 'api';
  if (raw !== 'api' && raw !== 'cli') throw new Error(`ANSWER_PROVIDER must be api or cli, got "${raw}"`);
  return raw;
}

function int(name: string, fallback: number, min = 1): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) {
    throw new Error(`${name} must be an integer >= ${min}, got "${raw}"`);
  }
  return n;
}

export const config = {
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://localhost:5432/rag_engine',
  host: process.env.HOST ?? '127.0.0.1',
  port: int('PORT', 3000),
  // When set, write endpoints require `Authorization: Bearer <token>`.
  ingestToken: process.env.INGEST_TOKEN || undefined,
  maxUploadBytes: int('MAX_UPLOAD_MB', 20) * 1024 * 1024,
  // Requests per minute per client IP. 0 turns a limit off.
  answerRateLimit: int('ANSWER_RATE_LIMIT', 10, 0),
  ingestRateLimit: int('INGEST_RATE_LIMIT', 30, 0),
  // Addresses allowed to set X-Forwarded-For (the web app), comma separated.
  trustProxy: (process.env.TRUST_PROXY ?? '127.0.0.1,::1').split(',').map((s) => s.trim()).filter(Boolean),
  maxChunksPerDocument: int('MAX_CHUNKS_PER_DOCUMENT', 5000),
  modelCacheDir: process.env.MODEL_CACHE_DIR ?? '.cache/models',
  logLevel: process.env.LOG_LEVEL ?? 'info',
  // When set, POST /v1/answers requires `Authorization: Bearer <token>`. Every
  // uncached answer is a paid Claude call, so set it before exposing the API.
  answerToken: process.env.ANSWER_TOKEN || undefined,
  answerModel: process.env.ANSWER_MODEL || 'claude-opus-5-5',
  // api: the Anthropic API (ANTHROPIC_API_KEY). cli: the Claude Code CLI signed in on this
  // machine, for local use on a Claude subscription.
  answerProvider: provider(),
  answerEffort: effort(),
  // Cosine similarity a new question needs to an answered one before the cache
  // checks whether both retrieve the same passages.
  cacheSimilarity: num('CACHE_SIMILARITY', 0.9, 0.5, 1),
};
