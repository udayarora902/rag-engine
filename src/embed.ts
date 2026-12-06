import { env, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';
import { resolve } from 'node:path';
import { config } from './config.ts';

/**
 * bge-small-en-v1.5 runs locally on CPU (about 34 MB quantized), so the project
 * works without an API key. Changing the model means changing EMBEDDING_DIM and
 * the vector column, then re-embedding every chunk.
 */
export const EMBEDDING_MODEL = 'Xenova/bge-small-en-v1.5';
export const EMBEDDING_DIM = 384;
/** The model reads at most 512 tokens; anything longer is truncated. */
export const MODEL_MAX_TOKENS = 512;
// bge models expect this instruction on queries (not on passages).
const QUERY_INSTRUCTION = 'Represent this sentence for searching relevant passages: ';

env.cacheDir = resolve(config.modelCacheDir);

let loading: Promise<FeatureExtractionPipeline> | undefined;

function model(): Promise<FeatureExtractionPipeline> {
  loading ??= pipeline('feature-extraction', EMBEDDING_MODEL, { dtype: 'q8' }).catch((err: unknown) => {
    loading = undefined; // let the next call retry a failed download
    throw err;
  });
  return loading;
}

/** Load the model now instead of on the first document. */
export async function warmUp(): Promise<void> {
  await model();
}

export async function countTokens(text: string): Promise<number> {
  const m = await model();
  return m.tokenizer.encode(text, { add_special_tokens: false }).length;
}

/** Returns a synchronous token counter once the model has loaded. */
export async function tokenCounter(): Promise<(text: string) => number> {
  const m = await model();
  return (text) => m.tokenizer.encode(text, { add_special_tokens: false }).length;
}

async function embed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const m = await model();
  const output = await m(texts, { pooling: 'cls', normalize: true });
  try {
    const vectors = output.tolist() as number[][];
    if (vectors[0]?.length !== EMBEDDING_DIM) {
      throw new Error(`expected ${EMBEDDING_DIM}-dim embeddings, got ${vectors[0]?.length}`);
    }
    return vectors;
  } finally {
    output.dispose();
  }
}

export function embedPassages(texts: string[]): Promise<number[][]> {
  return embed(texts);
}

export async function embedQuery(text: string): Promise<number[]> {
  const [vector] = await embed([QUERY_INSTRUCTION + text]);
  return vector!;
}

/** pgvector's text format: [0.1,0.2,...] */
export function toSqlVector(vector: number[]): string {
  return `[${vector.join(',')}]`;
}
