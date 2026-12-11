# GitHub setup (minimum permissions)

Planproof needs **two fine-grained personal access tokens**, both scoped to the **sandbox repository only**. Never use a classic token or a token covering your whole account.

## 1. Write token (executor only)

1. Open https://github.com/settings/personal-access-tokens/new
2. Fill in:
   - **Name:** `planproof-write`
   - **Expiration:** a short, fixed date (e.g. 2027-01-31)
   - **Resource owner:** your account
   - **Repository access:** *Only select repositories* → the sandbox repo (e.g. `acme-notes`)
3. **Repository permissions:**
   - Issues: **Read and write**
   - Pull requests: **Read and write**
   - Contents: **Read and write**
   - Metadata: Read-only (set automatically)
4. Put it in `.env` as `GITHUB_PAT=github_pat_…`

## 2. Read token (planning and verification)

Same steps, with these differences:
- **Name:** `planproof-read`
- **Permissions:** Issues **Read-only**, Pull requests **Read-only**, Contents **Read-only**
- Put it in `.env` as `GITHUB_READ_PAT=github_pat_…`

Without a read token, Planproof still starts. But it uses the write token with GitHub's server-side read-only mode (`X-MCP-Readonly`) for planning and prints a warning: that isolation is server-enforced, not credential-enforced.

## 3. Allowlist

```
PLANPROOF_ALLOWED_REPOS=<owner>/acme-notes
```

Any write that targets another repository is blocked during planning, and refused again at apply.

## 4. Seed the sandbox (optional)

```bash
node scripts/seed-sandbox.ts <owner>/acme-notes --create
```

This creates 16 issues and 6 PRs merged into `release/2.0`, all marked as test data.

## 5. Check

```bash
npm run dev
```

The startup line prints `readTokenSeparate: true` once both tokens are configured.
