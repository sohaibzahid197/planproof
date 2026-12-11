// Load production secrets from Google Secret Manager at startup.
//
// PLANPROOF_GCP_SECRETS="GITHUB_PAT=planproof-github-write,GITHUB_READ_PAT=planproof-github-read,..."
//
// Values are fetched with the VM's service-account token from the metadata
// server and placed in this process's environment only: they are never
// written to disk, never baked into the image and never logged. Errors name
// the secret, never its value.

export type FetchLike = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const METADATA = 'http://169.254.169.254/computeMetadata/v1';

export function parseSecretMap(spec: string): { envName: string; secret: string }[] {
  const out: { envName: string; secret: string }[] = [];
  for (const raw of spec.split(',').map((s) => s.trim()).filter(Boolean)) {
    const idx = raw.indexOf('=');
    const envName = raw.slice(0, idx).trim();
    const secret = raw.slice(idx + 1).trim();
    if (idx <= 0 || !/^[A-Z][A-Z0-9_]{1,63}$/.test(envName) || !/^[a-zA-Z0-9_-]{1,255}$/.test(secret)) {
      throw new Error(`PLANPROOF_GCP_SECRETS: invalid entry "${raw.replace(/=.*/, '=…')}" (expected ENV_NAME=secret-name)`);
    }
    out.push({ envName, secret });
  }
  return out;
}

/** Returns the env names that were loaded. Existing env values are never overwritten. */
export async function loadGcpSecrets(env: NodeJS.ProcessEnv, fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<string[]> {
  const spec = env.PLANPROOF_GCP_SECRETS?.trim();
  if (!spec) return [];
  const wanted = parseSecretMap(spec).filter((x) => !env[x.envName]);
  if (wanted.length === 0) return [];

  const md = { headers: { 'Metadata-Flavor': 'Google' } };
  const tokRes = await fetchImpl(`${METADATA}/instance/service-accounts/default/token`, md);
  if (!tokRes.ok) throw new Error(`Secret Manager: could not get a service-account token from the metadata server (HTTP ${tokRes.status})`);
  const token = ((await tokRes.json()) as { access_token?: string }).access_token;
  if (!token) throw new Error('Secret Manager: metadata server returned no access token');
  let project = env.GOOGLE_CLOUD_PROJECT;
  if (!project) {
    const pr = await fetchImpl(`${METADATA}/project/project-id`, md);
    if (!pr.ok) throw new Error(`Secret Manager: could not read the project id (HTTP ${pr.status})`);
    project = String(await (pr as unknown as { text(): Promise<string> }).text()).trim();
  }

  const loaded: string[] = [];
  for (const { envName, secret } of wanted) {
    const r = await fetchImpl(`https://secretmanager.googleapis.com/v1/projects/${project}/secrets/${secret}/versions/latest:access`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!r.ok) throw new Error(`Secret Manager: cannot read secret "${secret}" for ${envName} (HTTP ${r.status})`);
    const data = ((await r.json()) as { payload?: { data?: string } }).payload?.data;
    if (!data) throw new Error(`Secret Manager: secret "${secret}" is empty`);
    env[envName] = Buffer.from(data, 'base64').toString('utf8').replace(/\r?\n$/, '');
    loaded.push(envName);
  }
  return loaded;
}
