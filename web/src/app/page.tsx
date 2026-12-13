import type { Metadata } from "next";
import Link from "next/link";
import { LiftedSheet } from "@/components/LiftedSheet";
import { Title } from "@/components/Title";
import { DEMO } from "@/lib/api";

export const metadata: Metadata = {
  description:
    "A walkthrough of RAG Engine: ingestion on a Postgres queue, hybrid keyword and vector search, reranking, answers with verified citations, refusals and evals.",
  alternates: { canonical: "/" },
};

const ask = (q: string) => `/ask?q=${encodeURIComponent(q)}`;

// Every figure here comes from the repo: the seeded corpus, evals/runs and the README.
const STEPS = [
  {
    title: "Read the documents",
    figure: "1,829",
    unit: "passages from 13 documents",
    body: "A URL or a file goes into a queue that lives in Postgres itself (SKIP LOCKED and LISTEN/NOTIFY, no Redis). A worker splits each document along its headings, so every passage keeps its section path, then embeds it locally with bge-small.",
    see: { href: "/documents", label: "See the documents" },
  },
  {
    title: "Search two ways at once",
    figure: "11 ms",
    unit: "median hybrid search",
    body: "Full-text search catches exact names like allocUnsafe; vector search catches meaning when the words differ. The best 50 of each are merged by reciprocal rank fusion. On the eval set, hybrid finds the right section first more often than either alone.",
    see: { href: "/evals", label: "Compare the retrievers" },
  },
  {
    title: "Keep the 8 that answer",
    figure: "30 → 8",
    unit: "passages, reranked in about 0.6 s",
    body: "A cross-encoder reads each of the top 30 passages against the question and keeps the 8 that actually answer it. Only those 8 reach the model. It costs a little first-place accuracy (MRR 0.672 against 0.721) but lifts the share of questions whose answer is somewhere in those 8 from 88.2% to 91.2%, which is the number the model depends on.",
    see: {
      href: ask("read a huge file piece by piece instead of loading it all"),
      label: "Watch a question go through",
    },
  },
  {
    title: "Write, citing every claim",
    figure: "91.2%",
    unit: "of claims grounded in a quote",
    body: "Claude writes from those 8 passages only. Every claim carries a number; the server checks each quoted sentence really exists in the passage before it reaches you. A semantic cache in pgvector answers repeat questions instantly.",
    see: {
      href: ask("what should I do when write() returns false?"),
      label: "Read a cited answer",
    },
  },
  {
    title: "Say so when it does not know",
    figure: "3 / 3",
    unit: "off-topic eval questions refused",
    body: "Ask about React and the corpus is Node.js docs, so it refuses and tells you what the documents do cover, instead of answering from memory.",
    see: {
      href: ask("how does the useEffect hook work in React"),
      label: "See it refuse",
    },
  },
  {
    title: "Measure every change",
    figure: "0.721",
    unit: "MRR, hybrid, on 34 held-out questions",
    body: "74 labelled questions with a dev and test split. Every retriever is scored on hit rate, MRR and latency, and the eval check fails when a change scores worse than the saved baseline.",
    see: { href: "/evals", label: "Open the evals" },
  },
];

const STACK = [
  "Node 22, TypeScript",
  "Fastify",
  "Postgres + pgvector",
  "bge-small embeddings",
  "ms-marco reranker",
  "Claude with citations",
  "Next.js 16",
];

export default function Home() {
  return (
    <div className="wrap how">
      <section className="how-hero">
        <div className="how-hero-copy">
          <Title>
            Answers, <span className="hl hl-intro">cut</span> from the source.
          </Title>
          <p className="lead">
            RAG Engine answers questions about your documents, and every
            sentence of the answer points at the sentence it was lifted from.
            This page walks through the six steps a question takes.
          </p>
          {DEMO && (
            <p className="meta how-note">
              This live version replays answers recorded from a real local run,
              because answering live needs a paid model behind it. Nothing on it
              is mocked; run it yourself to ask your own questions.
            </p>
          )}
          <p className="how-ctas">
            <Link
              href={ask("what should I do when write() returns false?")}
              className="btn"
            >
              Read a cited answer
            </Link>
            <a
              href="https://github.com/udayarora902/rag-engine"
              className="btn btn-quiet"
            >
              Read the code
            </a>
          </p>
        </div>
        <LiftedSheet />
      </section>

      <ol className="how-steps">
        {STEPS.map((s, i) => (
          <li key={s.title} className="how-step">
            <span className="how-i" aria-hidden="true">
              {String(i + 1).padStart(2, "0")}
            </span>
            <h2 className="how-title">{s.title}</h2>
            <p className="how-fig">
              <b>{s.figure}</b>
              <span>{s.unit}</span>
            </p>
            <p className="how-body">{s.body}</p>
            <Link href={s.see.href} className="how-see">
              {s.see.label}
              <span aria-hidden="true" className="how-arrow">
                →
              </span>
            </Link>
          </li>
        ))}
      </ol>

      <section className="how-run" aria-labelledby="run-title">
        <h2 id="run-title" className="how-run-title">
          Run it yourself
        </h2>
        <pre className="how-code">
          <code>{`git clone https://github.com/udayarora902/rag-engine
cd rag-engine && npm install
npm run migrate && npm run seed
npm start & npm run worker &
cd web && npm install && npm run dev`}</code>
        </pre>
        <ul className="how-stack" aria-label="Built with">
          {STACK.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
