# RAG Engine

Ask questions about your documents and get answers that cite the exact passages they came from.

**Walk through it live: [rag-engine-uday.vercel.app](https://rag-engine-uday.vercel.app)**. The live site replays real answers recorded from a local run (no model runs behind it), so it costs nothing to keep up. Run it yourself to ask your own questions.

![RAG Engine in 20 seconds: a sentence cut out of the Node.js docs, a cited answer, and the eval numbers](docs/walkthrough.gif)

RAG Engine is built in the open, one phase at a time. Each phase is measured before the next one starts.

| Phase | What it adds | Status |
|---|---|---|
| 1. Ingestion | Load Markdown, HTML, PDF and web pages, split them along their headings, embed and store them in Postgres | Done |
| 2. Hybrid search | Keyword and vector search combined into one ranking | Done |
| 3. Answers | Reranking, answers from Claude with numbered citations, and a semantic cache | Done |
| 4. Evals | A labelled question set, retrieval and citation scores, and a baseline that catches regressions | Done |
| 5. UI | Ask, ingest and compare eval runs in the browser | Done |
| 6. Hardening | Delete documents, rate limits, a password and server-side tokens for the UI, security headers | Done |
| 7. Walkthrough | A public site that replays recorded answers, a How it works page, and delete in the UI | Done |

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
- **Hybrid search.** Every question runs a vector search and a keyword search, and the two rankings are fused. Vectors catch meaning ("read a whole file" finds `fs.readFile`); keywords catch exact terms and identifiers.
- **Safe to expose.** URL fetching refuses private and cloud-metadata addresses, including through redirects and DNS tricks. Uploads have a size limit, writes and answers can require tokens, and both are rate limited per client.

## Quick start

You need Node.js 22.19 or newer and Postgres 14 or newer with the [pgvector](https://github.com/pgvector/pgvector) extension (0.8 or newer).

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
npm run search -- "how do I read a whole file into memory?"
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

# Delete a document with its chunks (204, or 404 if it is not there)
curl -X DELETE http://127.0.0.1:3000/v1/documents/<id>
```

| Response | Meaning |
|---|---|
| `202` | New document, queued |
| `200` | Same bytes were already ingested; the existing document is returned |
| `400` | Bad input, including URLs that point at private addresses |
| `401` | `INGEST_TOKEN` is set and the request did not send it |
| `413` | Over the upload limit |
| `429` | Over `INGEST_RATE_LIMIT`; the `retry-after` header says when to try again |
| `415` | Not Markdown, HTML, PDF or text |
| `502` / `504` | The URL could not be fetched, or timed out |

```bash
# Search: hybrid by default; mode=vector or mode=keyword runs one retriever alone
curl 'http://127.0.0.1:3000/v1/search?q=read+a+whole+file&limit=5'
```

Each search result carries the chunk, its document and heading path, the fused `score`, and where it ranked in each retriever (`vectorRank`, `keywordRank`, `similarity`). Repeat `documentId=<id>` to search only certain documents.

There is also a CLI that works without the API:

```bash
npm run ingest -- [--wait] <file-or-url>...
npm run search -- [--mode hybrid|vector|keyword] [--limit n] <question>
npm run ask    -- [--no-cache] <question>
npm run delete -- <document-id>...
```

## Answers

Ask a question and get an answer written only from your documents, with numbered citations:

```bash
export ANTHROPIC_API_KEY=...   # everything else in RAG Engine runs without it
npm run ask -- "what should I do when write() returns false?"

curl -H 'content-type: application/json' \
     -d '{"question": "what should I do when write() returns false?"}' \
     http://127.0.0.1:3000/v1/answers
```

**Without an API key.** On your own machine, `ANSWER_PROVIDER=cli` sends answers through the [Claude Code](https://claude.com/claude-code) CLI you're signed in to, so they run on your Claude subscription. It calls `claude -p` with no tools, settings or MCP servers. The CLI can't return citations itself, so Claude returns its quotes as JSON, and any quote the cited passage doesn't contain is dropped. It adds a few seconds per answer. Use it locally only: everyone who reaches the API would be spending your subscription.

```bash
ANSWER_PROVIDER=cli npm start
```

```
question ──► hybrid search ──► rerank ──► Claude ──► answer with [1] [2] citations
              30 candidates     top 8      cites the passages it used
                    ▲
         semantic cache: a repeat question skips Claude
```

1. **Retrieve.** Hybrid search returns 30 candidates.
2. **Rerank.** A cross-encoder ([ms-marco-MiniLM-L-6-v2](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L-6-v2), 23 MB, on your CPU) reads the question and each candidate together and keeps the best 8. Unlike the embedding model, it sees both texts at once, so in principle it judges relevance better, but it has to run once per passage. That is why it only rescores what search already found. On the Node.js docs it hasn't earned its place yet: see [Evals](#evals).
3. **Answer.** The 8 passages go to Claude as search results with citations turned on. Claude cites the exact sentences it used, and each citation names the chunk it came from, so `[1]` always points at a real passage. Claude is told to answer only from the passages, and to say so when they don't cover the question.

The response has the answer, the cited `sources` (document, heading path, quoted sentences), the 8 `passages` with their rerank scores and where search had ranked them, the model and token usage, and how long each stage took. `answered` is `false` when the answer cites nothing.

| Response | Meaning |
|---|---|
| `200` | Answered, or told you the documents don't cover it |
| `400` | Blank or over-long question, or a bad document id |
| `401` | `ANSWER_TOKEN` is set and the request did not send it |
| `429` | Over `ANSWER_RATE_LIMIT` (cached answers count too) |
| `422` | Claude declined to answer |
| `429` / `502` | Claude is rate limited or could not be reached |
| `503` | No Claude credentials are configured |

Send `"documentIds": [...]` to answer from certain documents only, and `"cache": false` to skip the cache.

**Cost.** Every answer that isn't cached is one Claude call. On the Node.js docs the 8 passages average about 180 tokens each, so a request is roughly 2,000 input tokens, about 1 cent on Claude Opus 5.5 ($4 per million input tokens). The answer and Claude's thinking are billed as output at $20 per million, so a whole answer comes to roughly 1 to 4 cents, depending on how long Claude thinks. This is an estimate from the request size, not a measured bill. Cached answers cost nothing. Set `ANSWER_TOKEN` before exposing the API, or anyone who finds it can spend your credits.

### The semantic cache

Repeat questions are answered from Postgres, without calling Claude.

- **Exact repeats** (ignoring case, spacing and trailing punctuation) return in about 1 ms, before any search runs.
- **Reworded questions** reuse an answer only if two things hold. The new question must be close in meaning (cosine similarity of at least 0.90). And after reranking, it must retrieve the same top 3 passages. Similarity alone isn't safe. On the Node.js docs, "how to spawn a child process synchronously" and "...asynchronously" score 0.95, higher than some genuine rewordings, which score 0.89 to 0.93. Requiring the same passages keeps such questions apart. Checking only the top passage or the top 2 let "the default highWaterMark for object mode streams" reuse the answer about plain streams.
- **New documents invalidate it.** Each answer is stored with a fingerprint of the ready documents (count, chunk total, last update). Ingesting, reprocessing or deleting a document changes the fingerprint, and older answers are pruned on the next write. An answer whose documents changed while it was being written is not stored.

On 9 pairs of questions, all 4 pairs that need different answers missed the cache, and 2 of the 5 rewordings hit it. The cache errs toward missing: a miss costs one Claude call, a wrong hit gives a wrong answer.

## Evals

```bash
npm run eval                          # every retriever on the test questions
npm run eval -- --split dev --misses  # the tuning questions, and the ones each retriever misses
npm run eval -- --check               # fail if a score fell more than 0.02 below evals/baseline.json
npm run eval -- --answers             # also answer every question with Claude and score the citations
```

[`evals/questions.json`](evals/questions.json) holds 74 questions about the seeded Node.js docs (`npm run seed`). 69 have an answer in the docs and 5 don't. Each answerable question names the sections that answer it, such as `child_process.exec(` or `Error events`. A result counts if it comes from one of those sections. Labels name sections rather than chunk ids, so they survive re-chunking, and the harness refuses to run if a label matches nothing. Most questions are worded the way people ask ("delete a directory and everything inside it"), not with the API name. All of them were written before any search ran.

The questions are split in two. Dev questions are for trying changes; test questions only report the result, so a tweak can't be fitted to the numbers it is judged on. Evals search only the 12 seed documents, so anything else you have ingested doesn't change the scores.

Test split, 34 answerable questions:

| Retriever | Right section first | Top 3 | Top 5 | Top 8 | MRR@10 | Median latency |
|---|---|---|---|---|---|---|
| Keyword | 32.4% | 55.9% | 64.7% | 76.5% | 0.469 | 3 ms |
| Vector | 52.9% | 76.5% | 85.3% | 85.3% | 0.659 | 10 ms |
| Hybrid | 58.8% | 85.3% | 88.2% | 88.2% | **0.721** | 17 ms |
| Hybrid + rerank (what answers use) | 55.9% | 73.5% | 88.2% | 91.2% | 0.672 | 750 ms |

Latency is on an Apple Silicon laptop and includes embedding the question. One question is 2.9 points, so differences of a question or two are noise.

What the numbers showed:

- **Hybrid search ranks best.** It puts the right section first 6 points more often than vector search and has the best MRR. Keyword search alone is far behind.
- **The reranker doesn't help on these docs.** Across all 69 questions it moved 31: it ranked 14 better and 17 worse. Claude sees the top 8 passages, and the right section is among them for 88.4% of questions with or without reranking. Reranking costs about 0.75 s per answer. It stays for now, since dropping it changes the answer pipeline and the cache rule. Better candidates to try next are a reranker trained on technical text, and sending Claude the hybrid top 8 directly.
- **Rank fusion is already tuned well enough.** On the dev questions, RRF constants from 5 to 60 and weighting vector search double all landed within two questions of each other. The default stays at 60.
- **The evals found a parser bug.** Headings lost their underscores, and their brackets were read as links: `child_process.exec(command[, options][, callback])` was stored as `childprocess.exec(command, options)`. Headings carry the most keyword weight and lead every embedding. After the fix, hybrid MRR on test went from 0.706 to 0.721, and dev was flat. The gain is small because most questions avoid API names. Documents ingested before the fix keep the old headings until they are deleted and ingested again.

**Answers.** `--answers` sends every question through `/v1/answers` with the cache off, and reports:

- how many answerable questions got an answer with citations;
- how many cited at least one right section;
- the share of all citations that point at a right section;
- how many unanswerable questions Claude declined, citing nothing.

That is one Claude call per question, roughly $1 to $3 for the whole set through the API (an estimate from the cost above), or nothing extra on a Claude subscription with `ANSWER_PROVIDER=cli`.

Test split, run on December 11, 2026 with Claude Opus 5.5 through the Claude Code CLI ([saved run](evals/runs/2026-12-11-08-42-47-test.json)):

| | Result |
|---|---|
| Answerable questions answered with citations | 34 of 34 (100%) |
| Answers citing at least one right section | 31 of 34 (91.2%) |
| Citations that point at a right section | 61.2% |
| Unanswerable questions declined with no citations | 1 of 3 |
| Errors | 0 |

- **Grounding is high.** 91.2% of answers cite a section the question was labelled with, close to the 91.2% of questions whose right section reaches Claude at all (hybrid + rerank, top 8). Claude rarely misses a right passage it was given.
- **Precision is lower on purpose.** Answers usually cite two to four passages, and the extra ones are often related sections (a sibling method, an event the API emits) that the labels don't name. A citation outside the labels is not necessarily wrong.
- **All three unanswerable questions were refused.** Each answer opens by saying the documents don't cover it ("Your documents don't explain how to set memory limits on a Kubernetes pod"). In two of them Claude then points to the nearest Node.js passages, such as Worker `resourceLimits`, and cites them, so the strict metric counts them as answered. Read by hand, none of the three invents an answer.
- The CLI reports no token counts, so the run shows 0 tokens.

## Web UI

![An answer with its first source highlighted in the margin](web/public/og.png)

```bash
npm start                     # the API, on 127.0.0.1:3000
npm run worker                # reads documents you add
cd web && npm install && npm run build && npm start   # the UI, on http://127.0.0.1:4400
```

The UI lives in [`web/`](web) (Next.js). It talks to the API through its own `/api/rag` path, so the browser never needs CORS. Set `RAG_API_URL` before `npm run build` if the API isn't on `http://127.0.0.1:3000`.

- **Ask** (`/ask`). The answer is set as reading text, and each source sits in the margin beside it. Pointing at a citation, or tapping it on a phone, highlights the exact sentences that source was quoted for. If the server has no Claude credentials, or Claude is busy, it shows what search found instead of an error.
- **How it works** (the home page). The six steps a question takes, with the real numbers from this corpus and links into recorded answers.
- **Documents.** Add a URL or upload a file and watch it go from queued to ready. Delete takes two presses: the first arms the button, the second deletes the document and its passages.
- **Evals.** The scores of every retriever from the latest saved run, a question-by-question comparison of any two retrievers, and a comparison between runs. Save a run with `npm run eval -- --split all --save --label "what changed"`; the page reads `evals/runs/` when the UI is built.

### Running it locally and sharing it

RAG Engine runs on your own machine. The public walkthrough is a separate build of the same UI with `NEXT_PUBLIC_DEMO=1`: it has no API behind it and replays `web/src/demo/recorded.json`, real answers and search results recorded from a local run with `ANSWER_PROVIDER=cli`. Adding and deleting documents is off there, and a question that wasn't recorded gets the list of recorded ones.

```bash
cd web && NEXT_PUBLIC_DEMO=1 npm run build   # a static walkthrough, deployable anywhere Next.js runs
```

To show the real thing to someone, run the three processes above and, for answers without an API key, start the API with `ANSWER_PROVIDER=cli` so it uses the Claude Code CLI you are signed in to.

To share it for a while, put it behind a tunnel to port 4400, for example `ssh -R 80:127.0.0.1:4400 nokey@localhost.run` or `cloudflared tunnel --url http://127.0.0.1:4400`. Before you do, lock it down:

```bash
# API: require tokens for writes and answers
INGEST_TOKEN=<long random> ANSWER_TOKEN=<long random> ANSWER_PROVIDER=cli npm start

# UI: the same tokens, plus a password for the whole site
cd web && SITE_PASSWORD=<password> INGEST_TOKEN=<same> ANSWER_TOKEN=<same> npm start
```

- **The password** puts every page and the `/api/rag` path behind HTTP Basic auth (any user name). Build assets stay public so the sign-in prompt never breaks a page.
- **The tokens never reach the browser.** The UI's server adds them to requests it forwards to the API and drops whatever `Authorization` header the browser sent.
- **Rate limits** count each browser separately: the API trusts the `X-Forwarded-For` address set by proxies on `TRUST_PROXY` addresses (loopback by default), so behind a tunnel it counts the address the tunnel reports.
- Pages also send `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy and a permissions policy that turns off the camera, microphone and location.

Free tunnels are slow (several seconds per page) and rotate their address. That is the tunnel, not the app: pages load in milliseconds locally.

The design notes are in [`web/DESIGN.md`](web/DESIGN.md). Every page was checked in a production build at desktop and phone widths: no console errors, no axe accessibility violations, every keyboard focus stop visible, and layout shift under 0.02.


All settings are environment variables; see [`.env.example`](.env.example).

| Variable | Default | |
|---|---|---|
| `DATABASE_URL` | `postgres://localhost:5432/rag_engine` | |
| `INGEST_TOKEN` | unset | When set, uploads and deletes need `Authorization: Bearer <token>`. Set it before exposing the API. |
| `INGEST_RATE_LIMIT` | `30` | Uploads per minute per client; `0` turns it off |
| `MAX_UPLOAD_MB` | `20` | Applies to uploads and fetched URLs |
| `MAX_CHUNKS_PER_DOCUMENT` | `5000` | Larger documents fail with a clear error instead of running for hours |
| `ANTHROPIC_API_KEY` | unset | Needed only for answers |
| `ANSWER_TOKEN` | unset | When set, `POST /v1/answers` needs `Authorization: Bearer <token>`. Set it before exposing the API. |
| `ANSWER_RATE_LIMIT` | `10` | Answers per minute per client; `0` turns it off |
| `TRUST_PROXY` | `127.0.0.1,::1` | Addresses allowed to set `X-Forwarded-For`, comma separated |
| `ANSWER_PROVIDER` | `api` | `cli` answers through the signed-in Claude Code CLI instead of the API, for local use |
| `ANSWER_MODEL` | `claude-opus-5-5` | |
| `ANSWER_EFFORT` | `medium` | `low`, `medium`, `high`, `xhigh` or `max`: how much Claude thinks before answering |
| `CACHE_SIMILARITY` | `0.9` | How close a reworded question must be before the cache compares passages |
| `PORT`, `HOST` | `3000`, `127.0.0.1` | |

The UI reads three of its own, at runtime: `SITE_PASSWORD` (unset: no password), and `INGEST_TOKEN` and `ANSWER_TOKEN`, which it adds to the requests it forwards. `RAG_API_URL` is read at build time.

## Design notes

**Postgres as the queue.** The worker claims documents with `FOR UPDATE SKIP LOCKED`, so any number of workers can share the table without blocking each other or taking the same document. `LISTEN/NOTIFY` wakes a worker the moment something arrives, and a 10 second poll catches anything missed. A worker refreshes its lock while it works. If it crashes, another worker takes the document over after two minutes and replaces any half-written chunks. Bad input, such as a scanned PDF with no text, fails at once with a reason. Other errors retry twice with backoff.

**Idempotent ingestion.** Documents are keyed by the SHA-256 of their bytes. Submitting the same file twice, or eight times at once, gives one document. Resubmitting a failed document queues it again.

**Hybrid search with Reciprocal Rank Fusion.** The vector side takes the 50 nearest chunks from an HNSW index. The keyword side takes the 50 best full-text matches, with headings weighted above body text. Each chunk scores `1 / (60 + rank)` in every list it appears in, and the scores add up. Rank fusion needs no score calibration between two very different retrievers, and a chunk both of them like rises to the top. It all runs as one SQL query.

**Keywords that understand code.** Postgres keeps `fs.readFile` and `highWaterMark` as single words, so the question "high water mark" could never match. Each chunk is also indexed with identifiers split apart (`high Water Mark`). The split copy carries the lowest weight, so a chunk with the exact identifier still outranks one that only uses the same words. The terms of a question are OR-ed rather than AND-ed, because questions are natural language and rarely share every word with the answer.

A spot check on the Node.js docs: 24 questions, each written with its expected section before any search ran.

| Mode | Right section first | In the top 5 | MRR@10 | Median latency |
|---|---|---|---|---|
| Vector only | 14 / 24 | 21 / 24 | 0.696 | 10 ms |
| Keyword only | 7 / 24 | 17 / 24 | 0.474 | 3 ms |
| Hybrid | 16 / 24 | 21 / 24 | 0.761 | 11 ms |

Hybrid ranks the right section first more often; it doesn't find more of them. It also pushed one question ("read environment variables") from the top 5 down to 10th. With 24 questions this is a signal, not proof. [Evals](#evals) now measures it on 69. Latency includes embedding the question. At 50,000 chunks, Postgres uses both the HNSW and full-text indexes, and the vector search takes about 11 ms.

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
npm run eval -- --check   # needs the seeded docs; run it before changing retrieval
```

Integration tests run against real Postgres and the real embedding model. They cover concurrent duplicate uploads, two workers racing for the same queue, crash recovery, NOTIFY wake-up, SSRF through redirects, identifier matching, rank fusion, document filters, and that questions find the sections that answer them. Answer tests use the real reranker and a stand-in for Claude, so they need no API key and spend nothing. They cover citations, cache hits and misses, cache invalidation, refusals and missing credentials.

## License

[MIT](LICENSE)
