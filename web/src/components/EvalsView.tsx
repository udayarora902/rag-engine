'use client';

import { useMemo, useState } from 'react';
import type { EvalRun } from '@/lib/evals';
import { Marked, Title } from './Title';

const NAMES: Record<string, string> = {
  keyword: 'Keyword',
  vector: 'Vector',
  hybrid: 'Hybrid',
  'hybrid+rerank': 'Hybrid + rerank',
};
const name = (k: string) => NAMES[k] ?? k;
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const rankText = (r: number | null) => (r === null ? 'miss' : `#${r}`);
const runLabel = (r: EvalRun) =>
  `${r.label ?? 'Unlabelled run'}, ${new Date(r.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}${r.commit ? ` (${r.commit})` : ''}`;

export function EvalsView({ runs }: { runs: EvalRun[] }) {
  const [runFile, setRunFile] = useState(runs[0]?.file ?? '');
  const run = runs.find((r) => r.file === runFile) ?? runs[0];

  if (!run) {
    return (
      <div className="wrap evals-head">
        <Title>Evals</Title>
        <p className="notice">
          <strong>No saved runs yet.</strong> From the repo root, run <code>npm run seed -- --wait</code>, then{' '}
          <code>npm run eval -- --split all --save</code>, and rebuild this app.
        </p>
      </div>
    );
  }

  const retrievers = Object.keys(run.retrieval);
  const questions = run.retrieval[retrievers[0]!]!.summary.questions;

  return (
    <div className="wrap">
      <div className="evals-head">
        <Title>
          <Marked>Evals</Marked>
        </Title>
        <p className="lead">
          {questions} questions about the Node.js docs, each labelled with the sections that answer it. A retriever scores when one of
          those sections comes back near the top.
        </p>
        {runs.length > 1 && (
          <div className="controls">
            <label>
              Run
              <select value={run.file} onChange={(e) => setRunFile(e.target.value)}>
                {runs.map((r) => (
                  <option key={r.file} value={r.file}>
                    {runLabel(r)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </div>

      <Board run={run} />
      <HeadToHead run={run} key={run.file} />
      <CompareRuns runs={runs} />
    </div>
  );
}

function Board({ run }: { run: EvalRun }) {
  const rows = Object.entries(run.retrieval).sort((a, b) => b[1].summary.mrr - a[1].summary.mrr);
  return (
    <section className="section" aria-labelledby="board-h">
      <h2 id="board-h" className="h2">
        Which retriever finds the answer
      </h2>
      <p className="meta">Ranked by mean reciprocal rank: 1.0 means the right section always came first.</p>
      <div className="board" role="table" aria-label="Retrieval scores">
        <div className="board-row head" role="row">
          <span role="columnheader">Retriever</span>
          <span role="columnheader" className="hide-sm">
            MRR
          </span>
          <span role="columnheader" className="num">
            First
          </span>
          <span role="columnheader" className="num hide-sm">
            Top 5
          </span>
          <span role="columnheader" className="num">
            Top 8
          </span>
          <span role="columnheader" className="num hide-sm">
            MRR
          </span>
          <span role="columnheader" className="num hide-sm">
            Median time
          </span>
        </div>
        {rows.map(([key, { summary: s }], i) => (
          <div key={key} className="board-row" role="row">
            <span role="cell" className="board-name">
              {name(key)}
            </span>
            <span role="cell" className="bar" data-best={i === 0} aria-label={`MRR ${s.mrr.toFixed(3)}`}>
              <i style={{ transform: `scaleX(${s.mrr})` }} />
            </span>
            <span role="cell" className="num">
              {pct(s.hitAt['1'] ?? 0)}
            </span>
            <span role="cell" className="num hide-sm">
              {pct(s.hitAt['5'] ?? 0)}
            </span>
            <span role="cell" className="num">
              {pct(s.hitAt['8'] ?? 0)}
            </span>
            <span role="cell" className="num hide-sm">
              {s.mrr.toFixed(3)}
            </span>
            <span role="cell" className="num hide-sm">
              {s.p50Ms < 1000 ? `${s.p50Ms} ms` : `${(s.p50Ms / 1000).toFixed(2)} s`}
            </span>
          </div>
        ))}
      </div>
      <p className="meta" style={{ marginTop: 12 }}>
        First: the right section ranked first. Top 8: it was among the 8 passages an answer is written from.
      </p>
    </section>
  );
}

function HeadToHead({ run }: { run: EvalRun }) {
  const keys = Object.keys(run.retrieval);
  const [a, setA] = useState(keys.includes('hybrid') ? 'hybrid' : keys[0]!);
  const [b, setB] = useState(keys.includes('hybrid+rerank') ? 'hybrid+rerank' : (keys[1] ?? keys[0]!));

  const { changed, better, worse, same } = useMemo(() => {
    const rankB = new Map(run.retrieval[b]!.results.map((r) => [r.id, r.rank]));
    // A miss counts as rank 11: worse than anything in the top 10.
    const score = (r: number | null) => r ?? 11;
    const rows = run.retrieval[a]!.results.map((r) => ({ id: r.id, question: r.question ?? r.id, a: r.rank, b: rankB.get(r.id) ?? null }));
    const changedRows = rows.filter((r) => score(r.a) !== score(r.b));
    changedRows.sort((x, y) => Math.abs(score(y.a) - score(y.b)) - Math.abs(score(x.a) - score(x.b)) || x.id.localeCompare(y.id));
    return {
      changed: changedRows,
      better: changedRows.filter((r) => score(r.b) < score(r.a)).length,
      worse: changedRows.filter((r) => score(r.b) > score(r.a)).length,
      same: rows.length - changedRows.length,
    };
  }, [run, a, b]);

  return (
    <section className="section" aria-labelledby="duel-h">
      <h2 id="duel-h" className="h2">
        Head to head
      </h2>
      <p className="meta">Where two retrievers disagree, question by question.</p>
      <div className="controls">
        <label>
          Compare
          <select value={a} onChange={(e) => setA(e.target.value)}>
            {keys.map((k) => (
              <option key={k} value={k}>
                {name(k)}
              </option>
            ))}
          </select>
        </label>
        <label>
          with
          <select value={b} onChange={(e) => setB(e.target.value)}>
            {keys.map((k) => (
              <option key={k} value={k}>
                {name(k)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {a === b ? (
        <p className="tally">Pick two different retrievers.</p>
      ) : (
        <>
          <p className="tally" aria-live="polite">
            {name(b)} ranks the right section higher for <b>{better}</b> {better === 1 ? 'question' : 'questions'}, lower for <b>{worse}</b>,
            and the same for <b>{same}</b>.
          </p>
          {changed.length > 0 && (
            <ul className="duel" aria-label={`Questions where ${name(a)} and ${name(b)} differ`}>
              <li className="meta" aria-hidden="true">
                <span>Question</span>
                <span className="num">{name(a)}</span>
                <span className="num">{name(b)}</span>
              </li>
              {changed.map((r) => {
                const bWins = (r.b ?? 11) < (r.a ?? 11);
                return (
                  <li key={r.id}>
                    <span className="q">{r.question}</span>
                    <span className="num">
                      <span className={bWins ? undefined : 'better'}>{rankText(r.a)}</span>
                      <span className="visually-hidden"> with {name(a)}</span>
                    </span>
                    <span className="num">
                      <span className={bWins ? 'better' : undefined}>{rankText(r.b)}</span>
                      <span className="visually-hidden"> with {name(b)}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function CompareRuns({ runs }: { runs: EvalRun[] }) {
  const [x, setX] = useState(runs[1]?.file ?? runs[0]!.file);
  const [y, setY] = useState(runs[0]!.file);
  const older = runs.find((r) => r.file === x)!;
  const newer = runs.find((r) => r.file === y)!;
  const keys = Object.keys(newer.retrieval).filter((k) => older.retrieval[k]);

  return (
    <section className="section" aria-labelledby="runs-h">
      <h2 id="runs-h" className="h2">
        Between runs
      </h2>
      {runs.length < 2 ? (
        <>
          <p className="tally">One run so far. Once the next run is saved, this shows which questions moved and by how much. To save one:</p>
          <pre className="cmd">
            <code>npm run eval -- --split all --save --label &quot;what changed&quot;</code>
          </pre>
        </>
      ) : (
        <>
          <div className="controls">
            {[
              ['Before', x, setX],
              ['After', y, setY],
            ].map(([label, value, set]) => (
              <label key={label as string}>
                {label as string}
                <select value={value as string} onChange={(e) => (set as (v: string) => void)(e.target.value)}>
                  {runs.map((r) => (
                    <option key={r.file} value={r.file}>
                      {runLabel(r)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {older.split !== newer.split ? (
            <p className="tally">These runs used different questions ({older.split} and {newer.split}), so their scores don’t compare.</p>
          ) : (
            <div className="table-wrap">
              <table className="deltas">
                <thead>
                  <tr>
                    <th scope="col">Retriever</th>
                    <th scope="col" className="num">
                      First
                    </th>
                    <th scope="col" className="num">
                      Top 8
                    </th>
                    <th scope="col" className="num">
                      MRR
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {keys.map((k) => {
                    const o = older.retrieval[k]!.summary;
                    const n = newer.retrieval[k]!.summary;
                    const cell = (before: number, after: number, fmt: (v: number) => string) => {
                      const d = after - before;
                      return (
                        <td className={`num${d > 0.0005 ? ' up' : ''}`}>
                          {fmt(after)}{' '}
                          <span className="meta">{Math.abs(d) < 0.0005 ? 'no change' : `${d > 0 ? 'up' : 'down'} ${fmt(Math.abs(d))}`}</span>
                        </td>
                      );
                    };
                    return (
                      <tr key={k}>
                        <th scope="row">{name(k)}</th>
                        {cell(o.hitAt['1'] ?? 0, n.hitAt['1'] ?? 0, pct)}
                        {cell(o.hitAt['8'] ?? 0, n.hitAt['8'] ?? 0, pct)}
                        {cell(o.mrr, n.mrr, (v) => v.toFixed(3))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
