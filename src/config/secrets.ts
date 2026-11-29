export interface SecretsDeps {
  fetchSecret?: (secretId: string) => Promise<string | undefined>;
}

// The SDK is imported lazily so it stays off the dev path when AWS_SECRETS_ID is unset.
async function defaultFetch(secretId: string): Promise<string | undefined> {
  const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager');
  const region = process.env.AWS_REGION;
  const client = new SecretsManagerClient(region ? { region } : {});
  const res = await client.send(new GetSecretValueCommand({ SecretId: secretId }));
  return res.SecretString;
}

/**
 * Loads a JSON secret from AWS Secrets Manager into process.env.
 * No-op unless AWS_SECRETS_ID is set. Already-set env vars win (never overwritten).
 * Fetch/parse errors propagate so the supervisor can restart (fail fast).
 */
export async function loadSecrets(deps?: SecretsDeps): Promise<void> {
  const secretId = process.env.AWS_SECRETS_ID;
  if (!secretId) return;

  const fetchSecret = deps?.fetchSecret ?? defaultFetch;
  const raw = await fetchSecret(secretId);
  if (!raw) return;

  const parsed = JSON.parse(raw) as Record<string, unknown>;
  for (const [k, v] of Object.entries(parsed)) {
    if (v == null) continue;
    if (process.env[k] === undefined) process.env[k] = String(v);
  }
}
