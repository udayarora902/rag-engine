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
  maxChunksPerDocument: int('MAX_CHUNKS_PER_DOCUMENT', 5000),
  modelCacheDir: process.env.MODEL_CACHE_DIR ?? '.cache/models',
  logLevel: process.env.LOG_LEVEL ?? 'info',
};
