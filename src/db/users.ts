import type { QueryExecutor } from './pool.js';

export interface User {
  id: string;
  oauth_sub: string;
  email: string | null;
  display_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface UpsertUserInput {
  oauth_sub: string;
  email?: string | null;
  display_name?: string | null;
}

const UPSERT_SQL = `INSERT INTO users (oauth_sub, email, display_name)
VALUES ($1, $2, $3)
ON CONFLICT (oauth_sub) DO UPDATE
  SET email = EXCLUDED.email, display_name = EXCLUDED.display_name, updated_at = now()
RETURNING *`;

/** Create the user for an OAuth subject, or refresh its profile if it already exists. */
export async function upsertUser(exec: QueryExecutor, input: UpsertUserInput): Promise<User> {
  const sub = input.oauth_sub?.trim();
  if (!sub) throw new Error('oauth_sub es obligatorio');
  const { rows } = await exec(UPSERT_SQL, [sub, input.email ?? null, input.display_name ?? null]);
  return rows[0] as User;
}

/** Find a user by OAuth subject; null when unknown. */
export async function findUserBySub(exec: QueryExecutor, oauth_sub: string): Promise<User | null> {
  const { rows } = await exec('SELECT * FROM users WHERE oauth_sub = $1', [oauth_sub]);
  return (rows[0] as User | undefined) ?? null;
}
