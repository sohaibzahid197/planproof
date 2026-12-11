# Real GitHub Test Report

> **Status: NOT YET RUN** (Dec 11, ~23:15 PKT)
>
> The live test needs the GitHub tokens in `.env`. `GITHUB_PAT` is currently empty and `GITHUB_READ_PAT` is not set.
> **No real-GitHub result is claimed anywhere until this report contains the output of an actual run.**
> All results so far come from the in-memory fake GitHub (`test/fake-github.ts`), and they're labelled that way.

## What the live run does

Script: `scripts/live-github-test.ts`. Target: `sohaibzahid197/acme-notes`.

| # | Check | How |
|---|---|---|
| 1 | Read repository metadata | `search_repositories` through Planproof's MCP server, via the read connection |
| 2 | Read issues | `list_issues`; parse with the adapter on the real response shape |
| 3 | Read labels | `issue_read get #5`: the `security` label is recognised |
| 4 | Read comments | `issue_read get_comments #14` |
| 5 | Read relevant PRs | `list_pull_requests` merged into `release/2.0` |
| 6 | Harmless comment through the approved workflow | Agent stages 2 comments on #14; the reviewer approves **one**; apply |
| 7 | Verify by actual GitHub ID | Contract probe by the returned id; plus an **independent REST call** with the read token |
| 8 | Unapproved mutation rejected | The second comment never appears on GitHub; the agent's self-approval attempt fails |
| 9 | Stale plan blocked | Approve a comment on #16, then a real external comment lands on #16 via REST; apply returns 409 "stale"; the planned comment is absent |
| 10 | Proof export | Bundle verified against the published key fingerprint |

The raw responses, `report.json` and the proof bundle are saved in `docs/evidence/live-<timestamp>/`.

**Run it:**

```bash
node --env-file=.env scripts/live-github-test.ts
```

## Results

*(filled in from the actual run)*
