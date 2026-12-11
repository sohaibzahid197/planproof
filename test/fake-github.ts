// In-memory stand-in for GitHub's MCP server, used only by tests.
// Same tool names and argument shapes as github-mcp-server v2.x.

import { hashValue } from '../src/core/hash.ts';
import type { UpstreamLike } from '../src/gateway/engine.ts';

interface Issue {
  number: number;
  title: string;
  state: 'open' | 'closed';
  state_reason: string | null;
  labels: string[];
  comments: { id: number; body: string }[];
  updated: number;
}

const TOOL_NAMES = [
  'issue_read',
  'list_issues',
  'issue_write',
  'add_issue_comment',
  'get_label',
  'label_write',
  'get_file_contents',
  'create_or_update_file',
];

export class FakeGitHub implements UpstreamLike {
  readonly name = 'github';
  readonly config = { trusted: false };
  issues = new Map<number, Issue>();
  labels = new Set<string>(['bug', 'security', 'area/api']);
  files = new Map<string, string>([['release/2.0:CHANGELOG.md', '# Changelog\n\n## [Unreleased]\n']]);
  calls: { name: string; args: Record<string, unknown> }[] = [];
  private nextNumber = 1;
  private nextId = 1000;
  private clock = 1;
  tools = TOOL_NAMES.map((name) => ({
    server: 'github',
    name,
    description: `fake ${name}`,
    inputSchema: { type: 'object' },
    defHash: hashValue({ name }),
    raw: { name, description: `fake ${name}`, inputSchema: { type: 'object' } } as Record<string, unknown>,
  }));

  constructor() {
    for (const [title, labels] of [
      ['Export drops images', ['bug']],
      ['Search ignores accents', ['bug']],
      ['Crash on empty title', ['bug']],
      ['Session token in debug log', ['bug', 'security']],
    ] as const) {
      this.addIssue(title, [...labels]);
    }
  }

  addIssue(title: string, labels: string[] = []): Issue {
    const issue: Issue = { number: this.nextNumber++, title, state: 'open', state_reason: null, labels, comments: [], updated: this.clock++ };
    this.issues.set(issue.number, issue);
    return issue;
  }

  /** Simulate another person changing an issue (for drift tests). */
  externalComment(n: number, body: string): void {
    const i = this.issues.get(n)!;
    i.comments.push({ id: this.nextId++, body });
    i.updated = this.clock++;
  }

  private ok(value: unknown) {
    return { content: [{ type: 'text', text: JSON.stringify(value) }] };
  }

  private err(msg: string) {
    return { content: [{ type: 'text', text: msg }], isError: true };
  }

  private view(i: Issue) {
    return {
      number: i.number,
      title: i.title,
      state: i.state.toUpperCase(),
      state_reason: i.state_reason,
      labels: i.labels.map((name) => ({ name })),
      comments: i.comments.length,
      updated_at: `2026-12-11T00:00:${String(i.updated).padStart(2, '0')}Z`,
    };
  }

  async call(name: string, args: Record<string, unknown>): Promise<unknown> {
    this.calls.push({ name, args });
    const n = Number(args.issue_number);
    switch (name) {
      case 'list_issues':
        return this.ok({ issues: [...this.issues.values()].filter((i) => i.state === 'open').map((i) => this.view(i)) });
      case 'issue_read': {
        const i = this.issues.get(n);
        if (!i) return this.err(`issue ${n} not found`);
        if (args.method === 'get') return this.ok(this.view(i));
        if (args.method === 'get_comments') return this.ok(i.comments);
        if (args.method === 'get_labels') return this.ok(i.labels.map((l) => ({ name: l })));
        return this.err('bad method');
      }
      case 'issue_write': {
        if (args.method === 'create') {
          const i = this.addIssue(String(args.title), (args.labels as string[]) ?? []);
          return this.ok({ id: String(this.nextId++), url: `https://github.com/${String(args.owner)}/${String(args.repo)}/issues/${i.number}` });
        }
        const i = this.issues.get(n);
        if (!i) return this.err(`issue ${n} not found`);
        if (args.state) i.state = String(args.state) as Issue['state'];
        if (args.state_reason) i.state_reason = String(args.state_reason);
        if (args.labels) i.labels = args.labels as string[];
        if (args.title) i.title = String(args.title);
        i.updated = this.clock++;
        return this.ok({ id: String(n), url: `https://github.com/o/r/issues/${n}` });
      }
      case 'add_issue_comment': {
        const i = this.issues.get(n);
        if (!i) return this.err(`issue ${n} not found`);
        const id = this.nextId++;
        i.comments.push({ id, body: String(args.body) });
        i.updated = this.clock++;
        return this.ok({ id: String(id), url: `https://github.com/o/r/issues/${n}#issuecomment-${id}` });
      }
      case 'get_label':
        return this.labels.has(String(args.name)) ? this.ok({ name: args.name, color: 'ededed' }) : this.err('label not found');
      case 'label_write':
        if (args.method === 'create') this.labels.add(String(args.name));
        if (args.method === 'delete') this.labels.delete(String(args.name));
        return this.ok({ name: args.name });
      case 'get_file_contents': {
        const key = `${String(args.ref)}:${String(args.path)}`;
        const content = this.files.get(key);
        return content === undefined ? this.err('not found') : this.ok({ path: args.path, sha: hashValue(content).slice(0, 40), content });
      }
      case 'create_or_update_file':
        this.files.set(`${String(args.branch)}:${String(args.path)}`, String(args.content));
        return this.ok({ commit: { sha: 'abc' } });
      default:
        return this.err(`unknown tool ${name}`);
    }
  }
}
