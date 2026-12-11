// Agent-facing MCP server (protocol 2025-11-25, Streamable HTTP, stateful).
// Every MCP session = one Planproof session owned by the authenticated agent.
// There is no approve/apply/retry tool: authorization happens only through the
// independently authenticated reviewer API.

import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { bearer, type KeyRing } from './auth.ts';
import { SERVER_INSTRUCTIONS, type Engine } from './engine.ts';

interface McpSessionEntry {
  transport: StreamableHTTPServerTransport;
  agent: string;
}

type JsonSchema = { type?: string; properties?: Record<string, JsonSchema>; required?: string[] };

/** Minimal JSON-schema check: object shape, required keys, primitive types. */
export function validateArgs(schema: unknown, args: unknown): string | null {
  if (args === undefined) args = {};
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return 'arguments must be a JSON object';
  const sc = (schema ?? {}) as JsonSchema;
  const a = args as Record<string, unknown>;
  for (const req of sc.required ?? []) if (a[req] === undefined) return `missing required argument "${req}"`;
  for (const [k, v] of Object.entries(a)) {
    const t = sc.properties?.[k]?.type;
    if (!t || v === null) continue;
    const ok =
      t === 'string' ? typeof v === 'string'
      : t === 'number' || t === 'integer' ? typeof v === 'number'
      : t === 'boolean' ? typeof v === 'boolean'
      : t === 'array' ? Array.isArray(v)
      : t === 'object' ? typeof v === 'object'
      : true;
    if (!ok) return `argument "${k}" must be of type ${t}`;
  }
  if (JSON.stringify(a).length > 200_000) return 'arguments too large';
  return null;
}

export class McpGateway {
  private readonly engine: Engine;
  private readonly agents: KeyRing;
  private readonly sessions = new Map<string, McpSessionEntry>();
  private readonly allowedHosts: string[];

  constructor(engine: Engine, agents: KeyRing, allowedHosts: string[]) {
    this.engine = engine;
    this.agents = agents;
    this.allowedHosts = allowedHosts;
  }

  private buildServer(sessionId: () => string | undefined, agent: string): Server {
    const server = new Server({ name: 'planproof', version: '0.2.0' }, { capabilities: { tools: {} }, instructions: SERVER_INSTRUCTIONS });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: this.engine.listTools() as never }));
    server.setRequestHandler(CallToolRequestSchema, async (req) => {
      const sid = sessionId();
      if (!sid) return { content: [{ type: 'text', text: 'No session' }], isError: true };
      const tool = this.engine.listTools().find((t) => t.name === req.params.name);
      if (!tool) return { content: [{ type: 'text', text: `Unknown tool ${req.params.name}` }], isError: true };
      const invalid = validateArgs(tool.inputSchema, req.params.arguments);
      if (invalid) return { content: [{ type: 'text', text: `Invalid arguments: ${invalid}` }], isError: true };
      try {
        return (await this.engine.handleCall(sid, req.params.name, (req.params.arguments ?? {}) as Record<string, unknown>, agent)) as never;
      } catch (err) {
        return { content: [{ type: 'text', text: `Planproof error: ${(err as Error).message}` }], isError: true };
      }
    });
    return server;
  }

  /** Handle one HTTP request to /mcp. `body` is the parsed JSON body (POST) or undefined. */
  async handle(req: IncomingMessage, res: ServerResponse, body: unknown): Promise<void> {
    const key = bearer(req.headers.authorization);
    const agent = this.agents.identify(key);
    if (!agent) {
      res.writeHead(401, { 'content-type': 'application/json', 'www-authenticate': 'Bearer realm="planproof-agent"' });
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'Agent authentication required (Bearer ppa_… key)' }, id: null }));
      return;
    }
    const sidHeader = req.headers['mcp-session-id'];
    const sid = Array.isArray(sidHeader) ? sidHeader[0] : sidHeader;

    if (sid) {
      const entry = this.sessions.get(sid);
      // Unknown session, or a session owned by a different agent: indistinguishable 404.
      if (!entry || entry.agent !== agent) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'Session not found' }, id: null }));
        return;
      }
      await entry.transport.handleRequest(req, res, body);
      return;
    }

    // No session id: must be an initialize request.
    const isInit = Array.isArray(body) ? body.some((m) => m?.method === 'initialize') : (body as { method?: string } | undefined)?.method === 'initialize';
    if (req.method !== 'POST' || !isInit) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Bad request: missing Mcp-Session-Id (send initialize first)' }, id: null }));
      return;
    }
    let assigned: string | undefined;
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true,
      enableDnsRebindingProtection: true,
      allowedHosts: this.allowedHosts,
      onsessioninitialized: (newId) => {
        assigned = newId;
        this.sessions.set(newId, { transport, agent });
        const clientInfo = (Array.isArray(body) ? body[0] : body) as { params?: { clientInfo?: { name?: string } } };
        this.engine.createSession(`MCP session (${clientInfo?.params?.clientInfo?.name ?? 'agent'})`, clientInfo?.params?.clientInfo?.name, {
          id: newId,
          agent,
        });
      },
    });
    transport.onclose = () => {
      if (assigned) this.sessions.delete(assigned);
    };
    const server = this.buildServer(() => assigned, agent);
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }

  sessionCount(): number {
    return this.sessions.size;
  }
}
