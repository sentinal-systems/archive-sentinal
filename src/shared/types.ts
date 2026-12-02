/**
 * Archive Sentinel — shared contracts.
 * Providers emit raw shapes; the aggregator normalises everything into
 * these types. UI/investigation code only ever sees these.
 */

export type EventKind = 'snapshot' | 'capture' | 'item' | 'closest' | 'mention'
export type Confidence = 'high' | 'medium' | 'low'

export interface TimelineEvent {
  /** ISO-8601 timestamp, UTC. */
  timestamp: string
  /** Unix epoch seconds — for sorting/normalisation. */
  epoch: number
  kind: EventKind
  title: string
  url?: string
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

export interface SearchResult {
  query: string
  searchedAt: string
  events: TimelineEvent[]
  providers: ProviderReport[]
}

export interface HistoricalProvider {
  id: string
  name: string
  /** Set by the provider during search() to surface degradation in reports. */
  note?: string
  search(target: string): Promise<TimelineEvent[]>
}
