import {
  AutoModelForSequenceClassification,
  AutoTokenizer,
  type PreTrainedModel,
  type PreTrainedTokenizer,
} from '@huggingface/transformers';
import './embed.ts'; // sets the shared model cache directory

/**
 * A cross-encoder reads the question and a passage together, so it judges
 * relevance far better than comparing two separately computed vectors, but it
 * has to run once per passage. That is why it only rescores the few dozen
 * candidates hybrid search already found.
 *
 * ms-marco-MiniLM-L-6-v2 is 23 MB and rescores 30 passages in about half a
 * second on a laptop CPU. bge-reranker-base ranked about the same on the Node.js
 * docs but took 4-5 seconds and is 288 MB.
 */
export const RERANK_MODEL = 'Xenova/ms-marco-MiniLM-L-6-v2';
/** Hybrid search candidates the reranker rescores. */
export const RERANK_CANDIDATES = 30;
/** Passages kept after reranking, the ones the answer is written from. */
export const RERANK_TOP = 8;

interface Loaded {
  tokenizer: PreTrainedTokenizer;
  model: PreTrainedModel;
}

let loading: Promise<Loaded> | undefined;

function load(): Promise<Loaded> {
  loading ??= Promise.all([
    AutoTokenizer.from_pretrained(RERANK_MODEL),
    AutoModelForSequenceClassification.from_pretrained(RERANK_MODEL, { dtype: 'q8' }),
  ])
    .then(([tokenizer, model]) => ({ tokenizer, model }))
    .catch((err: unknown) => {
      loading = undefined; // let the next call retry a failed download
      throw err;
    });
  return loading;
}

export async function warmUpReranker(): Promise<void> {
  await load();
}

/** What the reranker reads for a search result: its heading trail, then its text. */
export function passageText(r: { headingPath: string[]; content: string }): string {
  return `${r.headingPath.join(' > ')}\n${r.content}`;
}

/** Relevance scores (logits, higher is more relevant), one per passage, in input order. */
export async function scorePassages(question: string, passages: string[]): Promise<number[]> {
  if (passages.length === 0) return [];
  const { tokenizer, model } = await load();
  const inputs = tokenizer(new Array<string>(passages.length).fill(question), {
    text_pair: passages,
    padding: true,
    truncation: true,
    max_length: 512,
  });
  const { logits } = await model(inputs);
  try {
    return Array.from(logits.data as Float32Array);
  } finally {
    logits.dispose();
  }
}

/**
 * Reorders items by cross-encoder score and keeps the best `top`. Ties keep
 * the incoming (hybrid search) order.
 */
export async function rerank<T>(
  question: string,
  items: T[],
  toText: (item: T) => string,
  top = RERANK_TOP,
): Promise<Array<T & { rerankScore: number }>> {
  const scores = await scorePassages(question, items.map(toText));
  return items
    .map((item, i) => ({ ...item, rerankScore: scores[i]! }))
    .map((item, i) => ({ item, i }))
    .sort((a, b) => b.item.rerankScore - a.item.rerankScore || a.i - b.i)
    .slice(0, top)
    .map(({ item }) => item);
}
