/** Token-bucket pacer + retry helpers for archival provider APIs.
 *  Wayback CDX is the strictest (~1 req/sec sustained); other providers
 *  are more tolerant. Budgets are per-provider singletons — searches are
 *  interactive, not bulk crawling. */

export class Pacer {
  private tokens: number
  private last = Date.now()

  constructor(
    private ratePerSec: number,
    private burst: number,
  ) {
    this.tokens = burst
  }

  async acquire(): Promise<void> {
    for (;;) {
      const now = Date.now()
      this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.ratePerSec)
      this.last = now
      if (this.tokens >= 1) {
        this.tokens -= 1
        return
      }
      const waitMs = ((1 - this.tokens) / this.ratePerSec) * 1000
      await sleep(Math.min(waitMs, 5000))
    }
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/**
 * Provider-family pacers. Distinct API surfaces can share one upstream
 * organisation — e.g. web.archive.org CDX + archive.org advancedsearch are
 * both Internet Archive, so a 429 on one is a signal to slow the family,
 * not just the endpoint. Families get a shared token bucket.
 */
const familyPacers = new Map<string, Pacer>()

export function familyPacer(family: string, ratePerSec: number, burst: number): Pacer {
  let p = familyPacers.get(family)
  if (!p) {
    p = new Pacer(ratePerSec, burst)
    familyPacers.set(family, p)
  }
  return p
}

function retryAfterMs(res: Response): number | null {
  const h = res.headers.get('retry-after')
  if (!h) return null
  const secs = Number(h)
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000)
  const date = Date.parse(h)
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null
}

/** fetch with pacing + bounded retry on 429/503. */
export async function fetchPaced(
  url: string,
  opts: { timeoutMs: number; pacer?: Pacer; retries?: number; headers?: Record<string, string> },
): Promise<Response> {
  const retries = opts.retries ?? 2
  let lastErr: unknown = null

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (opts.pacer) await opts.pacer.acquire()
    try {
      const res = await fetch(url, {
        headers: opts.headers,
        signal: AbortSignal.timeout(opts.timeoutMs),
      })
      if ((res.status === 429 || res.status === 503) && attempt < retries) {
        const wait = retryAfterMs(res) ?? 1000 * 2 ** attempt
        await sleep(Math.min(wait, 30_000))
        continue
      }
      return res
    } catch (e) {
      lastErr = e
      if (attempt < retries) await sleep(1000 * 2 ** attempt)
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr))
}
