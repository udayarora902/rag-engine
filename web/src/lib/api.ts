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
  timings: {
    retrieveMs: number;
    rerankMs: number;
    generateMs: number;
    totalMs: number;
  };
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

export type DocumentStatus = "queued" | "processing" | "ready" | "failed";

export interface RagDocument {
  id: string;
  title: string;
  sourceType: "upload" | "url";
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

const BASE = "/api/rag";

/**
 * The public walkthrough has no API behind it: it replays answers recorded from a real local run
 * (src/demo/recorded.json, made with the API running and ANSWER_PROVIDER=cli). Set at build time.
 */
export const DEMO = process.env.NEXT_PUBLIC_DEMO === "1";

export interface Recording {
  recordedAt: string;
  documents: RagDocument[];
  items: { question: string; answer: Answer }[];
}

let recording: Promise<Recording> | null = null;
export function loadRecording(): Promise<Recording> {
  recording ??= import("@/demo/recorded.json").then(
    (m) => m.default as unknown as Recording,
    () => {
      // Offline or a dropped chunk: forget the failure so the next try loads it again.
      recording = null;
      throw new ApiError(0, "Could not load the recorded answers. Check your connection and try again.");
    },
  );
  return recording;
}

const norm = (q: string) =>
  q
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Status for a question the walkthrough has no recording of. */
export const NOT_RECORDED = 404;

async function replay<T>(
  pick: (r: Recording) => T | undefined,
  signal?: AbortSignal,
  pauseMs = 700,
): Promise<T> {
  const r = await loadRecording();
  const value = pick(r);
  if (value === undefined)
    throw new ApiError(
      NOT_RECORDED,
      "This walkthrough replays recorded questions only. Pick one of them, or run RAG Engine locally to ask your own.",
    );
  // A short pause so the reading state shows; the real timings are printed with the answer.
  await new Promise((res, rej) => {
    const t = setTimeout(res, pauseMs);
    signal?.addEventListener(
      "abort",
      () => (clearTimeout(t), rej(new DOMException("aborted", "AbortError"))),
    );
  });
  return value;
}

const find = (r: Recording, q: string) =>
  r.items.find((i) => norm(i.question) === norm(q));

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, init);
  } catch {
    throw new ApiError(0, "Could not reach the server. Check your connection.");
  }
  const body = (await res.json().catch(() => null)) as
    ({ error?: string } & T) | null;
  if (!res.ok) {
    // A proxy with no API behind it answers 500 or 502 without our JSON shape.
    const message =
      body?.error ??
      (res.status >= 500
        ? "The RAG Engine API is not running. Start it with npm start."
        : `Request failed (${res.status})`);
    throw new ApiError(res.status, message);
  }
  return body as T;
}

export function ask(
  question: string,
  signal?: AbortSignal,
  instant = false,
): Promise<Answer> {
  if (DEMO)
    return replay((r) => find(r, question)?.answer, signal, instant ? 0 : 700);
  return call("/v1/answers", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question }),
    signal,
  });
}

export function search(
  q: string,
  limit = 8,
  signal?: AbortSignal,
): Promise<{ results: SearchResult[]; tookMs: number }> {
  // The walkthrough never falls back to search (answers are recorded), so it has nothing to replay here.
  if (DEMO)
    return Promise.reject(
      new ApiError(
        NOT_RECORDED,
        "Search is not part of the recorded walkthrough.",
      ),
    );
  return call(
    `/v1/search?${new URLSearchParams({ q, limit: String(limit) })}`,
    { signal },
  );
}

export function listDocuments(): Promise<{
  items: RagDocument[];
  nextCursor: string | null;
}> {
  if (DEMO)
    return loadRecording().then((r) => ({
      items: r.documents,
      nextCursor: null,
    }));
  return call("/v1/documents?limit=100", { cache: "no-store" });
}

export function addUrl(url: string): Promise<RagDocument> {
  return call("/v1/documents", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url }),
  });
}

export function addFile(file: File): Promise<RagDocument> {
  const form = new FormData();
  form.append("file", file);
  return call("/v1/documents", { method: "POST", body: form });
}

export async function deleteDocument(id: string): Promise<void> {
  const res = await fetch(`${BASE}/v1/documents/${encodeURIComponent(id)}`, {
    method: "DELETE",
  }).catch(() => {
    throw new ApiError(0, "Could not reach the server. Check your connection.");
  });
  if (res.status === 204 || res.status === 404) return; // 404: already gone, which is what was asked
  const body = (await res.json().catch(() => null)) as {
    error?: string;
  } | null;
  throw new ApiError(
    res.status,
    body?.error ?? `Delete failed (${res.status})`,
  );
}

/** "Stream > Writable streams > writable.write()" without the document title repeated. */
export function sectionPath(headingPath: string[]): string {
  return headingPath.slice(1).join(" › ") || "Introduction";
}
