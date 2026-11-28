import { describe, expect, it } from 'vitest';
import { CopilotError } from './config.ts';
import { type Item, runWaking, type SessionEvent, type SessionLike } from './run.ts';

/** A stand-in session: `script` plays its events when the prompt is sent. */
function fake(
  script: (emit: (e: SessionEvent) => void, abort: () => void) => Promise<void> | void,
) {
  let handler: (e: SessionEvent) => void = () => {};
  let aborted = false;
  let disconnected = false;
  const session: SessionLike = {
    on(h) {
      handler = h;
      return () => {
        handler = () => {};
      };
    },
    async sendAndWait() {
      await script(
        (e) => handler(e),
        () => {
          aborted = true;
        },
      );
      return undefined;
    },
    async abort() {
      aborted = true;
    },
    async disconnect() {
      disconnected = true;
    },
  };
  return { session, state: () => ({ aborted, disconnected }) };
}

const run = async (f: ReturnType<typeof fake>, maxTurns = 5) => {
  const items: Item[] = [];
  let error: unknown;
  await runWaking({
    session: f.session,
    prompt: 'wake',
    maxTurns,
    emit: (i) => items.push(i),
  }).catch((e) => {
    error = e;
  });
  return { items, error };
};

describe('one Copilot waking', () => {
  it('streams text and tool calls, then a result with owned-loop usage and no cost', async () => {
    const f = fake((emit) => {
      emit({ type: 'assistant.turn_start' });
      emit({
        type: 'tool.execution_start',
        data: { toolName: 'world-look', toolCallId: 'c1', arguments: { a: 1 } },
      });
      emit({
        type: 'assistant.usage',
        data: { inputTokens: 1000, cacheReadTokens: 800, outputTokens: 50 },
      });
      emit({ type: 'assistant.turn_start' });
      emit({ type: 'assistant.message', data: { content: 'Resting now.' } });
      emit({
        type: 'assistant.usage',
        data: { inputTokens: 500, cacheReadTokens: 500, outputTokens: 20 },
      });
    });
    const { items, error } = await run(f);
    expect(error).toBeUndefined();
    expect(items[0]).toEqual({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', name: 'world-look', id: 'c1', input: '{"a":1}' }] },
    });
    expect(items.at(-1)).toEqual({
      type: 'result',
      is_error: false,
      num_turns: 2,
      total_cost_usd: 0,
      result: 'Resting now.',
      usage: { input_tokens: 200, cached_input_tokens: 1300, output_tokens: 70 },
      cost_source: 'unavailable_subscription',
    });
    expect(f.state().disconnected).toBe(true);
  });

  it('aborts at the turn cap and reports an error result', async () => {
    const f = fake((emit) => {
      for (let i = 0; i < 4; i++) emit({ type: 'assistant.turn_start' });
    });
    const { items, error } = await run(f, 3);
    expect(error).toBeInstanceOf(CopilotError);
    expect(f.state().aborted).toBe(true);
    expect(items.at(-1)).toMatchObject({ type: 'result', is_error: true, num_turns: 4 });
  });

  it('reports an error result and still disconnects when the session fails', async () => {
    const f = fake(() => {
      throw new Error('boom with a secret');
    });
    const { items, error } = await run(f);
    expect((error as Error).message).toContain('boom');
    expect(items.at(-1)).toMatchObject({ type: 'result', is_error: true });
    expect(JSON.stringify(items)).not.toContain('secret');
    expect(f.state().disconnected).toBe(true);
  });

  it('ignores malformed counts', async () => {
    const f = fake((emit) => {
      emit({
        type: 'assistant.usage',
        data: { inputTokens: 'x', cacheReadTokens: -5, outputTokens: Number.NaN },
      });
    });
    const { items } = await run(f);
    expect(items.at(-1)).toMatchObject({
      usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0 },
    });
  });
});
