import { CopilotError } from './config.ts';

/** One line of the session stream the supervisor reads. */
export type Item = Record<string, unknown>;

/** The few session events the runner reads. The real session emits many more; they are ignored. */
export interface SessionEvent {
  type: string;
  data?: unknown;
}

/** The part of a Copilot SDK session the runner uses, so a test can stand in for it. */
export interface SessionLike {
  on(handler: (event: SessionEvent) => void): () => void;
  sendAndWait(options: { prompt: string }, timeout?: number): Promise<unknown>;
  abort(): Promise<void>;
  disconnect(): Promise<void>;
}

/** What one waking is run with. */
export interface Waking {
  session: SessionLike;
  prompt: string;
  maxTurns: number;
  emit(item: Item): void;
  /** Longest the whole waking may take, in milliseconds. */
  timeoutMs?: number;
}

/** Longest a waking may run: the session's own turn cap is the normal limit, this is the backstop. */
const BACKSTOP_MS = 60 * 60_000;

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** A count from the wire: a finite non-negative number, or 0. */
function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Drives one waking: sends the prompt, lets the Copilot session run its own loop over our tools,
 * writes the stream lines the supervisor expects and stops the session at the turn cap.
 * The result line carries usage in the owned-loop shape: uncached input, cached input and output.
 */
export async function runWaking(w: Waking): Promise<void> {
  let turns = 0;
  let input = 0;
  let cached = 0;
  let output = 0;
  let text = '';
  let capped = false;
  const off = w.session.on((event) => {
    const data = record(event.data);
    if (event.type === 'assistant.turn_start') {
      turns++;
      if (turns > w.maxTurns && !capped) {
        capped = true;
        void w.session.abort().catch(() => {});
      }
    } else if (event.type === 'assistant.message') {
      if (typeof data.content === 'string' && data.content !== '') text = data.content;
      w.emit({
        type: 'assistant',
        message: { content: text === '' ? [] : [{ type: 'text', text }] },
      });
    } else if (event.type === 'tool.execution_start') {
      w.emit({
        type: 'assistant',
        message: {
          content: [
            {
              type: 'tool_use',
              name: String(data.toolName ?? ''),
              id: String(data.toolCallId ?? ''),
              input: JSON.stringify(data.arguments ?? {}),
            },
          ],
        },
      });
    } else if (event.type === 'assistant.usage') {
      const cache = count(data.cacheReadTokens);
      // The service reports total input; the meter wants the uncached part and the cached part apart.
      input += Math.max(0, count(data.inputTokens) - cache);
      cached += cache;
      output += count(data.outputTokens);
    }
  });
  const usage = (): Item => ({
    input_tokens: input,
    cached_input_tokens: cached,
    output_tokens: output,
  });
  try {
    await w.session.sendAndWait({ prompt: w.prompt }, w.timeoutMs ?? BACKSTOP_MS);
    if (capped) throw new CopilotError('The waking reached GELDAR_RUN_MAX_TURNS.');
    w.emit({
      type: 'result',
      is_error: false,
      num_turns: turns,
      total_cost_usd: 0,
      result: text,
      usage: usage(),
      cost_source: 'unavailable_subscription',
    });
  } catch (err) {
    w.emit({
      type: 'result',
      is_error: true,
      num_turns: turns,
      total_cost_usd: 0,
      usage: usage(),
      cost_source: 'unavailable_subscription',
    });
    throw err;
  } finally {
    off();
    await w.session.disconnect().catch(() => {});
  }
}
