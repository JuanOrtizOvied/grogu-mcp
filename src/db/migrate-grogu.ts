import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { getGroguPool, groguExecutor } from './groguPool.js';
import { importLegacyInterviews } from './legacyInterviews.js';

// Apply grogu-schema.sql against GROGU_DATABASE_URL. Idempotent (CREATE ... IF NOT EXISTS).
// Then import interviews in progress into the conversation memory (no-op once imported).
const here = dirname(fileURLToPath(import.meta.url));
const sql = readFileSync(join(here, 'grogu-schema.sql'), 'utf8');

const pool = getGroguPool();
pool
  .query(sql)
  .then(() => console.log('grogu schema applied'))
  .then(() => importLegacyInterviews(groguExecutor))
  .then((n) => console.log(`legacy interview turns imported: ${n}`))
  .catch((e) => {
    console.error('migrate failed:', e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
