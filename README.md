# Archive Sentinal

**Time Machine Search** — one query, every public archive. Archive Sentinal fans out across the Wayback Machine, Archive.org, Common Crawl and YouTube, normalises everything into a single evidence-labelled timeline, and lets you preview, compare and export what it finds.

Built for investigators, researchers and the terminally curious: every event carries its source, citation and confidence — recovered evidence, not guesses.

## Features

- **Unified timeline** — captures, archive items, media records and mentions merged chronologically, deduplicated by canonical URL + content digest
- **Query understanding** — natural-language targets compiled into structured searches (URLs, domains, names, date ranges). Optional local LLM polish via Ollama (`qwen2.5:3b`); every interpretation is shown transparently with an AI-assisted badge when used
- **Structured search** — target + keywords + from/to date pickers; free-text dates ("since 2014", "2001-2005") also parse
- **Entity alias resolution** — YouTube `@handle` ↔ `/channel/UC…` ↔ legacy `/user/` forms resolve to one merged timeline
- **Snapshot preview** — sandboxed in-app Wayback playback (`if_` embed) plus full metadata: status, mime, digest, citation
- **Compare tray** — pin up to 8 captures, pick a baseline, diff every other snapshot against it (line-level, entity-decoded, block-aware text extraction)
- **Evidence export** — JSON (full result) and Markdown report (sources table + timeline + per-event citations)
- **Sources consulted** — per-provider status, event counts, degradation notes and cache state; partial failure never kills a search
- **Investigation cases** — save named searches, re-run or delete them
- **Search history** — recent queries with one-click re-run (warm cache = instant)
- **Theming** — 4 presets, 4 fonts, accent override; portable CSS-var contract documented in `THEME.md`

## Providers

| Provider | Coverage |
|---|---|
| Wayback Machine | CDX index (domain + exact-URL modes, date-bounded) + Availability API fallback |
| Archive.org | advancedsearch metadata items (undated items skipped, never fabricated) |
| Common Crawl | recent crawl indexes, multi-crawl fallback |
| YouTube | oEmbed metadata + Invidious instance fallback for dead videos |

Fan-out uses `Promise.allSettled` with per-provider-family token-bucket rate limiting, `Retry-After`/exponential backoff, and a 24h disk cache. One provider failing degrades gracefully and is reported on its chip — the search still returns everything else.

## Privacy

Everything runs locally. Queries go only to the public archival APIs listed above (plus `localhost` Ollama if enabled). No telemetry, no accounts, no data leaves the machine except the archive requests themselves. Set `ARCHIVE_LLM=off` to disable the optional local-model call entirely.

## Install

Prebuilt installers are in **Releases**:

- `Archive-Sentinal-Setup-<version>.exe` — NSIS installer (x64)
- `Archive-Sentinal-<version>-portable.exe` — portable, no install

Or build from source:

```bash
git clone https://github.com/sentinal-systems/archive-sentinal.git
cd archive-sentinal
npm install
npm run dist:win   # → dist/ installers
```

## Dev

```bash
npm install
npm run dev        # electron-vite dev (needs ELECTRON_RUN_AS_NODE unset on some shells)
npm run build      # production bundles → out/
npm run typecheck
```

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `OLLAMA_HOST` | `http://localhost:11434` | Ollama endpoint for query understanding |
| `ARCHIVE_LLM_MODEL` | `qwen2.5:3b` | Local model name |
| `ARCHIVE_LLM` | on | `off` disables LLM entirely (heuristic parser only) |
| `YT_INVIDIOUS` | public instances | Invidious API base for YouTube recovery |

## Limitations

- Diff is text-line level on raw captures — no visual/DOM diff; very script-heavy pages may show noise
- Alias resolution currently covers YouTube channel forms only
- Common Crawl coverage is bounded to recent crawl indexes
- Requires internet access; cache is per-machine (no sync)

## Roadmap

- P3: entity graph across providers, AI correlation, multi-source reconstruction
- Broader alias coverage (X/Twitter, GitHub orgs/repos)
- Estate integration: shared operator-preferences theme sync (see `THEME.md`)

## License

Proprietary — Sentinal System. All rights reserved.
