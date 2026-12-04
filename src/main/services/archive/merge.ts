import type { EntitySummary, ProviderReport, SearchResult, TimelineEvent } from '@shared/types'
import type { CompiledQuery } from '@shared/types'

const TRACKER_RE = /^(utm_|fbclid|gclid|_ga|mc_cid|mc_eid|igshid|spm|hsa_|vero_id|ref$|ref_)/i

/**
 * Canonical identity for a captured URL: scheme-agnostic, www-stripped,
 * default-port-free, tracker params removed, remaining params sorted.
 * http://x.com/a?b=1 and https://www.x.com/a?b=1 produce the same key.
 */
export function urlKey(raw?: string): string {
  if (!raw) return ''
  try {
    const u = new URL(raw)
    const host = u.hostname.toLowerCase().replace(/^www\./, '')
    const path = u.pathname.replace(/\/+$/, '') || '/'
    const qs = [...u.searchParams.entries()]
      .filter(([k]) => !TRACKER_RE.test(k))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('&')
    return `${host}${path}${qs ? `?${qs}` : ''}`
  } catch {
    return raw.toLowerCase().replace(/^www\./, '')
  }
}

/**
 * Pure merge pipeline — date filter, dedupe, closest-snapshot collapse,
 * entity summaries. No I/O: shared by the Electron aggregate (disk cache)
 * and the web build (browser fetch).
 */
export function mergeEvents(
  events: TimelineEvent[],
  compiled: CompiledQuery,
  reports: ProviderReport[],
  queryLabel: string,
): SearchResult {
  const fromEpoch = compiled.from ? Date.parse(`${compiled.from}T00:00:00Z`) / 1000 : -Infinity
  const toEpoch = compiled.to ? Date.parse(`${compiled.to}T23:59:59Z`) / 1000 : Infinity

  // Dedupe key = month | canonical target | digest — collapses http/https,
  // www, slash and tracker-param variants while preserving genuinely
  // distinct captures (different digest = different content version).
  const seen = new Set<string>()
  const merged = events
    .filter((e) => e.epoch >= fromEpoch && e.epoch <= toEpoch)
    .filter((e) => {
      const k = `${e.timestamp.slice(0, 7)}|${urlKey(e.target ?? e.url)}|${e.digest ?? ''}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    .sort((a, b) => a.epoch - b.epoch)

  // Availability 'closest' duplicates a CDX snapshot of the same target in
  // the same month — drop it when real capture evidence exists.
  const captured = new Set(
    merged
      .filter((e) => e.kind !== 'closest')
      .map((e) => `${e.timestamp.slice(0, 7)}|${urlKey(e.target ?? e.url)}`),
  )
  const deduped = merged.filter(
    (e) => e.kind !== 'closest' || !captured.has(`${e.timestamp.slice(0, 7)}|${urlKey(e.target ?? e.url)}`),
  )

  // Entity summary — distinct targets with coverage stats.
  const entMap = new Map<string, EntitySummary & { _sources: Set<string> }>()
  for (const e of deduped) {
    const key = urlKey(e.target ?? e.url) || e.title
    let ent = entMap.get(key)
    if (!ent) {
      ent = { target: e.target ?? e.url ?? e.title, events: 0, first: e.timestamp, last: e.timestamp, sources: [], _sources: new Set() }
      entMap.set(key, ent)
    }
    ent.events++
    ent._sources.add(e.source)
    if (e.timestamp < ent.first) ent.first = e.timestamp
    if (e.timestamp > ent.last) ent.last = e.timestamp
  }
  const entities: EntitySummary[] = [...entMap.values()]
    .map(({ _sources, ...rest }) => ({ ...rest, sources: [..._sources].sort() }))
    .sort((a, b) => b.events - a.events)
    .slice(0, 25)

  return {
    query: queryLabel,
    searchedAt: new Date().toISOString(),
    interpretation: compiled,
    events: deduped,
    entities,
    providers: reports,
  }
}
