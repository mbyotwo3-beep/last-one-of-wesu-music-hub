/**
 * Retry a dynamic import a couple of times before giving up.
 *
 * React.lazy caches a rejected import forever: one chunk fetch dying on a
 * weak link (play/preview opening the NowPlaying sheet, back navigation
 * loading a route chunk) used to poison that screen until a full reload,
 * and the rejection escaped to the root boundary as "This page didn't
 * load". A transient failure deserves a transient retry first; a real
 * deploy-skew failure still rejects after the retries and the shared
 * recovery reloads once with fresh hashes.
 */
export async function importWithRetry<T>(
  load: () => Promise<T>,
  attempts = 3,
  delayMs = 600,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((ok) => setTimeout(ok, ms)),
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await load();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(delayMs * attempt);
    }
  }
  throw lastError;
}
