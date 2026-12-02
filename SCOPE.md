# Archive Sentinel — SCOPE (spike)

Historical web / media / evidence reconstruction platform. Abstraction
and correlation layer across archival providers — not just a Wayback
client.

## Killer feature — "Time Machine Search"

Type any domain, YouTube URL, username, case, or organisation → get a
single reconstructed timeline pulled from Wayback, archives, mirrors,
references, screenshots, and metadata — instead of querying each archive
by hand. This is the product-worthy core; everything else feeds it.

## MVP — weekend-build phasing

**Phase 1**
- Wayback Search (CDX API timelines)
- Snapshot Viewer
- Timeline Builder
- Website Diff Engine
- Evidence Export

**Phase 2**
- YouTube Recovery (metadata mirrors, thumbnails, references)
- Entity Extraction (domains, channels, usernames, orgs)
- Investigation Cases

**Phase 3**
- Graph Analysis (entity relationship view)
- AI Correlation Engine (evidence-labelled only)
- Multi-Source Reconstruction (Common Crawl, Invidious, Odysee,
  PeerTube, archive.org collections, SERP archives)

## Build doctrine (estate rules apply)

- **Public APIs only** — Wayback CDX, Availability, SavePageNow,
  Archive.org advancedsearch/metadata, Common Crawl index. No auth
  scraping, no ToS-grey endpoints.
- **Evidence-labelled** — every finding tagged recovered vs inferred,
  with source count + confidence. Suspicion not verdict (same contract
  as NameGuard / Veritas).
- **Honest labels** — what the data shows vs what we infer; gaps stated.
- **Offline-first** — fetched archival data caches locally; the tool
  keeps working on previously-pulled investigations.
- **Simplified stack** — extends the OSINT workstation skeleton
  (Electron + Node services + renderer), NOT the spec's
  ASP.NET/Postgres/ElasticSearch. Add infra only when scale demands it.

## Architecture — provider layer from day one

Not a Wayback client with extras — an aggregation layer. The UI and
investigation logic only ever see normalised types:

```
Time Machine Search
        |
   Provider Layer          <- HistoricalProvider interface
        |
   +----+----+
   |         |
Wayback  Archive.org  CommonCrawl  ...
   |         |
   +----+----+
        |
Normalised Result → TimelineEvent / EvidenceItem / ArchiveCapture
```

```ts
interface HistoricalProvider {
  id: string;
  search(target: string): Promise<SearchResult>;
}
```

- Fan-out via `Promise.allSettled` — one provider down returns partial
  results, never a dead search.
- Normalisation boundary: providers emit raw shapes (`20180101` vs
  `2018-01-01`) → merged `TimelineEvent { timestamp, source,
  confidence, citation }`.
- **Sources Consulted report** — every search shows which providers
  answered and which failed/timed out. That coverage map is itself
  investigative context.
- Adding a provider = write adapter → map to contracts → done. No
  provider-specific logic leaks into app code.

Layers stay separate (NameGuard pattern): **Collection → Normalization
→ Correlation → Presentation**.

Local cache sits under the provider layer — previously-pulled provider
responses survive offline.

## First gate

Scaffold repo on the workstation skeleton + provider layer slice 1:
`HistoricalProvider` interface + Wayback CDX adapter + Archive.org
metadata adapter → normalised `TimelineEvent` merge for a single
domain/URL (snapshot count, first/last capture, per-capture status,
Sources Consulted report). Then Availability API + SavePageNow probe.

