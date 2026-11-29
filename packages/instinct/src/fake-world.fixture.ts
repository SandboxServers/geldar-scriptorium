// A fake world for the instinct tests: an MCP server on 127.0.0.1 that answers the two tools the step calls, `wait`
// and `act`. Replies come from a script (one list per tool, consumed in order, the last reply repeats); every call is
// recorded. Test-only: nothing here is imported by product code.
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

/** The key the fake world accepts by default (a valid key: 40 printable characters). */
export const FAKE_KEY = 'k'.repeat(40);

export interface WorldCall {
  name: string;
  args: Record<string, unknown>;
  /** The HTTP headers of the request that carried the call (lower-case names). */
  headers: Record<string, string | string[] | undefined>;
}

/** One HTTP request the world received (an initialize, a notification or a call), with its headers. */
export interface WorldRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
}

/** The replies for each tool, as the text the world would return. */
export interface WorldScript {
  wait?: string[];
  act?: string[];
}

export interface FakeWorld {
  /** The MCP endpoint, `http://127.0.0.1:<port>/p/life1`. */
  url: string;
  /** Every tool call the world received, in order. */
  calls: WorldCall[];
  /** Every HTTP request the world received, in order: zero means the step never touched the world. */
  requests: WorldRequest[];
  /**
   * How many times a wait moved the shared delivered mark. The real world does that for a plain wait; a wait with
   * peek:true moves it only when it is not on a keyed connection (peek is ignored there). Zero means no corruption.
   */
  readonly advanced: number;
  close(): Promise<void>;
}

const TOOLS = ['wait', 'act'] as const;

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text === '' ? undefined : JSON.parse(text);
}

/** A stateless MCP server: each request gets its own server and transport over the shared script and call log. */
function serverFor(
  script: WorldScript,
  calls: WorldCall[],
  headers: WorldCall['headers'],
  key: string,
  state: { advanced: number },
): Server {
  const queues: Record<string, string[]> = {
    wait: [...(script.wait ?? [])],
    act: [...(script.act ?? [])],
  };
  const server = new Server(
    { name: 'fake-world', version: '0.0.0' },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map((name) => ({ name, inputSchema: { type: 'object' as const } })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const args = (request.params.arguments ?? {}) as Record<string, unknown>;
    calls.push({ name, args, headers });
    if (name === 'wait') {
      // The real semantics: peek counts only with the instinct key header; any other wait marks events delivered.
      const keyed = headers['x-geldar-instinct-key'] === key;
      if (!(keyed && args.peek === true)) state.advanced += 1;
    }
    const queue = queues[name];
    const text = queue && queue.length > 1 ? (queue.shift() as string) : (queue?.[0] ?? '{}');
    // A scripted reply that starts with ERROR: is an error answer (isError) whose text is the rest.
    if (text.startsWith('ERROR:')) {
      return { isError: true, content: [{ type: 'text', text: text.slice(6) }] };
    }
    return { content: [{ type: 'text', text }] };
  });
  return server;
}

/** Starts the fake world on a free port of 127.0.0.1. Close it when the test ends. */
export async function startFakeWorld(
  script: WorldScript = {},
  options: { key?: string } = {},
): Promise<FakeWorld> {
  const calls: WorldCall[] = [];
  const requests: WorldRequest[] = [];
  const state = { advanced: 0 };
  const key = options.key ?? FAKE_KEY;
  const http = createServer(async (req, res) => {
    try {
      requests.push({ method: req.method ?? '', headers: { ...req.headers } });
      const body = await readBody(req);
      const server = serverFor(script, calls, { ...req.headers }, key, state);
      // No session id: each request is one exchange, so the server needs no state between requests.
      const transport = new StreamableHTTPServerTransport({});
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch {
      if (!res.headersSent) res.writeHead(400).end();
    }
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const { port } = http.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/p/life1`,
    calls,
    requests,
    get advanced() {
      return state.advanced;
    },
    close: () =>
      new Promise<void>((resolve) => {
        http.close(() => resolve());
        http.closeAllConnections();
      }),
  };
}
