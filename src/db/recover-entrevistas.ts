import 'dotenv/config';
import { getGroguPool, groguExecutor } from './groguPool.js';
import { guardarRecuperados, leerEntrevistasBorradas } from './legacyInterviews.js';

// Rebuild interviews the old app deleted when a manifesto was saved, using the
// interaction log. Dry run by default (prints counts only); pass --apply to store them.
const apply = process.argv.includes('--apply');

async function main(): Promise<void> {
  const turnos = await leerEntrevistasBorradas(groguExecutor);
  const personas = new Set(turnos.map((t) => t.userId)).size;
  console.log(`respuestas recuperables=${turnos.length} personas=${personas}`);
  if (!apply) {
    console.log('dry-run: no se guardó nada. Usa --apply para guardarlas.');
    return;
  }
  console.log(`respuestas nuevas guardadas=${await guardarRecuperados(groguExecutor, turnos)}`);
}

main()
  .catch((e) => {
    console.error('recover failed:', e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => getGroguPool().end());
