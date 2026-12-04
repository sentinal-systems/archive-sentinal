import { createHash } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { getDataDir } from '../../runtime-paths'
import type { EntitySummary, ProviderReport, SearchArgs, SearchResult, TimelineEvent } from '@shared/types'
import { createProviders } from './providers'
import { compileQuery } from './query-understand'
import { resolveAliases } from './aliases'

const CACHE_TTL_MS = 24 * 60 * 60 * 1000

function cacheDir(): string {
  const dir = join(getDataDir(), 'archive-cache')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

function cachePath(target: string): string {
  const hash = createHash('sha256').update(target.toLowerCase().trim()).digest('hex').slice(0, 32)
  return join(cacheDir(), `${hash}.json`)
}

function readCache(target: string): { result: SearchResult; at: number } | null {
  try {
    const p = cachePath(target)
    if (!existsSync(p)) return null
    return JSON.parse(readFileSync(p, 'utf8')) as { result: SearchResult; at: number }
  } catch {
    return null
  }
}

function writeCache(target: string, result: SearchResult): void {
  try {
    writeFileSync(cachePath(target), JSON.stringify({ result, at: Date.now() }))
  } catch { /* cache is best-effort */ }
}

const providers = createProviders()

const TRACKER_RE = /^(utm_|fbclid|gclid|_ga|mc_cid|mc_eid|igshid|spm|hsa_|vero_id|ref$|ref_)/i

/**
 * Canonical identity for a captured URL: scheme-agnostic, www-stripped,
 * default-port-free, tracker params removed, remaining params sorted.
 * http://x.com/a?b=1 and https://www.x.com/a?b=1 produce the same key.
 */
function urlKey(raw?: string): string {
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

export function listProviders(): { id: string; name: string }[] {
  return providers.map((p) => ({ id: p.id, name: p.name }))
}

/**
 * Time Machine Search — compile the query, fan out to all providers,
 * normalise, merge, date-filter. Partial failure is a feature: failed
 * providers are reported, not fatal.
 */
export async function searchArchive(args: SearchArgs): Promise<SearchResult> {
  const compiled = await compileQuery(args)
  compiled.aliases = await resolveAliases(compiled)
  if (!compiled.raw && compiled.terms.length === 0) throw new Error('Empty query')

  const cacheKey = [compiled.raw, args.keywords ?? '', compiled.from ?? '', compiled.to ?? ''].join('|')
  const cached = readCache(cacheKey)
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return { ...cached.result, providers: cached.result.providers.map((p) => ({ ...p, cached: true })) }
  }

  const settled = await Promise.allSettled(providers.map((p) => p.search(compiled)))

  const events: TimelineEvent[] = []
  const reports: ProviderReport[] = []

  settled.forEach((s, i) => {
    const p = providers[i]
    if (s.status === 'fulfilled') {
      reports.push({ provider: p.id, name: p.name, ok: true, note: p.note, events: s.value.length, durationMs: 0 })
      events.push(...s.value)
    } else {
      const msg = s.reason instanceof Error ? s.reason.message : String(s.reason)
      reports.push({ provider: p.id, name: p.name, ok: false, error: msg, note: p.note, events: 0, durationMs: 0 })
    }
  })

  // Date filter (applies uniformly across providers).
  const fromEpoch = compiled.from ? Date.parse(`${compiled.from}T00:00:00Z`) / 1000 : -Infinity
  const toEpoch = compiled.to ? Date.parse(`${compiled.to}T23:59:59Z`) / 1000 : Infinity

  // Normalise + merge. Dedupe key = month | canonical target | digest —
  // collapses http/https, www, slash and tracker-param variants while
  // preserving genuinely distinct captures (different digest = different
  // content version, kept).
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

  // Entity summary — distinct targets with coverage stats. Foundation for
  // correlation/entity-resolution work; cheap to compute now.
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

  const result: SearchResult = {
    query: compiled.raw || compiled.terms.join(' '),
    searchedAt: new Date().toISOString(),
    interpretation: compiled,
    events: deduped,
    entities,
    providers: reports,
  }
  writeCache(cacheKey, result)
  return result
}
