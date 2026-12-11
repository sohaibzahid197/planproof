// Adapter for GitHub's official MCP server (github/github-mcp-server v2.x).
// Tools are multiplexed by a `method` argument and carry no destructiveHint,
// so risk is classified per call from its arguments.

import type { Contract, ProbeCall, ProbeResult, ReadFact, ServerAdapter, SimulatedResult } from '../core/adapter.ts';
import { hashValue } from '../core/hash.ts';
import type { Args, CallFacts, Effect, Risk } from '../core/types.ts';
import type { VirtualRegistry } from '../core/virtual.ts';

const READ_TOOLS = new Set([
  'issue_read',
  'list_issues',
  'search_issues',
  'get_label',
  'list_label',
  'get_file_contents',
  'list_pull_requests',
  'pull_request_read',
  'search_pull_requests',
  'list_commits',
  'list_branches',
  'get_me',
  'list_issue_types',
  'list_issue_fields',
  'search_code',
  'search_repositories',
  'get_commit',
]);

function str(v: unknown): string {
  return typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v);
}

function repoKey(args: Args): string {
  return `github:${str(args.owner)}/${str(args.repo)}`;
}

export function issueKey(args: Args, n: unknown): string {
  return `${repoKey(args)}#issue:${str(n)}`;
}

function facts(effect: Effect, risk: Risk, summary: string, extra: Partial<CallFacts> = {}): CallFacts {
  return {
    effect,
    risk,
    summary,
    resourceKeys: extra.resourceKeys ?? [],
    createsResources: extra.createsResources ?? [],
    referencesResources: extra.referencesResources ?? [],
  };
}

function labelNames(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((l) => (typeof l === 'string' ? l : l && typeof l === 'object' ? str((l as { name?: unknown }).name) : ''))
    .filter(Boolean);
}

function normState(v: unknown): string {
  return str(v).toLowerCase();
}

/** Pull the issue object out of whatever shape issue_read returns. */
function issueFromResult(result: unknown): Record<string, unknown> | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as Record<string, unknown>;
  if (r.issue && typeof r.issue === 'object') return r.issue as Record<string, unknown>;
  if ('number' in r || 'state' in r || 'title' in r) return r;
  return null;
}

function issueFact(args: Args, issue: Record<string, unknown>): ReadFact {
  const number = issue.number ?? args.issue_number;
  const labels = labelNames(issue.labels);
  const snapshot = {
    state: normState(issue.state),
    state_reason: issue.state_reason ?? null,
    title: issue.title ?? null,
    labels: [...labels].sort(),
    comments: issue.comments ?? null,
    updated_at: issue.updated_at ?? null,
  };
  return { resourceKey: issueKey(args, number), hash: hashValue(snapshot), labels, snapshot };
}

export class GitHubAdapter implements ServerAdapter {
  readonly server: string;
  constructor(server = 'github') {
    this.server = server;
  }

  canonicalRead(resourceKey: string): ProbeCall | null {
    const m = /^github:([^/]+)\/([^#]+)#(issue|label|file|pr):(.+)$/.exec(resourceKey);
    if (!m) return null;
    const [, owner, repo, kind, rest] = m as unknown as [string, string, string, string, string];
    if (kind === 'issue') {
      if (!/^\d+$/.test(rest)) return null; // sub-resources (comments/labels) are covered by the issue read
      return { tool: 'issue_read', args: { owner, repo, method: 'get', issue_number: Number(rest) } };
    }
    if (kind === 'label') return { tool: 'get_label', args: { owner, repo, name: rest } };
    if (kind === 'pr') return { tool: 'pull_request_read', args: { owner, repo, method: 'get', pullNumber: Number(rest) } };
    const idx = rest.indexOf(':');
    return { tool: 'get_file_contents', args: { owner, repo, ref: rest.slice(0, idx), path: rest.slice(idx + 1) } };
  }

  preWriteProbe(tool: string, args: Args): ProbeCall | null {
    if (tool === 'add_issue_comment' && args.body !== undefined) {
      return { tool: 'issue_read', args: { owner: args.owner, repo: args.repo, method: 'get_comments', issue_number: args.issue_number, perPage: 100 } };
    }
    return null;
  }

  isNotFound(probe: ProbeResult): boolean {
    return probe.isError && /not ?found|404|could not resolve|does not exist/i.test(probe.text);
  }

  scopeOf(_tool: string, args: Args): string | null {
    if (typeof args.owner === 'string' && typeof args.repo === 'string') return `${args.owner}/${args.repo}`;
    return null;
  }

  facts(tool: string, args: Args): CallFacts | null {
    const repo = repoKey(args);
    const n = args.issue_number;
    if (READ_TOOLS.has(tool)) {
      const keys = n !== undefined ? [issueKey(args, n)] : [];
      return facts('read', 'low', `read ${tool}`, { resourceKeys: keys });
    }
    switch (tool) {
      case 'issue_write': {
        const method = str(args.method);
        const labelRefs = labelNames(args.labels).map((l) => `${repo}#label:${l}`);
        if (method === 'create') {
          return facts('create', 'low', `create issue "${str(args.title)}"`, { referencesResources: labelRefs });
        }
        const state = str(args.state).toLowerCase();
        const key = issueKey(args, n);
        if (state === 'closed') {
          const reason = args.state_reason ? ` (${str(args.state_reason)})` : '';
          return facts('close', 'medium', `close issue #${str(n)}${reason}`, { resourceKeys: [key], referencesResources: labelRefs });
        }
        if (state === 'open') return facts('reopen', 'medium', `reopen issue #${str(n)}`, { resourceKeys: [key] });
        const what = Object.keys(args)
          .filter((k) => !['owner', 'repo', 'method', 'issue_number'].includes(k))
          .join(', ');
        return facts('update', 'low', `update issue #${str(n)} (${what || 'no fields'})`, {
          resourceKeys: [key],
          referencesResources: labelRefs,
        });
      }
      case 'add_issue_comment':
        if (args.body !== undefined) return facts('comment', 'low', `comment on #${str(n)}`, { resourceKeys: [issueKey(args, n)] });
        return facts('react', 'low', `react ${str(args.reaction)} on #${str(n)}`, { resourceKeys: [issueKey(args, n)] });
      case 'label_write': {
        const method = str(args.method);
        const name = str(args.name);
        const key = `${repo}#label:${name}`;
        if (method === 'create') return facts('create', 'low', `create label "${name}"`, { createsResources: [key], resourceKeys: [key] });
        if (method === 'delete') return facts('delete', 'high', `delete label "${name}"`, { resourceKeys: [key], referencesResources: [key] });
        return facts('update', 'low', `update label "${name}"`, { resourceKeys: [key], referencesResources: [key] });
      }
      case 'sub_issue_write':
        return facts('update', 'low', `change sub-issues of #${str(n)}`, { resourceKeys: [issueKey(args, n)] });
      case 'create_or_update_file': {
        const key = `${repo}#file:${str(args.branch)}:${str(args.path)}`;
        const branchRef = `${repo}#branch:${str(args.branch)}`;
        const effect: Effect = args.sha ? 'update' : 'create';
        return facts(effect, 'medium', `${effect} file ${str(args.path)} on ${str(args.branch)}`, {
          resourceKeys: [key],
          referencesResources: [branchRef],
        });
      }
      case 'create_branch': {
        const key = `${repo}#branch:${str(args.branch)}`;
        return facts('create', 'low', `create branch ${str(args.branch)}`, { createsResources: [key], resourceKeys: [key] });
      }
      case 'create_pull_request':
        return facts('create', 'low', `open pull request "${str(args.title)}"`, {
          referencesResources: [`${repo}#branch:${str(args.head)}`],
        });
      case 'merge_pull_request':
        return facts('merge', 'high', `merge pull request #${str(args.pull_number)}`, {
          resourceKeys: [`${repo}#pr:${str(args.pull_number)}`],
        });
      default:
        return null;
    }
  }

  simulate(tool: string, args: Args, reg: VirtualRegistry, stepId: string): SimulatedResult | null {
    const owner = str(args.owner);
    const repo = str(args.repo);
    if (tool === 'issue_write' && str(args.method) === 'create') {
      const id = reg.allocString(stepId, '$.id');
      const num = reg.allocNumber(stepId, '$.url', 'githubNumberFromUrl');
      const url = `https://github.com/${owner}/${repo}/issues/${num}`;
      reg.registerString(url, stepId, '$.url');
      return { value: { id, url, number: num } };
    }
    if (tool === 'add_issue_comment') {
      const id = reg.allocString(stepId, '$.id');
      return { value: { id, url: `https://github.com/${owner}/${repo}/issues/${str(args.issue_number)}#issuecomment-planned` } };
    }
    if (tool === 'issue_write') {
      return { value: { id: `planned-update-${str(args.issue_number)}`, url: `https://github.com/${owner}/${repo}/issues/${str(args.issue_number)}` } };
    }
    if (tool === 'label_write') {
      return { value: { name: str(args.new_name || args.name), status: `planned ${str(args.method)}` } };
    }
    return null;
  }

  readFacts(tool: string, args: Args, result: unknown): ReadFact[] {
    if (tool === 'issue_read') {
      const method = str(args.method);
      if (method === 'get') {
        const issue = issueFromResult(result);
        return issue ? [issueFact(args, issue)] : [];
      }
      if (method === 'get_comments' && Array.isArray(result)) {
        const ids = result.map((c) => (c && typeof c === 'object' ? (c as { id?: unknown }).id : null));
        return [{ resourceKey: `${issueKey(args, args.issue_number)}/comments`, hash: hashValue(ids), snapshot: { count: ids.length } }];
      }
      if (method === 'get_labels') {
        const labels = labelNames(Array.isArray(result) ? result : (result as { labels?: unknown } | null)?.labels);
        return [{ resourceKey: `${issueKey(args, args.issue_number)}/labels`, hash: hashValue([...labels].sort()), labels }];
      }
      return [];
    }
    if (tool === 'list_issues' || tool === 'search_issues') {
      const items: unknown[] = Array.isArray(result)
        ? result
        : Array.isArray((result as { issues?: unknown[] } | null)?.issues)
          ? (result as { issues: unknown[] }).issues
          : Array.isArray((result as { items?: unknown[] } | null)?.items)
            ? (result as { items: unknown[] }).items
            : [];
      return items
        .filter((i): i is Record<string, unknown> => !!i && typeof i === 'object')
        .map((issue) => issueFact(args, issue));
    }
    if (tool === 'get_label') {
      const name = str(args.name);
      return [{ resourceKey: `${repoKey(args)}#label:${name}`, hash: hashValue(result ?? null) }];
    }
    if (tool === 'get_file_contents') {
      const sha =
        result && typeof result === 'object' ? ((result as { sha?: unknown }).sha ?? null) : hashValue(result ?? null);
      return [
        {
          resourceKey: `${repoKey(args)}#file:${str(args.ref ?? args.branch)}:${str(args.path)}`,
          hash: hashValue(sha),
          snapshot: { sha },
        },
      ];
    }
    return [];
  }

  contract(tool: string, args: Args, result: unknown, before?: ProbeResult): Contract | null {
    const base = { owner: args.owner, repo: args.repo };
    const issueOf = (probe: { value: unknown }) => issueFromResult(probe.value);
    if (tool === 'issue_write' && str(args.method) === 'create') {
      const url = str((result as { url?: unknown } | null)?.url);
      const m = /\/issues\/(\d+)/.exec(url);
      if (!m) return null;
      const number = Number(m[1]);
      return {
        description: `issue #${number} exists with the planned title`,
        probe: { tool: 'issue_read', args: { ...base, method: 'get', issue_number: number } },
        check: (p) => {
          if (p.isError) return [`issue_read failed: ${p.text.slice(0, 200)}`];
          const issue = issueOf(p);
          if (!issue) return ['issue not found in probe result'];
          const f: string[] = [];
          if (args.title !== undefined && str(issue.title) !== str(args.title)) f.push(`title is "${str(issue.title)}", expected "${str(args.title)}"`);
          const want = labelNames(args.labels);
          const have = labelNames(issue.labels);
          for (const l of want) if (!have.includes(l)) f.push(`label "${l}" missing`);
          return f;
        },
      };
    }
    if (tool === 'issue_write') {
      const n = args.issue_number;
      return {
        description: `issue #${str(n)} reflects the update`,
        probe: { tool: 'issue_read', args: { ...base, method: 'get', issue_number: n } },
        check: (p) => {
          if (p.isError) return [`issue_read failed: ${p.text.slice(0, 200)}`];
          const issue = issueOf(p);
          if (!issue) return ['issue not found in probe result'];
          const f: string[] = [];
          if (args.state !== undefined && normState(issue.state) !== normState(args.state)) {
            f.push(`state is "${normState(issue.state)}", expected "${normState(args.state)}"`);
          }
          if (args.state_reason !== undefined && issue.state_reason !== undefined && normState(issue.state_reason) !== normState(args.state_reason)) {
            f.push(`state_reason is "${str(issue.state_reason)}", expected "${str(args.state_reason)}"`);
          }
          if (args.labels !== undefined) {
            const have = labelNames(issue.labels);
            for (const l of labelNames(args.labels)) if (!have.includes(l)) f.push(`label "${l}" missing`);
          }
          if (args.title !== undefined && str(issue.title) !== str(args.title)) f.push(`title is "${str(issue.title)}"`);
          return f;
        },
      };
    }
    if (tool === 'add_issue_comment' && args.body !== undefined) {
      const n = args.issue_number;
      const wantId = str((result as { id?: unknown } | null)?.id);
      const listOf = (v: unknown) =>
        ((Array.isArray(v) ? v : ((v as { comments?: unknown[] } | null)?.comments ?? [])) as Record<string, unknown>[]);
      const beforeIds = new Set(before && !before.isError ? listOf(before.value).map((c) => str(c.id)) : []);
      return {
        description: wantId ? `comment ${wantId} exists on #${str(n)}` : `a new comment with the planned text exists on #${str(n)}`,
        probe: { tool: 'issue_read', args: { ...base, method: 'get_comments', issue_number: n, perPage: 100 } },
        check: (p) => {
          if (p.isError) return [`get_comments failed: ${p.text.slice(0, 200)}`];
          const list = listOf(p.value);
          // With an id from the write, only that id counts (an older identical comment must not verify).
          if (wantId) return list.some((c) => str(c.id) === wantId) ? [] : [`comment ${wantId} not found on #${str(n)}`];
          // Without an id (e.g. the call timed out), require a comment that did not exist before the write.
          if (!before || before.isError) return ['cannot attribute the comment: no pre-write snapshot'];
          const fresh = list.filter((c) => !beforeIds.has(str(c.id)) && str(c.body).trim() === str(args.body).trim());
          return fresh.length > 0 ? [] : [`no new comment with the planned text on #${str(n)}`];
        },
      };
    }
    if (tool === 'label_write') {
      const method = str(args.method);
      const name = str(method === 'update' && args.new_name ? args.new_name : args.name);
      return {
        description: method === 'delete' ? `label "${name}" no longer exists` : `label "${name}" exists`,
        probe: { tool: 'get_label', args: { ...base, name } },
        check: (p) => {
          if (method === 'delete') {
            if (!p.isError) return [`label "${name}" still exists`];
            return this.isNotFound(p) ? [] : [`could not confirm deletion: ${p.text.slice(0, 120)}`];
          }
          if (p.isError) return [`label "${name}" not found`];
          const color = str((p.value as { color?: unknown } | null)?.color).toLowerCase();
          if (args.color !== undefined && color && color !== str(args.color).toLowerCase()) return [`color is ${color}, expected ${str(args.color)}`];
          return [];
        },
      };
    }
    if (tool === 'create_or_update_file') {
      return {
        description: `${str(args.path)} on ${str(args.branch)} has the planned content`,
        probe: { tool: 'get_file_contents', args: { ...base, path: args.path, ref: args.branch } },
        check: (p) => {
          if (p.isError) return [`get_file_contents failed: ${p.text.slice(0, 200)}`];
          const norm = (x: string) => x.replace(/\r\n/g, '\n').replace(/\s+$/, '');
          const want = norm(str(args.content));
          const obj = p.value && typeof p.value === 'object' ? (p.value as { content?: unknown; text?: unknown }) : null;
          const hay = typeof p.value === 'string' ? p.value : typeof obj?.content === 'string' ? obj.content : typeof obj?.text === 'string' ? obj.text : p.text;
          return norm(hay) === want ? [] : ['file content does not match the planned content'];
        },
      };
    }
    return null;
  }
}
