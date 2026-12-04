/**
 * Archive Sentinel — shared contracts.
 * Providers emit raw shapes; the aggregator normalises everything into
 * these types. UI/investigation code only ever sees these.
 */

export type EventKind = 'snapshot' | 'capture' | 'item' | 'closest' | 'mention' | 'media'
export type Confidence = 'high' | 'medium' | 'low'

export interface TimelineEvent {
  /** ISO-8601 timestamp, UTC. */
  timestamp: string
  /** Unix epoch seconds — for sorting/normalisation. */
  epoch: number
  kind: EventKind
  title: string
  url?: string
  /** Canonical target URL — the thing being archived, not the playback link.
   *  Used for dedupe/correlation across providers and schemes. */
  target?: string
  /** Provider id that produced this event. */
  source: string
  statusCode?: number
  /** Content digest when the provider supplies one (Wayback). */
  digest?: string
  mimeType?: string
  confidence: Confidence
  /** Human-readable citation for evidence export. */
  citation: string
}

export interface ProviderReport {
  provider: string
  name: string
  ok: boolean
  error?: string
  /** Non-fatal degradation note, e.g. "domain scan timed out — apex fallback". */
  note?: string
  events: number
  durationMs: number
  /** True when served from local cache rather than live fetch. */
  cached?: boolean
}

/** Output of the query-understanding stage. `ai` marks LLM-assisted compiles. */
export interface CompiledQuery {
  /** Original user input. */
  raw: string
  /** Best URL/domain target for index providers (Wayback, Common Crawl). */
  primaryTarget?: string
  /** Keywords/entities for full-text providers (Archive.org). */
  terms: string[]
  /** Human-readable interpretation notes shown to the operator. */
  notes: string[]
  /** Inclusive date bounds, YYYY-MM-DD. */
  from?: string
  to?: string
  /** Extra canonical URLs for the same entity (alias expansion). */
  aliases?: string[]
  ai: boolean
}

/** What the UI sends for one search. */
export interface SearchArgs {
  query: string
  keywords?: string
  from?: string
  to?: string
}

/** A saved investigation case — a named, revisitable search definition. */
export interface CaseEntry {
  id: string
  name: string
  args: SearchArgs
  note?: string
  createdAt: string
}

/** A distinct archived target surfaced by a search — the seed of entity
 *  resolution / correlation later. */
export interface EntitySummary {
  target: string
  events: number
  first: string
  last: string
  sources: string[]
}

export interface SearchResult {
  query: string
  searchedAt: string
  interpretation?: CompiledQuery
  events: TimelineEvent[]
  entities?: EntitySummary[]
  providers: ProviderReport[]
}

export interface HistoricalProvider {
  id: string
  name: string
  /** Set by the provider during search() to surface degradation in reports. */
  note?: string
  search(query: CompiledQuery): Promise<TimelineEvent[]>
}
