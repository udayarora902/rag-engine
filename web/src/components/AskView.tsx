"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ApiError,
  ask,
  DEMO,
  loadRecording,
  NOT_RECORDED,
  listDocuments,
  search,
  sectionPath,
  type Answer,
  type SearchResult,
} from "@/lib/api";
import { AnswerText } from "./AnswerText";
import { Marked, Title } from "./Title";

// Real questions from the eval set; each has an answer in the seeded Node.js docs.
const EXAMPLES = [
  "what should I do when write() returns false?",
  "run a shell command and capture its output",
  "compare two secret tokens without leaking timing information",
  "stop a pending timer from keeping the process alive",
];

type State =
  | { phase: "idle" }
  | { phase: "loading"; question: string }
  | { phase: "answer"; question: string; answer: Answer }
  | {
      phase: "fallback";
      question: string;
      reason: string;
      results: SearchResult[];
    }
  | { phase: "error"; question: string; message: string; unrecorded?: boolean };

interface Corpus {
  documents: number;
  passages: number;
}

/** Docs quote code in backticks; show it as code instead of literal ticks. */
function withCode(text: string) {
  return text
    .split(/(`[^`]+`)/g)
    .map((part, i) =>
      part.length > 2 && part.startsWith("`") && part.endsWith("`") ? (
        <code key={i}>{part.slice(1, -1)}</code>
      ) : (
        part
      ),
    );
}

const CORPUS_KEY = "rag-corpus";

/** The empty page explains itself: the real path a question takes, with this corpus's numbers. */
function Pipeline({ corpus }: { corpus: Corpus | null | "down" }) {
  if (corpus === "down")
    return (
      <section className="pipeline-note">
        <p className="notice" data-tone="alert">
          <strong>The API is not running.</strong> Start it from the repo root
          with <code>npm start</code> and <code>npm run worker</code>, then
          reload.
        </p>
      </section>
    );
  if (corpus !== null && corpus.documents === 0)
    return (
      <section className="pipeline-note">
        <p className="notice">
          <strong>Nothing to read yet.</strong> Add a document on the{" "}
          <a href="/documents">Documents</a> page, or run{" "}
          <code>npm run seed</code> for the Node.js docs.
        </p>
      </section>
    );
  const passages = corpus ? corpus.passages.toLocaleString("en-US") : "…";
  const docs = corpus ? corpus.documents.toLocaleString("en-US") : "…";
  return (
    <section className="pipeline" aria-labelledby="pipeline-title">
      <h2 id="pipeline-title" className="pipeline-title">
        What happens to your question
      </h2>
      <ol className="steps" aria-live="polite">
        <li className="step">
          <b>{passages}</b>
          <p>
            passages from {docs} documents, searched two ways at once: by the
            words you used and by what you meant.
          </p>
        </li>
        <li className="step">
          <b className="num">50 + 50</b>
          <p>
            best matches from each search, merged into one ranking. The top 30
            go on.
          </p>
        </li>
        <li className="step">
          <b className="num">30 → 8</b>
          <p>
            A reranker reads each passage against the question and keeps the 8
            that answer it.
          </p>
        </li>
        <li className="step">
          <b>
            <span className="cite cite-static" aria-hidden="true">
              1
            </span>
          </b>
          <p>
            Claude writes from those 8 only, and every claim points at the{" "}
            <span className="hl hl-step">sentence it came from</span>.
          </p>
        </li>
      </ol>
    </section>
  );
}

const seconds = (ms: number) =>
  ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;

export function AskView() {
  // The walkthrough opens on a real answer, so a visitor sees the product before clicking
  // anything. It renders "reading" from the first paint, so nothing jumps when the answer lands.
  const [question, setQuestion] = useState(DEMO ? EXAMPLES[0] : "");
  const [state, setState] = useState<State>(
    DEMO ? { phase: "loading", question: EXAMPLES[0] } : { phase: "idle" },
  );
  const [corpus, setCorpus] = useState<Corpus | null | "down">(null);
  const [active, setActive] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const inflight = useRef<AbortController | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  // An answer opened by the page itself (autoplay or a ?q= link) must not take keyboard focus.
  const quiet = useRef(false);
  // The walkthrough offers every recorded question; a local install offers four from the evals.
  const [examples, setExamples] = useState<string[]>(EXAMPLES);
  const [recordedAt, setRecordedAt] = useState<string | null>(null);
  const [allExamples, setAllExamples] = useState(false);

  useEffect(() => {
    let alive = true;
    // Show the last counts at once on a return visit, then refresh them quietly.
    try {
      const saved = sessionStorage.getItem(CORPUS_KEY);
      if (saved)
        queueMicrotask(() => alive && setCorpus(JSON.parse(saved) as Corpus));
    } catch {
      /* storage blocked: just wait for the fetch */
    }
    listDocuments()
      .then(({ items }) => {
        const ready = items.filter((d) => d.status === "ready");
        const next = {
          documents: ready.length,
          passages: ready.reduce((s, d) => s + d.chunkCount, 0),
        };
        try {
          sessionStorage.setItem(CORPUS_KEY, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        if (alive) setCorpus(next);
      })
      .catch(() => alive && setCorpus("down"));
    return () => {
      alive = false;
      inflight.current?.abort();
    };
  }, []);

  const run = useCallback(async (raw: string, instant = false) => {
    const q = raw.trim();
    if (!q) {
      fieldRef.current?.focus();
      return;
    }
    inflight.current?.abort();
    const ctrl = new AbortController();
    inflight.current = ctrl;
    quiet.current = instant;
    setActive(null);
    setPinned(null);
    setState({ phase: "loading", question: q });
    try {
      const answer = await ask(q, ctrl.signal, instant);
      if (!ctrl.signal.aborted)
        setState({ phase: "answer", question: q, answer });
    } catch (err) {
      if (ctrl.signal.aborted) return;
      const e = err as ApiError;
      // No Claude credentials on the server: search still works, so show what it found.
      if (e.status === 503 || e.status === 429 || e.status === 502) {
        const reason =
          e.status === 503
            ? "Claude is not set up on this server, so here is what search found instead."
            : e.status === 429
              ? "Claude is busy right now, so here is what search found instead. Try again in a minute."
              : "Claude could not be reached, so here is what search found instead.";
        try {
          const { results } = await search(q, 8, ctrl.signal);
          if (!ctrl.signal.aborted)
            setState({ phase: "fallback", question: q, reason, results });
          return;
        } catch {
          /* fall through to the error */
        }
      }
      if (!ctrl.signal.aborted)
        setState({
          phase: "error",
          question: q,
          message: e.message,
          unrecorded: DEMO && e.status === NOT_RECORDED,
        });
    } finally {
      if (inflight.current === ctrl) inflight.current = null;
    }
  }, []);

  useEffect(() => {
    if (DEMO)
      void loadRecording().then((r) => {
        setExamples(r.items.map((i) => i.question));
        setRecordedAt(
          new Date(r.recordedAt).toLocaleDateString("en-GB", {
            day: "numeric",
            month: "long",
            year: "numeric",
          }),
        );
      });
    // Links from the walkthrough open with a question already asked: /ask?q=...
    const q =
      new URLSearchParams(window.location.search).get("q") ??
      (DEMO ? EXAMPLES[0] : null);
    if (q)
      queueMicrotask(() => {
        setQuestion(q);
        void run(q, true);
      });
  }, [run]);

  // Move focus to the result so keyboard and screen reader users land on it.
  useEffect(() => {
    if (
      state.phase === "answer" ||
      state.phase === "fallback" ||
      state.phase === "error"
    )
      if (!quiet.current) resultRef.current?.focus({ preventScroll: true });
  }, [state.phase]);

  const onCite = (n: number, how: "enter" | "leave" | "press") => {
    if (how === "press") {
      const next = pinned === n ? null : n;
      setPinned(next);
      setActive(next);
      if (next !== null && matchMedia("(min-width: 810px)").matches)
        document.getElementById(`note-${next}`)?.scrollIntoView({
          block: "nearest",
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "auto"
            : "smooth",
        });
    } else setActive(how === "enter" ? n : pinned);
  };

  const busy = state.phase === "loading";

  const examplesBlock = (
    <div className="examples-block">
      <p className="meta" id="examples-label">
        {DEMO ? "Pick a recorded question" : "Or try a question from the evals"}
      </p>
      <ul
        className="examples"
        aria-labelledby="examples-label"
        data-all={allExamples}
      >
        {examples.map((ex) => (
          <li key={ex}>
            <button
              type="button"
              className="chip"
              onClick={() => {
                setQuestion(ex);
                void run(ex);
              }}
            >
              {ex}
            </button>
          </li>
        ))}
      </ul>
      {examples.length > 4 && !allExamples && (
        <button
          type="button"
          className="more-ex"
          onClick={() => setAllExamples(true)}
        >
          {examples.length - 4} more recorded questions
        </button>
      )}
    </div>
  );

  return (
    <div className="wrap ask" data-asked={state.phase !== "idle"}>
      <div className="ask-top">
        <Title>
          Ask the <Marked>documents</Marked>.
        </Title>
        <form
          className="ask-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(question);
          }}
        >
          <label htmlFor="q" className="visually-hidden">
            Your question
          </label>
          <textarea
            id="q"
            ref={fieldRef}
            className="ask-field"
            rows={1}
            maxLength={500}
            placeholder="What do you want to know?"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void run(question);
              }
            }}
          />
          <div className="ask-row">
            <p className="meta hide-touch">
              Enter asks. Shift and Enter adds a line.
            </p>
            <button className="btn" type="submit" disabled={busy}>
              {busy ? "Reading…" : "Ask"}
            </button>
          </div>
          {DEMO && (
            <p className="meta demo-line">
              <span className="rec" aria-hidden="true" />
              Recorded walkthrough{recordedAt ? `, ${recordedAt}` : ""}. Real
              answers from a local run, replayed.
            </p>
          )}
          {DEMO && state.phase !== "idle" && examples.length > 1 && (
            <div className="pick">
              <label htmlFor="pick" className="meta">
                Try another recorded question
              </label>
              <select
                id="pick"
                value={examples.includes(question) ? question : ""}
                onChange={(e) => {
                  if (!e.target.value) return;
                  setQuestion(e.target.value);
                  void run(e.target.value);
                }}
              >
                <option value="">Choose one of {examples.length}</option>
                {examples.map((ex) => (
                  <option key={ex} value={ex}>
                    {ex}
                  </option>
                ))}
              </select>
            </div>
          )}
          {(state.phase === "idle" ||
            (state.phase === "error" && state.unrecorded)) &&
            examplesBlock}
        </form>
        {state.phase === "idle" && <Pipeline corpus={corpus} />}
      </div>

      <div
        ref={resultRef}
        tabIndex={-1}
        className="result"
        aria-live="polite"
        aria-busy={busy}
      >
        {state.phase === "loading" && (
          <div className="pending">
            <div className="pending-bar" aria-hidden="true" />
            <p className="meta">
              Searching, reranking and writing an answer from the passages it
              finds…
            </p>
          </div>
        )}

        {state.phase === "error" && (
          <p className="notice" data-tone="alert">
            <strong>
              {state.unrecorded ? "Not in the recording." : "No answer."}
            </strong>{" "}
            {state.message}
            {!state.unrecorded && (
              <>
                {" "}
                <button
                  type="button"
                  className="retry"
                  onClick={() => void run(state.question)}
                >
                  Try again
                </button>
              </>
            )}
          </p>
        )}

        {state.phase === "answer" && (
          <AnswerPage
            answer={state.answer}
            active={active}
            pinned={pinned}
            onCite={onCite}
          />
        )}

        {state.phase === "fallback" && (
          <div className="page">
            <div className="answer">
              <p className="notice">{state.reason}</p>
            </div>
            <ol className="margin" aria-label="Search results">
              {state.results.length === 0 && (
                <li className="meta">
                  Search found nothing for this question.
                </li>
              )}
              {state.results.map((r, i) => (
                <li key={r.chunkId} className="note">
                  <p className="note-head">
                    <span className="note-n">{i + 1}</span>
                    <span className="note-title">{r.documentTitle}</span>
                  </p>
                  <p className="note-path">{sectionPath(r.headingPath)}</p>
                  <p className="note-quote">
                    {withCode(
                      r.content.length > 280
                        ? `${r.content.slice(0, 280).trimEnd()}…`
                        : r.content,
                    )}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </div>
  );
}

function AnswerPage({
  answer,
  active,
  pinned,
  onCite,
}: {
  answer: Answer;
  active: number | null;
  pinned: number | null;
  onCite: (n: number, how: "enter" | "leave" | "press") => void;
}) {
  const t = answer.timings;
  const pageRef = useRef<HTMLDivElement>(null);

  // Sidenotes: on a wide screen each source sits level with the first sentence that cites it.
  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const wide = matchMedia("(min-width: 810px)");
    const place = () => {
      const notes = [...page.querySelectorAll<HTMLElement>(".margin > .note")];
      for (const note of notes) note.style.marginTop = "";
      if (!wide.matches) return;
      const top = page.getBoundingClientRect().top;
      let bottom = 0;
      for (const note of notes) {
        const n = note.id.replace("note-", "");
        const cite = page.querySelector<HTMLElement>(
          `.answer .cite[data-n="${n}"]`,
        );
        // The first note starts level with the answer; later ones with the line that cites them.
        const want =
          bottom === 0
            ? 0
            : cite
              ? cite.getBoundingClientRect().top - top - 6
              : bottom;
        const gap = bottom === 0 ? 0 : 22;
        const at = Math.max(want, bottom + gap);
        note.style.marginTop = `${at - bottom}px`;
        bottom = note.getBoundingClientRect().bottom - top;
      }
    };
    place();
    const ro = new ResizeObserver(place);
    const article = page.querySelector(".answer");
    if (article) ro.observe(article);
    wide.addEventListener("change", place);
    return () => {
      ro.disconnect();
      wide.removeEventListener("change", place);
    };
  }, [answer]);

  return (
    <>
      <p className="meta timings">
        {answer.cached ? (
          <span>
            {`Answered from the cache in ${seconds(t.totalMs)}${answer.cached.similarity < 1 ? `, reusing the answer to “${answer.cached.question}”` : ""}.`}
          </span>
        ) : (
          <>
            <span>Searched in {seconds(t.retrieveMs)}</span>
            <span>reranked in {seconds(t.rerankMs)}</span>
            <span>written in {seconds(t.generateMs)}</span>
          </>
        )}
      </p>
      {!answer.answered && (
        <p className="refused">
          <strong>Refused.</strong> The documents do not cover this, so it says
          so instead of answering from memory.
        </p>
      )}
      <div className="page" ref={pageRef}>
        <article className="answer" aria-label="Answer">
          <AnswerText
            text={answer.answer}
            active={active}
            onCite={onCite}
            pinned={pinned}
            renderNote={(n) => {
              const src = answer.sources.find((x) => x.n === n);
              return src ? <NoteBody source={src} on /> : null;
            }}
          />
        </article>

        {answer.sources.length > 0 && (
          <ol className="margin" aria-label="Sources">
            {answer.sources.map((s) => (
              <li
                key={s.n}
                id={`note-${s.n}`}
                className="note"
                data-on={active === s.n}
              >
                <NoteBody source={s} on={active === s.n} />
              </li>
            ))}
          </ol>
        )}

        {answer.passages.length > 0 && (
          <details className="passages">
            <summary>
              All {answer.passages.length} passages Claude was given
            </summary>
            <ol>
              {answer.passages.map((p) => (
                <li key={p.chunkId}>
                  <span>{p.documentTitle}</span>{" "}
                  <span className="meta">{sectionPath(p.headingPath)}</span>
                </li>
              ))}
            </ol>
          </details>
        )}
      </div>
    </>
  );
}

function Quote({ text, on }: { text: string; on: boolean }) {
  return (
    <blockquote className="note-quote">
      <span className="hl" data-on={on}>
        {withCode(text)}
      </span>
    </blockquote>
  );
}

type SourceNote = Answer["sources"][number];

/** A source as a margin note: title, section path, the quoted sentences and a link out. */
function NoteBody({ source, on }: { source: SourceNote; on: boolean }) {
  return (
    <>
      <p className="note-head">
        <span className="note-n">{source.n}</span>
        <span className="note-title">{source.documentTitle}</span>
      </p>
      <p className="note-path">
        {sectionPath(source.headingPath)}
        {source.page !== null ? `, page ${source.page}` : ""}
      </p>
      {source.quotes.slice(0, 2).map((q, i) => (
        <Quote key={i} text={q} on={on} />
      ))}
      {source.quotes.length > 2 && (
        <details className="more-quotes">
          <summary>
            {source.quotes.length - 2} more quoted{" "}
            {source.quotes.length === 3 ? "sentence" : "sentences"}
          </summary>
          {source.quotes.slice(2).map((q, i) => (
            <Quote key={i} text={q} on={on} />
          ))}
        </details>
      )}
      {/^https?:\/\//.test(source.sourceUri) && (
        <a
          className="note-link"
          href={source.sourceUri}
          target="_blank"
          rel="noreferrer"
        >
          Open the original document
        </a>
      )}
    </>
  );
}
