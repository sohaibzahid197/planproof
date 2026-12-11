// Create/update the Planproof secrets in Secret Manager from the local, git-ignored env files,
// and grant the VM service account read access to exactly these secrets. Values are piped
// to gcloud on stdin and never printed.
import { spawnSync } from 'node:child_process';

const [account, project, sa] = process.argv.slice(2);
if (!account || !project || !sa) throw new Error('usage: upload-secrets.ts <account> <project> <service-account-email>');

const SECRETS: Record<string, string> = {
  'planproof-github-write': 'GITHUB_PAT',
  'planproof-github-read': 'GITHUB_READ_PAT',
  'planproof-agent-keys': 'PLANPROOF_AGENT_KEYS',
  'planproof-reviewers': 'PLANPROOF_REVIEWERS',
  'planproof-viewers': 'PLANPROOF_VIEWERS',
  'planproof-signing-key': 'PLANPROOF_SIGNING_KEY',
  'planproof-anthropic-key': 'ANTHROPIC_API_KEY',
};

const g = (args: string[], input?: string) => {
  const r = spawnSync('gcloud', [`--account=${account}`, `--project=${project}`, '--quiet', ...args], { input, encoding: 'utf8' });
  return { ok: r.status === 0, err: (r.stderr ?? '').split('\n').filter((l) => !/^\s*$/.test(l)).slice(-1)[0] ?? '' };
};

for (const [name, envName] of Object.entries(SECRETS)) {
  const value = process.env[envName]?.trim();
  if (!value) throw new Error(`${envName} is empty locally; refusing to create ${name}`);
  if (!g(['secrets', 'describe', name]).ok) {
    const c = g(['secrets', 'create', name, '--replication-policy=automatic', '--data-file=-'], value);
    if (!c.ok) throw new Error(`create ${name} failed: ${c.err}`);
    console.log(`created ${name} (from ${envName})`);
  } else {
    console.log(`${name} exists; not changed (add a version manually to rotate)`);
  }
  const b = g(['secrets', 'add-iam-policy-binding', name, `--member=serviceAccount:${sa}`, '--role=roles/secretmanager.secretAccessor']);
  if (!b.ok) throw new Error(`grant on ${name} failed: ${b.err}`);
}
console.log(`granted ${sa} read access to ${Object.keys(SECRETS).length} secrets (and nothing else)`);
