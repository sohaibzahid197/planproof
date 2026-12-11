# Phase 3 Plan: human review console

**Audited:** Dec 11, 22:55 PKT, commit `0e5c55d`. There's no frontend yet.

## Existing API contracts (kept unchanged)

| Method | Path | Notes |
|---|---|---|
| POST | `/api/auth/login` | `{reviewer, secret}` → cookie + `csrfToken` |
| POST | `/api/auth/logout` | |
| GET | `/api/me` | Current reviewer |
| GET | `/api/sessions` | List |
| GET | `/api/sessions/:id` | Detail: steps, risk, dependencies, `submittedPlanHash`, approval, drift, timeline, reports, ledger summary |
| POST | `/api/sessions/:id/approve` | `{stepIds, expectedPlanHash}` |
| POST | `/api/sessions/:id/reject` | `{feedback}`: changes requested, back to the agent |
| POST | `/api/sessions/:id/apply` | |
| GET | `/api/sessions/:id/status` | |
| POST | `/api/sessions/:id/retry/:stepId` | |
| GET | `/api/sessions/:id/bundle` | |
| POST | `/api/sessions/:id/chaos` | |
| POST | `/api/verify` | Public |
| GET | `/.well-known/planproof-key.json` | Public |

## Additions (server-side, with tests)

1. **`GET /api/overview`:** real counts from engine state (sessions, awaiting review, approved, rejected, verified, needs attention, outcome unknown, blocked calls), plus recent activity and security events.
2. **`GET /api/activity`:** a chronological feed across sessions with agent, repo, operation, kind (read / proposed / blocked) and status.
3. **`POST /api/sessions/:id/reject-plan`:** final rejection (new terminal status `rejected`, signed checkpoint).
4. **Critical confirmation enforced by the server:** `approve` must also list every approved step that needs explicit approval in `confirmCritical`, or it gets a 400. The UI asks for a typed confirmation, but the server is the real gate.
5. **`POST /api/sessions/:id/check-drift`:** an on-demand "still valid?" check for the reviewer.
6. **Step previews:** before/after values from the read snapshot plus the proposed arguments, and the target repo.
7. **Verification timestamp** on each step's verification record.
8. **Static console** at `/`: `console/` (HTML, CSS, ES modules). There's **no framework and no build step**, the existing strict CSP stays (`'self'` only), and fonts are system fonts.
9. **`/.well-known/planproof-key.pem`:** public key download.
10. **AI helpers** (after the console works):
    - `POST /api/sessions/:id/explain`: plain-language explanation, labelled advisory
    - `POST /api/sessions/:id/audit`: claim extraction by Claude, while the verdicts come from deterministic code
    - neither can approve or create evidence

## Console screens (hash routes)

| Route | Screen |
|---|---|
| `#/login` | Reviewer sign-in |
| `#/overview` | Overview dashboard |
| `#/activity` | Agent activity: reads vs proposed vs blocked |
| `#/sessions/:id/review` | **Plan review**: operations, risk, dependencies (with exclusion preview), validity check, approve/reject |
| `#/sessions/:id/execution` | Approval fingerprint, apply, live progress |
| `#/sessions/:id/verification` | Intended vs actual, method, resource id, timestamp, mismatches, unknowns |
| `#/sessions/:id/proof` | Proof explorer: verify in the browser (WebCrypto) **and** via the server; downloads |
| `#/verify` | Verify any uploaded bundle |

## Testing

- API tests for the additions, added to `test/http.test.ts`.
- Unit tests for the console logic (`console/lib.js`): dependency closure, status mapping, and in-browser proof verification. They run under Node's WebCrypto.
- A real-browser end-to-end test with `playwright-core` driving the installed Chrome (no browser download), plus screenshots for the README.
- The live acceptance test, run once for real: Claude proposes 3 operations, the human approves 2 in the console and withholds #5, GitHub confirms, and the proof verifies.
