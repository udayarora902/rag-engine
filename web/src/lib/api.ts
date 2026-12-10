// Types mirror the API's responses (src/app.ts, src/answer.ts, src/search.ts in the repo root).

export interface Source {
  n: number;
  chunkId: number;
  documentId: string;
  documentTitle: string;
  sourceUri: string;
  headingPath: string[];
  page: number | null;
  quotes: string[];
}

export interface Passage {
  chunkId: number;
  documentTitle: string;
  headingPath: string[];
  rerankScore: number;
  searchRank: number;
}

export interface Answer {
  question: string;
  answer: string;
  answered: boolean;
  sources: Source[];
  passages: Passage[];
  model: string | null;
  usage: { inputTokens: number; outputTokens: number } | null;
  cached: { question: string; similarity: number } | null;
  timings: { retrieveMs: number; rerankMs: number; generateMs: number; totalMs: number };
}

export interface SearchResult {
  chunkId: number;
  documentId: string;
  documentTitle: string;
  sourceUri: string;
  headingPath: string[];
  content: string;
  page: number | null;
  score: number;
  vectorRank: number | null;
  keywordRank: number | null;
}

export type DocumentStatus = 'queued' | 'processing' | 'ready' | 'failed';

export interface RagDocument {
  id: string;
  title: string;
  sourceType: 'upload' | 'url';
  sourceUri: string;
  format: string;
  byteSize: number;
  status: DocumentStatus;
  error: string | null;
  chunkCount: number;
  createdAt: string;
  updatedAt: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const BASE = '/api/rag';

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, init);
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection.');
  }
  const body = (await res.json().catch(() => null)) as ({ error?: string } & T) | null;
  if (!res.ok) {
    // A proxy with no API behind it answers 500 or 502 without our JSON shape.
    const message = body?.error ?? (res.status >= 500 ? 'The RAG Engine API is not running. Start it with npm start.' : `Request failed (${res.status})`);
    throw new ApiError(res.status, message);
  }
  return body as T;
}

export function ask(question: string, signal?: AbortSignal): Promise<Answer> {
  return call('/v1/answers', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question }),
    signal,
  });
}

export function search(q: string, limit = 8, signal?: AbortSignal): Promise<{ results: SearchResult[]; tookMs: number }> {
  return call(`/v1/search?${new URLSearchParams({ q, limit: String(limit) })}`, { signal });
}

export function listDocuments(): Promise<{ items: RagDocument[]; nextCursor: string | null }> {
  return call('/v1/documents?limit=100', { cache: 'no-store' });
}

export function addUrl(url: string): Promise<RagDocument> {
  return call('/v1/documents', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
  });
}

export function addFile(file: File): Promise<RagDocument> {
  const form = new FormData();
  form.append('file', file);
  return call('/v1/documents', { method: 'POST', body: form });
}

/** "Stream > Writable streams > writable.write()" without the document title repeated. */
export function sectionPath(headingPath: string[]): string {
  return headingPath.slice(1).join(' › ') || 'Introduction';
}
