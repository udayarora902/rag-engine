import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

// Saved by `npm run eval -- --save` in the repo root (src/eval/run.ts).
export interface QuestionResult {
  id: string;
  question: string;
  rank: number | null;
  ms: number;
  top: string;
}

export interface Summary {
  questions: number;
  hitAt: Record<string, number>;
  mrr: number;
  p50Ms: number;
  p95Ms: number;
}

export interface EvalRun {
  file: string;
  label: string | null;
  createdAt: string;
  commit: string | null;
  split: string;
  retrieval: Record<string, { summary: Summary; results: QuestionResult[] }>;
}

const RUNS = path.join(process.cwd(), "..", "evals", "runs");

/** Newest first. Read at build time, so a new run shows up after the next build. */
export async function loadRuns(): Promise<EvalRun[]> {
  let files: string[];
  try {
    files = (await readdir(RUNS)).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const runs = await Promise.all(
    files.map(async (file) => ({
      file,
      ...(JSON.parse(await readFile(path.join(RUNS, file), "utf8")) as Omit<
        EvalRun,
        "file"
      >),
    })),
  );
  return runs
    .filter((r) => r.retrieval)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
