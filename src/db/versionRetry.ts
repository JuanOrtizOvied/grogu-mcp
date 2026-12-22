/**
 * Run a statement that inserts MAX(version) + 1. Two simultaneous saves can compute the
 * same number and one hits the UNIQUE constraint (23505): run it again with a fresh MAX.
 */
export async function withVersionRetry<T>(run: () => Promise<T>, attempts = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await run();
    } catch (e) {
      if ((e as { code?: string })?.code !== '23505' || i >= attempts) throw e;
    }
  }
}
