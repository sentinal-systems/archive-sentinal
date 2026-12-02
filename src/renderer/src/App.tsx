import { useEffect, useMemo, useState } from 'react'
import type { ProviderReport, SearchResult } from '@shared/types'

declare global {
  interface Window {
    archiveApi: {
      search: (target: string) => Promise<SearchResult>
      providers: () => Promise<{ id: string; name: string }[]>
    }
  }
}

const KIND_COLOR: Record<string, string> = {
  snapshot: '#4fc3f7',
  capture: '#81c784',
  item: '#ffb74d',
  closest: '#ba68c8',
  mention: '#90a4ae',
}

function download(name: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  URL.revokeObjectURL(a.href)
}

function exportJson(r: SearchResult): void {
  download(`archive-sentinel-${r.query.replace(/[^a-z0-9]+/gi, '_')}.json`, JSON.stringify(r, null, 2), 'application/json')
}

function exportMarkdown(r: SearchResult): void {
  const lines: string[] = [
    `# Archive Sentinel — Evidence Report`,
    ``,
    `- **Query:** ${r.query}`,
    `- **Searched:** ${r.searchedAt}`,
    `- **Events:** ${r.events.length}`,
    ``,
    `## Sources Consulted`,
    ``,
    `| Provider | Status | Events | Note |`,
    `|---|---|---|---|`,
    ...r.providers.map((p) => `| ${p.name} | ${p.ok ? 'OK' : 'FAILED'}${p.cached ? ' (cached)' : ''} | ${p.events} | ${p.error ?? p.note ?? ''} |`),
    ``,
    `## Timeline`,
    ``,
  ]
  let lastMonth = ''
  for (const e of r.events) {
    const month = e.timestamp.slice(0, 7)
    if (month !== lastMonth) {
      lines.push(`### ${month}`, ``)
      lastMonth = month
    }
    lines.push(
      `- **${e.timestamp.slice(0, 10)}** [${e.kind}/${e.source}] ${e.title}` +
        (e.url ? ` — ${e.url}` : '') +
        ` *(confidence: ${e.confidence})*`,
      `  - Citation: ${e.citation}`,
    )
  }
  download(`archive-sentinel-${r.query.replace(/[^a-z0-9]+/gi, '_')}.md`, lines.join('\n'), 'text/markdown')
}

function groupByMonth(events: SearchResult['events']) {
  const groups = new Map<string, SearchResult['events']>()
  for (const e of events) {
    const key = e.timestamp.slice(0, 7)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(e)
  }
  return [...groups.entries()]
}

export function App() {
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SearchResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [providers, setProviders] = useState<{ id: string; name: string }[]>([])

  useEffect(() => {
    window.archiveApi.providers().then(setProviders).catch(() => {})
  }, [])

  async function run() {
    if (!query.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      setResult(await window.archiveApi.search(query.trim()))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const groups = useMemo(() => (result ? groupByMonth(result.events) : []), [result])
  const okCount = result?.providers.filter((p: ProviderReport) => p.ok).length ?? 0

  return (
    <div className="app">
      <header>
        <h1>Archive Sentinel</h1>
        <p className="sub">Time Machine Search — one query, every archive.</p>
      </header>

      <div className="searchbar">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && run()}
          placeholder="Domain, URL, or search term — e.g. example.com or a YouTube link"
          spellCheck={false}
        />
        <button onClick={run} disabled={busy || !query.trim()}>
          {busy ? 'Searching…' : 'Search archives'}
        </button>
      </div>

      {error && <div className="error">{error}</div>}

      {result && (
        <>
          <section className="sources">
            <h2>Sources consulted</h2>
            <div className="chips">
              {result.providers.map((p) => (
                <span key={p.provider} className={`chip ${p.ok ? 'ok' : 'fail'}`} title={p.error ?? `${p.events} events`}>
                  {p.ok ? '✓' : '✗'} {p.name}
                  {p.cached ? ' (cached)' : ''}
                  {p.ok ? ` · ${p.events}` : ` · ${p.error ?? 'failed'}`}
                  {p.note ? ` — ${p.note}` : ''}
                </span>
              ))}
            </div>
            <p className="meta">
              {result.events.length} events · {okCount}/{result.providers.length} providers responded ·{' '}
              {new Date(result.searchedAt).toLocaleString()}
            </p>
            <div className="export-row">
              <button className="ghost" onClick={() => exportJson(result)}>Export JSON</button>
              <button className="ghost" onClick={() => exportMarkdown(result)}>Export report (.md)</button>
            </div>
          </section>

          <section className="timeline">
            <h2>Timeline</h2>
            {groups.length === 0 && <p className="empty">No archived captures found.</p>}
            {groups.map(([month, evs]) => (
              <div key={month} className="month">
                <div className="month-label">{month}</div>
                <ul>
                  {evs.map((e, i) => (
                    <li key={i}>
                      <span className="dot" style={{ background: KIND_COLOR[e.kind] ?? '#888' }} />
                      <span className="date">{e.timestamp.slice(0, 10)}</span>
                      <span className="kind">{e.kind}</span>
                      <span className="title">{e.title}</span>
                      <span className="src">{e.source}</span>
                      {e.url && (
                        <a href={e.url} target="_blank" rel="noreferrer">open ↗</a>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        </>
      )}

      {!result && !busy && providers.length > 0 && (
        <p className="hint">
          Providers online: {providers.map((p) => p.name).join(' · ')}
        </p>
      )}
    </div>
  )
}
