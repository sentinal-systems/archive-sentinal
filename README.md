# Archive Sentinel

Historical web/media/evidence reconstruction — Time Machine Search over public archival APIs.

Provider-layer aggregation: UI and investigation code only ever see normalised `TimelineEvent` / `EvidenceItem` / `ArchiveCapture` contracts. Adding a provider = write an adapter, map to contracts, done.

## Stack

Electron + electron-vite + React + TypeScript (workstation skeleton pattern). Provider adapters live in `src/main/services/archive/`, aggregation/normalisation in `aggregate.ts`, contracts in `src/shared/types.ts`.

## Providers (slice 1)

- **Wayback Machine** — CDX index (monthly collapse for domains, digest collapse for URLs) + Availability API
- **Archive.org** — advancedsearch metadata items
- **Common Crawl** — latest 2 crawl indexes

Fan-out is `Promise.allSettled`: one provider failing degrades gracefully and is reported in the Sources Consulted panel rather than failing the query. Results are disk-cached (24h TTL) under `userData/archive-cache/`.

## Dev

```bash
npm install
npm run dev      # electron-vite dev
npm run build    # production bundles to out/
npm run typecheck
```

## Roadmap

- P1: snapshot viewer, website diff engine, evidence export
- P2: YouTube recovery (Invidious/Odysee metadata mirrors), entity extraction, investigation cases
- P3: entity graph, AI correlation, multi-source reconstruction
