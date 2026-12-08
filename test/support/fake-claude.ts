import type { BetaMessage, BetaTextBlock } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { CreateMessage } from '../../src/answer.ts';

type Cite = { source: string; text?: string };

export function message(blocks: Array<{ text: string; cite?: Cite[] }>, stop: BetaMessage['stop_reason'] = 'end_turn'): BetaMessage {
  const content: BetaTextBlock[] = blocks.map((b) => ({
    type: 'text',
    text: b.text,
    citations: b.cite?.length
      ? b.cite.map((c) => ({
          type: 'search_result_location' as const,
          source: c.source,
          title: null,
          cited_text: c.text ?? 'quoted text',
          search_result_index: 0,
          start_block_index: 0,
          end_block_index: 1,
        }))
      : null,
  }));
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-test',
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 20 },
  } as unknown as BetaMessage;
}

/** A fake Claude that cites the best passage it was given, and records every request. */
export function fakeClaude(reply?: (params: MessageCreateParamsNonStreaming) => BetaMessage) {
  const calls: MessageCreateParamsNonStreaming[] = [];
  const create: CreateMessage = async (params) => {
    calls.push(params);
    if (reply) return reply(params);
    const [first] = params.messages[0]!.content as Array<{ type: string; source?: string }>;
    return message([{ text: 'From the docs. ', cite: [{ source: first!.source! }] }]);
  };
  return { create, calls };
}
