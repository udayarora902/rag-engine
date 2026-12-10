"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  ask,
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
  | { phase: "error"; question: string; message: string };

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

const seconds = (ms: number) =>
  ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;

export function AskView() {
  const [question, setQuestion] = useState("");
  const [state, setState] = useState<State>({ phase: "idle" });
  const [corpus, setCorpus] = useState<Corpus | null | "down">(null);
  const [active, setActive] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const inflight = useRef<AbortController | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    listDocuments()
      .then(({ items }) => {
        const ready = items.filter((d) => d.status === "ready");
        setCorpus({
          documents: ready.length,
          passages: ready.reduce((s, d) => s + d.chunkCount, 0),
        });
      })
      .catch(() => setCorpus("down"));
    return () => inflight.current?.abort();
  }, []);

  const run = useCallback(async (raw: string) => {
    const q = raw.trim();
    if (!q) {
      fieldRef.current?.focus();
      return;
    }
    inflight.current?.abort();
    const ctrl = new AbortController();
    inflight.current = ctrl;
    setActive(null);
    setPinned(null);
    setState({ phase: "loading", question: q });
    try {
      const answer = await ask(q, ctrl.signal);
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
        setState({ phase: "error", question: q, message: e.message });
    } finally {
      if (inflight.current === ctrl) inflight.current = null;
    }
  }, []);

  // Move focus to the result so keyboard and screen reader users land on it.
  useEffect(() => {
    if (
      state.phase === "answer" ||
      state.phase === "fallback" ||
      state.phase === "error"
    )
      resultRef.current?.focus();
  }, [state.phase]);

  const onCite = (n: number, how: "enter" | "leave" | "press") => {
    if (how === "press") {
      const next = pinned === n ? null : n;
      setPinned(next);
      setActive(next);
      if (next !== null)
        document
          .getElementById(`note-${next}`)
          ?.scrollIntoView({
            block: "nearest",
            behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
              ? "auto"
              : "smooth",
          });
    } else setActive(how === "enter" ? n : pinned);
  };

  const busy = state.phase === "loading";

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
            {state.phase === "idle" ? (
              <ul className="examples" aria-label="Example questions">
                {EXAMPLES.map((ex) => (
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
            ) : (
              <p className="meta">Enter asks. Shift and Enter adds a line.</p>
            )}
            <button className="btn" type="submit" disabled={busy}>
              {busy ? "Reading…" : "Ask"}
            </button>
          </div>
        </form>

        {state.phase === "idle" && (
          <div className="stats" aria-live="polite">
            {corpus === "down" ? (
              <p className="notice" data-tone="alert">
                <strong>The API is not running.</strong> Start it from the repo
                root with <code>npm start</code> and <code>npm run worker</code>
                , then reload.
              </p>
            ) : corpus === null ? (
              <p className="meta">Counting documents…</p>
            ) : corpus.documents === 0 ? (
              <p className="notice">
                <strong>Nothing to read yet.</strong> Add a document on the{" "}
                <a href="/documents">Documents</a> page, or run{" "}
                <code>npm run seed</code> for the Node.js docs.
              </p>
            ) : (
              <>
                <p className="stat">
                  <b>{corpus.documents.toLocaleString()}</b>
                  <span className="meta">documents ready</span>
                </p>
                <p className="stat">
                  <b>{corpus.passages.toLocaleString()}</b>
                  <span className="meta">
                    passages searched for every question
                  </span>
                </p>
              </>
            )}
          </div>
        )}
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
            <strong>No answer.</strong> {state.message}
          </p>
        )}

        {state.phase === "answer" && (
          <AnswerPage answer={state.answer} active={active} onCite={onCite} />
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
  onCite,
}: {
  answer: Answer;
  active: number | null;
  onCite: (n: number, how: "enter" | "leave" | "press") => void;
}) {
  const t = answer.timings;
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
      <div className="page">
        <article className="answer" aria-label="Answer">
          <AnswerText text={answer.answer} active={active} onCite={onCite} />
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
                <p className="note-head">
                  <span className="note-n">{s.n}</span>
                  <span className="note-title">{s.documentTitle}</span>
                </p>
                <p className="note-path">
                  {sectionPath(s.headingPath)}
                  {s.page !== null ? `, page ${s.page}` : ""}
                </p>
                {s.quotes.map((q, i) => (
                  <blockquote key={i} className="note-quote">
                    <span className="hl" data-on={active === s.n}>
                      {withCode(q)}
                    </span>
                  </blockquote>
                ))}
                {/^https?:\/\//.test(s.sourceUri) && (
                  <a
                    className="note-link"
                    href={s.sourceUri}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open the original document
                  </a>
                )}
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
