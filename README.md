# RAG Engine

Ask questions about your documents and get answers that cite the exact passages they came from.

RAG Engine is built in the open, one phase at a time. Each phase is measured before the next one starts.

| Phase | What it adds | Status |
|---|---|---|
| 1. Ingestion | Load Markdown, HTML, PDF and web pages, split them along their headings, embed and store them in Postgres | Done |
| 2. Hybrid search | Keyword and vector search combined into one ranking | Next |
| 3. Answers | Reranking, and answers from Claude with numbered citations | Planned |
| 4. Evals | Recall@k, faithfulness and latency, measured on every change | Planned |
| 5. UI | Ask, ingest and compare eval runs in the browser | Planned |

## What phase 1 does

You give it a file or a URL. It stores the bytes, and a background worker turns them into chunks you can search:

```
upload or URL ──► API ──► documents table ──NOTIFY──► worker
                                                        │
                       parse (Markdown, HTML, PDF, text)│
                       chunk along headings             │
                       embed locally (bge-small-en-v1.5)│
                                                        ▼
                                                  chunks + vectors
```

- **Chunks follow the document's structure.** A chunk never spans two sections, and it keeps its heading trail, such as `Stream > Buffering > Backpressure`. The trail is embedded with the text, so a short paragraph still knows what it is about.
- **No API key needed.** Embeddings run on your CPU with [bge-small-en-v1.5](https://huggingface.co/BAAI/bge-small-en-v1.5), a 34 MB model, downloaded once on first run.
- **One database.** Postgres with pgvector stores documents, chunks and vectors, and also acts as the job queue. There is no Redis to run.
- **Safe to expose.** URL fetching refuses private and cloud-metadata addresses, including through redirects and DNS tricks. Uploads have a size limit, and writes can require a token.

## Quick start

You need Node.js 22.19 or newer and Postgres with the [pgvector](https://github.com/pgvector/pgvector) extension.

```bash
git clone https://github.com/udayarora902/rag-engine.git
cd rag-engine
npm install
cp .env.example .env

# Postgres: either use your own (createdb rag_engine) or run it in Docker
docker compose up -d

npm run migrate
npm run worker        # terminal 1: processes documents
npm start             # terminal 2: API on http://127.0.0.1:3000
npm run seed -- --wait  # terminal 3: ingest the Node.js API docs as a demo corpus
```

The seed ingests 12 pages of the Node.js API docs (pinned to v22.11.0), about 1,800 chunks. They are fetched from the Node.js repository when you run it, not stored here.

## API

```bash
# Upload a file (Markdown, HTML, PDF or plain text, up to 20 MB)
curl -F file=@notes.pdf http://127.0.0.1:3000/v1/documents

# Or point it at a URL
curl -H 'content-type: application/json' \
     -d '{"url": "https://nodejs.org/api/fs.html"}' \
     http://127.0.0.1:3000/v1/documents

# Check progress: status goes queued → processing → ready (or failed, with a reason)
curl http://127.0.0.1:3000/v1/documents/<id>

# List documents, newest first
curl 'http://127.0.0.1:3000/v1/documents?limit=20&cursor=<nextCursor>'
```

| Response | Meaning |
|---|---|
| `202` | New document, queued |
| `200` | Same bytes were already ingested; the existing document is returned |
| `400` | Bad input, including URLs that point at private addresses |
| `401` | `INGEST_TOKEN` is set and the request did not send it |
| `413` | Over the upload limit |
| `415` | Not Markdown, HTML, PDF or text |
| `502` / `504` | The URL could not be fetched, or timed out |

There is also a CLI that works without the API: `npm run ingest -- [--wait] <file-or-url>...`

## Configuration

All settings are environment variables; see [`.env.example`](.env.example).

| Variable | Default | |
|---|---|---|
| `DATABASE_URL` | `postgres://localhost:5432/rag_engine` | |
| `INGEST_TOKEN` | unset | When set, uploads need `Authorization: Bearer <token>`. Set it before exposing the API. |
| `MAX_UPLOAD_MB` | `20` | Applies to uploads and fetched URLs |
| `MAX_CHUNKS_PER_DOCUMENT` | `5000` | Larger documents fail with a clear error instead of running for hours |
| `PORT`, `HOST` | `3000`, `127.0.0.1` | |

## Design notes

**Postgres as the queue.** The worker claims documents with `FOR UPDATE SKIP LOCKED`, so any number of workers can share the table without blocking each other or taking the same document. `LISTEN/NOTIFY` wakes a worker the moment something arrives, and a 10 second poll catches anything missed. A worker refreshes its lock while it works. If it crashes, another worker takes the document over after two minutes and replaces any half-written chunks. Bad input, such as a scanned PDF with no text, fails at once with a reason. Other errors retry twice with backoff.

**Idempotent ingestion.** Documents are keyed by the SHA-256 of their bytes. Submitting the same file twice, or eight times at once, gives one document. Resubmitting a failed document queues it again.

**Measured, not guessed.** Embedding one chunk at a time turned out faster than batching on CPU, and far lighter. Batches are padded to their longest chunk, and onnxruntime already uses every core for a single input. On `fs.md` (340 chunks, Apple Silicon):

| Embedding batch size | Time | Peak memory |
|---|---|---|
| 32 | 12.0 s | 1.56 GB |
| 1 | 5.4 s | 289 MB |

Seeding all 12 pages went from 67 s to 35 s, and the worker's peak memory from 1.68 GB to 377 MB.

## Development

```bash
npm run check             # typecheck, lint, unit tests
npm run test:integration  # needs a rag_engine_test database; it gets wiped
```

Integration tests run against real Postgres and the real embedding model. They cover concurrent duplicate uploads, two workers racing for the same queue, crash recovery, NOTIFY wake-up, SSRF through redirects, and that a question finds the section that answers it.

## License

[MIT](LICENSE)
