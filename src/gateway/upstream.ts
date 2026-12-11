// Connections to upstream MCP servers (the real systems the agent acts on).

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { hashValue } from '../core/hash.ts';
import type { ToolDef } from '../core/types.ts';

export interface UpstreamConfig {
  name: string;
  /** Streamable HTTP endpoint, or... */
  url?: string;
  headers?: Record<string, string>;
  /** ...a local command (stdio). */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  /** Trust tool annotations from this server (MCP spec: untrusted by default). */
  trusted?: boolean;
}

export interface UpstreamTool extends ToolDef {
  defHash: string;
  raw: Record<string, unknown>;
}

export class Upstream {
  readonly config: UpstreamConfig;
  private client?: Client;
  tools: UpstreamTool[] = [];

  constructor(config: UpstreamConfig) {
    this.config = config;
  }

  get name(): string {
    return this.config.name;
  }

  async connect(): Promise<void> {
    const client = new Client({ name: 'planproof-gateway', version: '0.1.0' });
    if (this.config.url) {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(this.config.url), {
          requestInit: { headers: this.config.headers ?? {} },
        }),
      );
    } else if (this.config.command) {
      await client.connect(
        new StdioClientTransport({
          command: this.config.command,
          args: this.config.args ?? [],
          env: { ...(process.env as Record<string, string>), ...(this.config.env ?? {}) },
        }),
      );
    } else {
      throw new Error(`Upstream ${this.config.name} needs a url or a command`);
    }
    this.client = client;
    await this.refreshTools();
  }

  async refreshTools(): Promise<UpstreamTool[]> {
    const client = this.requireClient();
    const out: UpstreamTool[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined);
      for (const t of page.tools) {
        const raw = t as unknown as Record<string, unknown>;
        out.push({
          server: this.name,
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          outputSchema: (t as { outputSchema?: unknown }).outputSchema,
          annotations: (t as { annotations?: ToolDef['annotations'] }).annotations,
          defHash: hashValue({ name: t.name, description: t.description ?? null, inputSchema: t.inputSchema ?? null }),
          raw,
        });
      }
      cursor = page.nextCursor;
    } while (cursor);
    this.tools = out;
    return out;
  }

  tool(name: string): UpstreamTool | undefined {
    return this.tools.find((t) => t.name === name);
  }

  async call(name: string, args: Record<string, unknown>): Promise<unknown> {
    const client = this.requireClient();
    return client.callTool({ name, arguments: args });
  }

  async close(): Promise<void> {
    await this.client?.close();
  }

  private requireClient(): Client {
    if (!this.client) throw new Error(`Upstream ${this.name} is not connected`);
    return this.client;
  }
}
