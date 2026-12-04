/**
 * Browser archiveApi — the web build's window.archiveApi implementation.
 * Same provider layer as desktop, minus node-only seams:
 *   - disk cache → in-memory Map (per session)
 *   - cases → localStorage
 *   - Wayback CDX → estate read-only proxy (/api/archive) since CDX has no CORS
 *   - diff → identical engine (pure fetch + LCS)
 */
import type { CaseEntry, SearchArgs, SearchResult, TimelineEvent, ProviderReport } from '@shared/types'
import { createProviders } from '../main/services/archive/providers'
import { compileQuery } from '../main/services/archive/query-understand'
import { resolveAliases } from '../main/services/archive/aliases'
import { mergeEvents } from '../main/services/archive/merge'
import { diffSnapshots } from '../main/services/archive/diff'
import { endpoints } from '../main/services/archive/endpoints'

// Web: Wayback has no CORS — route through the estate read-only proxy.
endpoints.wayback = '/api/archive'

const providers = createProviders()
const memCache = new Map<string, { result: SearchResult; at: number }>()
const CACHE_TTL_MS = 24 * 60 * 60 * 1000

const CASES_KEY = 'archive-sentinal-cases'

function loadCases(): CaseEntry[] {
  try { return JSON.parse(localStorage.getItem(CASES_KEY) ?? '[]') } catch { return [] }
}
function storeCases(c: CaseEntry[]): CaseEntry[] {
  try { localStorage.setItem(CASES_KEY, JSON.stringify(c)) } catch { /* quota */ }
  return c
}

export const webArchiveApi = {
  providers: async () => providers.map((p) => ({ id: p.id, name: p.name })),

  search: async (args: SearchArgs): Promise<SearchResult> => {
    const compiled = await compileQuery(args)
    compiled.aliases = await resolveAliases(compiled)
    if (!compiled.raw && compiled.terms.length === 0) throw new Error('Empty query')

    const cacheKey = [compiled.raw, args.keywords ?? '', compiled.from ?? '', compiled.to ?? ''].join('|')
    const hit = memCache.get(cacheKey)
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      return { ...hit.result, providers: hit.result.providers.map((p) => ({ ...p, cached: true })) }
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
        reports.push({
          provider: p.id, name: p.name, ok: false,
          error: s.reason instanceof Error ? s.reason.message : String(s.reason),
          note: p.note, events: 0, durationMs: 0,
        })
      }
    })

    const result = mergeEvents(events, compiled, reports, compiled.raw || compiled.terms.join(' '))
    memCache.set(cacheKey, { result, at: Date.now() })
    return result
  },

  openExternal: async (url: string) => {
    if (/^https?:/i.test(url)) window.open(url, '_blank', 'noopener')
  },

  cases: async () => loadCases(),

  saveCase: async (name: string, args: SearchArgs, note?: string) => {
    const entry: CaseEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name, args, note, createdAt: new Date().toISOString(),
    }
    return storeCases([entry, ...loadCases()])
  },

  deleteCase: async (id: string) => storeCases(loadCases().filter((c) => c.id !== id)),

  diff: (urlA: string, urlB: string) => diffSnapshots(urlA, urlB),
}
