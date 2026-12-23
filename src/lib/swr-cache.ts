/**
 * In-memory stale-while-revalidate cache for public catalogue payloads.
 *
 * A plain TTL cache makes the first visitor after every expiry pay the
 * full load (home: ~10 Supabase queries + hero signing) while everyone
 * else is fast — on a low-traffic site that is most visitors, because
 * serverless instances also cold-start. SWR serves the stale payload
 * instantly and refreshes once in the background; concurrent cold loads
 * share one in-flight promise instead of stampeding Supabase.
 */
export interface SwrCache<T> {
  get(loader: () => Promise<T>): Promise<T>;
  /** Test/inspection hook. */
  peek(): { at: number; data: T } | null;
}

export function createSwrCache<T>(freshMs: number, staleMs: number): SwrCache<T> {
  let entry: { at: number; data: T } | null = null;
  let inflight: Promise<T> | null = null;

  const refresh = (loader: () => Promise<T>): Promise<T> => {
    if (!inflight) {
      inflight = loader().then(
        (data) => {
          entry = { at: Date.now(), data };
          inflight = null;
          return data;
        },
        (err) => {
          inflight = null;
          throw err;
        },
      );
    }
    return inflight;
  };

  return {
    async get(loader) {
      if (entry) {
        const age = Date.now() - entry.at;
        if (age < freshMs) return entry.data;
        if (age < staleMs) {
          // Serve stale now, refresh behind it. A failed refresh keeps
          // serving stale until staleMs, then the next caller awaits.
          void refresh(loader).catch(() => {});
          return entry.data;
        }
      }
      return refresh(loader);
    },
    peek: () => entry,
  };
}
