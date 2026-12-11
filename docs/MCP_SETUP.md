# Connecting an AI agent to Planproof (MCP)

Planproof is an MCP server: protocol 2025-11-25, Streamable HTTP, at `http://localhost:8787/mcp`. Agents authenticate with an **agent key** (`ppa_…`). Reviewers use a separate key (`ppr_…`) on the HTTP API. They are never interchangeable.

## 1. Configure and start

```bash
npm install
npm run init-secrets
```

`init-secrets` adds agent, reviewer and signing keys to `.env` without printing them, and writes `.planproof/claude-mcp.json`.

Add the two GitHub tokens (see [GITHUB_SETUP.md](GITHUB_SETUP.md)), then start the server:

```bash
npm run dev
```

## 2. Claude Code

```bash
claude --mcp-config .planproof/claude-mcp.json
```

Or for one headless run:

```bash
claude -p "List the open issues in <owner>/acme-notes and propose closing the ones fixed in release/2.0" --mcp-config .planproof/claude-mcp.json --allowedTools "mcp__planproof__*"
```

## 3. Any other MCP client

```json
{ "mcpServers": { "planproof": { "type": "http", "url": "http://localhost:8787/mcp",
  "headers": { "Authorization": "Bearer ppa_…" } } } }
```

## What the agent sees

| Tool | What it does |
|---|---|
| GitHub read tools (`list_issues`, `issue_read`, `list_label`, `list_pull_requests`, `get_file_contents`, `search_repositories`, …) | Run live, through the read-only connection |
| GitHub write tools (`add_issue_comment`, `issue_write`, `label_write`, `create_or_update_file`, …) | **Staged, not executed.** They return `[PLANNED …]` with placeholder ids |
| `planproof_status` | The staged plan, with risk and dependencies |
| `planproof_submit_plan` | Hands the plan to a human |
| `planproof_review_status` | Approved, partially approved, or changes requested (with feedback) |
| `planproof_get_results` | Execution and verification status per step |
| `planproof_proof` | Proof reference and the signing-key fingerprint |
| `planproof_submit_report` | Final report, which gets claim-audited |

There is **no** approve, apply or retry tool. A human does those through the reviewer API with their own credentials.

## Reviewer API (human)

```bash
curl -H "Authorization: Bearer $REVIEWER_KEY" localhost:8787/api/sessions
curl -H "Authorization: Bearer $REVIEWER_KEY" localhost:8787/api/sessions/<id>
# approve: send the plan hash you reviewed
curl -X POST -H "Authorization: Bearer $REVIEWER_KEY" -H 'content-type: application/json' \
  -d '{"stepIds":["s1"],"expectedPlanHash":"<submittedPlanHash>"}' localhost:8787/api/sessions/<id>/approve
curl -X POST -H "Authorization: Bearer $REVIEWER_KEY" -H 'content-type: application/json' -d '{}' localhost:8787/api/sessions/<id>/apply
curl -H "Authorization: Bearer $REVIEWER_KEY" localhost:8787/api/sessions/<id>/bundle > proof.json
npx planproof verify proof.json --fingerprint "$(curl -s localhost:8787/.well-known/planproof-key.json | jq -r .fingerprint)"
```
