import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import type {
  BetaMessage,
  BetaSearchResultBlockParam,
  BetaTextBlockParam,
  MessageCreateParamsNonStreaming,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { HttpError } from './errors.ts';

/*
 * Answers through the Claude Code CLI the machine is signed in to, for running RAG Engine
 * locally on a Claude subscription instead of an API key. The CLI has no search-result
 * citations, so Claude returns its quotes as JSON and every quote is checked against the
 * passage it names before it becomes a citation. The reply is shaped like the API's, so
 * the cache, the source list and the UI don't know the difference.
 */

const TIMEOUT_MS = 180_000;

const FORMAT = `

The search results are numbered passages. Reply in the JSON format you are given:
- "blocks" is the answer in order, split wherever the supporting passage changes. Joined, the blocks' "text" must read as one answer, so keep the spaces and line breaks between them.
- Each block's "citations" lists the passages that support that block. "quote" is copied word for word from that passage: one or two sentences, exact characters, no ellipses. A block with no support from the passages has no citations.`;

const SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    blocks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          citations: {
            type: 'array',
            items: {
              type: 'object',
              properties: { passage: { type: 'integer' }, quote: { type: 'string' } },
              required: ['passage', 'quote'],
            },
          },
        },
        required: ['text', 'citations'],
      },
    },
  },
  required: ['blocks'],
});

interface Reply {
  blocks: Array<{ text: string; citations: Array<{ passage: number; quote: string }> }>;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * Finds `quote` in `passage`, tolerating whitespace and case differences, and returns the
 * passage's own wording so the citation shows the source exactly. Null when it isn't there.
 */
export function locateQuote(passage: string, quote: string): string | null {
  const q = squash(quote).replace(/^["“]|["”]$/g, '');
  if (q.length < 8) return null;
  // Map each character of the squashed passage back to its offset in the original.
  const offsets: number[] = [];
  let flat = '';
  let prevSpace = true;
  for (let i = 0; i < passage.length; i++) {
    const ch = passage[i]!;
    if (/\s/.test(ch)) {
      if (prevSpace) continue;
      flat += ' ';
      prevSpace = true;
    } else {
      flat += ch;
      prevSpace = false;
    }
    offsets.push(i);
  }
  let at = flat.indexOf(q);
  if (at < 0) at = flat.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return null;
  const start = offsets[at]!;
  const end = offsets[at + q.length - 1]! + 1;
  return passage.slice(start, end);
}

/** Builds the prompt: numbered passages, then the question. */
export function buildPrompt(params: MessageCreateParamsNonStreaming): { prompt: string; results: BetaSearchResultBlockParam[] } {
  const content = params.messages[0]?.content;
  const blocks = Array.isArray(content) ? content : [];
  const results = blocks.filter((b): b is BetaSearchResultBlockParam => b.type === 'search_result');
  const question = blocks
    .filter((b): b is BetaTextBlockParam => b.type === 'text')
    .map((b) => b.text)
    .join('\n');
  const passages = results
    .map((r, i) => `<passage number="${i + 1}" title="${r.title.replace(/"/g, "'")}">\n${r.content.map((c) => c.text).join('\n')}\n</passage>`)
    .join('\n\n');
  return { prompt: `${passages}\n\nQuestion: ${question}`, results };
}

/** Turns the CLI's JSON reply into an API-shaped message, keeping only quotes the passages contain. */
export function toMessage(reply: Reply, results: BetaSearchResultBlockParam[], model: string): BetaMessage {
  const content = reply.blocks.map((b) => {
    const citations = b.citations.flatMap((c) => {
      const r = results[c.passage - 1];
      if (!r) return [];
      const cited = locateQuote(r.content.map((x) => x.text).join('\n'), c.quote);
      if (!cited) return [];
      return [
        {
          type: 'search_result_location' as const,
          source: r.source,
          title: r.title,
          cited_text: cited,
          search_result_index: c.passage - 1,
          start_block_index: 0,
          end_block_index: 0,
        },
      ];
    });
    return { type: 'text' as const, text: b.text, citations: citations.length ? citations : null };
  });
  return {
    id: 'cli',
    type: 'message',
    role: 'assistant',
    model,
    content,
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
  } as unknown as BetaMessage;
}

function run(args: string[], input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    // A neutral working directory, so no project's CLAUDE.md is read.
    const child = spawn('claude', args, { cwd: tmpdir(), stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new HttpError(502, 'Claude took too long to answer'));
    }, TIMEOUT_MS);
    child.stdout.on('data', (d: Buffer) => (out += d));
    child.stderr.on('data', (d: Buffer) => (err += d));
    child.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(
        e.code === 'ENOENT'
          ? new HttpError(503, 'answers are unavailable: the claude CLI is not installed')
          : new HttpError(502, 'could not start the claude CLI'),
      );
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (out.trim()) resolve(out);
      else reject(new HttpError(502, `the claude CLI exited with code ${code}${err ? `: ${err.trim().slice(0, 200)}` : ''}`));
    });
    child.stdin.end(input);
  });
}

export async function createMessageViaCli(params: MessageCreateParamsNonStreaming): Promise<BetaMessage> {
  const { prompt, results } = buildPrompt(params);
  const system = (typeof params.system === 'string' ? params.system : '') + FORMAT;
  const args = [
    '-p',
    '--output-format', 'json',
    '--model', params.model,
    '--system-prompt', system,
    '--json-schema', SCHEMA,
    // Nothing but the model: no tools, no user or project settings, no MCP servers, nothing saved.
    '--tools', '',
    '--setting-sources', '',
    '--strict-mcp-config',
    '--no-session-persistence',
  ];
  const effort = (params as { output_config?: { effort?: string } }).output_config?.effort;
  if (effort) args.push('--effort', effort);

  const raw = await run(args, prompt);
  let out: { is_error?: boolean; result?: string; structured_output?: Reply };
  try {
    out = JSON.parse(raw);
  } catch {
    throw new HttpError(502, 'the claude CLI returned something that is not JSON');
  }
  if (out.is_error) {
    const msg = String(out.result ?? '');
    if (/log ?in|auth|credential/i.test(msg)) throw new HttpError(503, 'answers are unavailable: sign in with `claude` first');
    if (/rate|limit|usage/i.test(msg)) throw new HttpError(429, 'the Claude usage limit is reached, try again later');
    throw new HttpError(502, 'Claude returned an error');
  }
  const reply = out.structured_output;
  if (!reply || !Array.isArray(reply.blocks)) throw new HttpError(502, 'Claude did not return an answer in the expected shape');
  return toMessage(reply, results, params.model);
}
