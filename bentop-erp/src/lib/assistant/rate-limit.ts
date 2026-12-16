/**
 * Per-person limit on assistant questions, to keep AI costs predictable.
 * In memory: fine for the single ERP server; it resets on restart.
 */
export function createRateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return {
    check(key: string, now = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return { allowed: false, retryAfterSeconds: Math.ceil((windowMs - (now - recent[0])) / 1000) };
      }
      recent.push(now);
      hits.set(key, recent);
      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
}

const perHour = Number(process.env.ASSISTANT_QUESTIONS_PER_HOUR) || 60;
export const assistantRateLimiter = createRateLimiter(perHour, 60 * 60 * 1000);
