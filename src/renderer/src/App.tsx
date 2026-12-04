import { useEffect, useMemo, useState } from 'react'
import type { CaseEntry, ProviderReport, SearchArgs, SearchResult, TimelineEvent } from '@shared/types'
import {
  FONTS, PRESETS, applyTheme, loadThemeState, saveThemeState,
  type ThemeState,
} from './theme'

declare global {
  interface Window {
    archiveApi: {
      search: (args: SearchArgs) => Promise<SearchResult>
      providers: () => Promise<{ id: string; name: string }[]>
      openExternal: (url: string) => Promise<void>
      cases: () => Promise<CaseEntry[]>
      saveCase: (name: string, args: SearchArgs, note?: string) => Promise<CaseEntry[]>
      deleteCase: (id: string) => Promise<CaseEntry[]>
      diff: (urlA: string, urlB: string) => Promise<{
        ok: boolean; error?: string; added: string[]; removed: string[]
        unchanged: number; truncated: boolean
      }>
    }
  }
}

const KIND_COLOR: Record<string, string> = {
  snapshot: '#4fc3f7',
  capture: '#81c784',
  item: '#ffb74d',
  closest: '#ba68c8',
  mention: '#90a4ae',
  media: '#f48fb1',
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

interface HistoryEntry {
  args: SearchArgs
  at: string
  events: number
  okProviders: number
}

const HISTORY_KEY = 'archive-sentinel-history'
const HISTORY_MAX = 15

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    return raw ? (JSON.parse(raw) as HistoryEntry[]) : []
  } catch {
    return []
  }
}

function pushHistory(entry: HistoryEntry): HistoryEntry[] {
  const key = JSON.stringify(entry.args)
  const next = [entry, ...loadHistory().filter((h) => JSON.stringify(h.args) !== key)].slice(0, HISTORY_MAX)
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)) } catch { /* quota */ }
  return next
}

/** Wayback if_ modifier — iframe-embed-safe playback URL. */
function waybackEmbedUrl(e: TimelineEvent): string | null {
  if (e.source !== 'wayback' || !e.target || !e.url) return null
  const m = e.url.match(/\/web\/(\d{14})\//)
  if (!m) return null
  return `https://web.archive.org/web/${m[1]}if_/${e.target}`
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
  const [keywords, setKeywords] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SearchResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [providers, setProviders] = useState<{ id: string; name: string }[]>([])
  const [theme, setTheme] = useState<ThemeState>(() => loadThemeState())
  const [showSettings, setShowSettings] = useState(false)
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory())
  const [selected, setSelected] = useState<TimelineEvent | null>(null)
  const [cases, setCases] = useState<CaseEntry[]>([])
  const [lastArgs, setLastArgs] = useState<SearchArgs | null>(null)
  const [tray, setTray] = useState<TimelineEvent[]>([])
  const [baseIdx, setBaseIdx] = useState(0)
  const [cmpResults, setCmpResults] = useState<
    { event: TimelineEvent; diff: Awaited<ReturnType<Window['archiveApi']['diff']>> }[] | null
  >(null)
  const [cmpBusy, setCmpBusy] = useState(false)

  useEffect(() => {
    window.archiveApi.providers().then(setProviders).catch(() => {})
    window.archiveApi.cases().then(setCases).catch(() => {})
  }, [])

  useEffect(() => {
    applyTheme(theme)
    saveThemeState(theme)
  }, [theme])

  function fillFromArgs(a: SearchArgs): void {
    setQuery(a.query ?? '')
    setKeywords(a.keywords ?? '')
    setFrom(a.from ?? '')
    setTo(a.to ?? '')
  }

  async function run(args?: SearchArgs) {
    const a: SearchArgs = args ?? {
      query: query.trim(),
      keywords: keywords.trim() || undefined,
      from: from || undefined,
      to: to || undefined,
    }
    if ((!a.query?.trim() && !a.keywords?.trim()) || busy) return
    setBusy(true)
    setError(null)
    setSelected(null)
    setTray([])
    setCmpResults(null)
    setBaseIdx(0)
    try {
      const res = await window.archiveApi.search(a)
      setResult(res)
      setLastArgs(a)
      setHistory(
        pushHistory({
          args: a,
          at: res.searchedAt,
          events: res.events.length,
          okProviders: res.providers.filter((p) => p.ok).length,
        }),
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function addToCompare(e: TimelineEvent): void {
    if (!e.url) return
    setTray((t) => {
      const i = t.indexOf(e)
      if (i >= 0) return t.filter((x) => x !== e)
      if (t.length >= 8) return t
      return [...t, e]
    })
    setCmpResults(null)
  }

  async function runCompare(): Promise<void> {
    const base = tray[baseIdx]
    if (!base?.url || tray.length < 2) return
    setCmpBusy(true)
    try {
      const others = tray.filter((_, i) => i !== baseIdx)
      const diffs = await Promise.all(
        others.map(async (event) => ({ event, diff: await window.archiveApi.diff(base.url!, event.url!) })),
      )
      setCmpResults(diffs)
    } finally {
      setCmpBusy(false)
    }
  }

  const groups = useMemo(() => (result ? groupByMonth(result.events) : []), [result])
  const okCount = result?.providers.filter((p: ProviderReport) => p.ok).length ?? 0
  const kindCounts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const e of result?.events ?? []) c[e.kind] = (c[e.kind] ?? 0) + 1
    return c
  }, [result])

  return (
    <div className={tray.length > 0 ? 'app has-compare' : 'app'}>
      {tray.length > 0 && (
        <aside className="compare">
          <div className="compare-head">
            <strong>Compare</strong>
            <button className="gear" onClick={() => { setTray([]); setCmpResults(null); setBaseIdx(0) }} title="Clear">✕</button>
          </div>
          <p className="meta">Click an item to set the baseline — every other capture diffs against it.</p>
          {tray.map((e, i) => (
            <div
              key={i}
              className={`compare-item${i === baseIdx ? ' is-base' : ''}`}
              onClick={() => { setBaseIdx(i); setCmpResults(null) }}
              title={e.title}
            >
              <span className="compare-radio">{i === baseIdx ? '●' : '○'}</span>
              <span className="compare-label">
                {e.timestamp.slice(0, 10)} · {e.title.slice(0, 42)}{e.title.length > 42 ? '…' : ''}
              </span>
              <button
                className="case-del"
                onClick={(ev) => {
                  ev.stopPropagation()
                  setTray((t) => t.filter((x) => x !== e))
                  setCmpResults(null)
                }}
              >
                ×
              </button>
            </div>
          ))}
          <button
            className="ghost compare-run"
            disabled={cmpBusy || tray.length < 2 || tray.filter((e) => e.url).length < 2}
            onClick={runCompare}
          >
            {cmpBusy ? 'Diffing…' : `Diff ${tray.length - 1} capture${tray.length > 2 ? 's' : ''} vs baseline`}
          </button>
          {cmpResults?.map(({ event, diff }) => (
            <details key={event.timestamp + event.url} className="compare-result">
              <summary>
                {event.timestamp.slice(0, 10)} — {diff.ok
                  ? `${diff.unchanged} same · ${diff.removed.length}− · ${diff.added.length}+`
                  : `failed: ${diff.error}`}
              </summary>
              {diff.ok && (
                <div className="diff">
                  {diff.removed.map((l, i) => (
                    <div key={`r${i}`} className="diff-line diff-removed">− {l.slice(0, 200)}</div>
                  ))}
                  {diff.added.map((l, i) => (
                    <div key={`a${i}`} className="diff-line diff-added">+ {l.slice(0, 200)}</div>
                  ))}
                  {diff.truncated && <p className="meta">(capped)</p>}
                </div>
              )}
            </details>
          ))}
        </aside>
      )}
      <header>
        <div className="header-row">
          <div>
            <h1>Archive Sentinel</h1>
            <p className="sub">Time Machine Search — one query, every archive.</p>
          </div>
          <button className="gear" onClick={() => setShowSettings((v) => !v)} title="Appearance">⚙</button>
        </div>
      </header>

      {showSettings && (
        <section className="settings">
          <label>
            Theme
            <select
              value={theme.presetId}
              onChange={(e) => setTheme({ ...theme, presetId: e.target.value })}
            >
              {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label>
            Font
            <select
              value={theme.fontId}
              onChange={(e) => setTheme({ ...theme, fontId: e.target.value })}
            >
              {FONTS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </label>
          <label>
            Accent
            <input
              type="color"
              value={theme.accent ?? '#4fc3f7'}
              onChange={(e) => setTheme({ ...theme, accent: e.target.value })}
            />
          </label>
          <button className="ghost" onClick={() => setTheme(loadThemeState())}>Reset</button>
        </section>
      )}

      <div className="searchbar">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && run()}
          placeholder="Target — URL, domain, name, or describe the thing…"
          spellCheck={false}
        />
      </div>
      <div className="searchbar sub-row">
        <input
          value={keywords}
          onChange={(e) => setKeywords(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && run()}
          placeholder="Keywords / description (optional)"
          spellCheck={false}
        />
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} title="From date" />
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} title="To date" />
        <button onClick={() => run()} disabled={busy || (!query.trim() && !keywords.trim())}>
          {busy ? 'Searching…' : 'Search archives'}
        </button>
      </div>

      {history.length > 0 && (
        <div className="recent">
          <span className="recent-label">Recent</span>
          {history.map((h, i) => (
            <button
              key={i}
              className="recent-chip"
              title={`${h.at} · ${h.events} events · ${h.okProviders} providers`}
              onClick={() => {
                fillFromArgs(h.args)
                run(h.args)
              }}
            >
              {(h.args.query || h.args.keywords || '').slice(0, 40)}
            </button>
          ))}
        </div>
      )}

      {error && <div className="error">{error}</div>}

      {result?.interpretation && (
        <section className="interp">
          <h2>
            Query interpretation{' '}
            {result.interpretation.ai && <span className="ai-badge">AI-assisted</span>}
          </h2>
          <div className="chips">
            {result.interpretation.primaryTarget && (
              <span className="chip ok">target: {result.interpretation.primaryTarget}</span>
            )}
            {result.interpretation.terms.map((t, i) => (
              <span key={i} className="chip">{t}</span>
            ))}
            {(result.interpretation.from || result.interpretation.to) && (
              <span className="chip">
                dates: {result.interpretation.from ?? '…'} → {result.interpretation.to ?? '…'}
              </span>
            )}
          </div>
          {result.interpretation.notes.length > 0 && (
            <p className="meta">{result.interpretation.notes.join(' · ')}</p>
          )}
        </section>
      )}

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
            {result.events.length > 0 && (
              <div className="summary">
                <span className="chip">first {result.events[0].timestamp.slice(0, 10)}</span>
                <span className="chip">last {result.events[result.events.length - 1].timestamp.slice(0, 10)}</span>
                <span className="chip">{result.events.length} events</span>
                <span className="chip">{okCount}/{result.providers.length} providers</span>
                {Object.entries(kindCounts).map(([k, n]) => (
                  <span key={k} className="chip" style={{ borderColor: KIND_COLOR[k] ?? undefined }}>
                    {n} {k}
                  </span>
                ))}
              </div>
            )}
            <div className="export-row">
              <button className="ghost" onClick={() => exportJson(result)}>Export JSON</button>
              <button className="ghost" onClick={() => exportMarkdown(result)}>Export report (.md)</button>
              {lastArgs && (
                <button
                  className="ghost"
                  onClick={async () => {
                    const name = (lastArgs.query || lastArgs.keywords || 'untitled').slice(0, 60)
                    setCases(await window.archiveApi.saveCase(name, lastArgs))
                  }}
                >
                  Save case
                </button>
              )}
            </div>

            {result.entities && result.entities.length > 0 && (
              <div className="entities">
                <span className="recent-label">Targets</span>
                {result.entities.slice(0, 10).map((ent, i) => (
                  <span key={i} className="chip" title={`${ent.first.slice(0, 10)} → ${ent.last.slice(0, 10)} · ${ent.sources.join(', ')}`}>
                    {ent.target.length > 60 ? ent.target.slice(0, 57) + '…' : ent.target} · {ent.events}
                  </span>
                ))}
              </div>
            )}
          </section>

          <section className="timeline">
            <h2>Timeline</h2>
            {groups.length === 0 && <p className="empty">No archived captures found.</p>}
            {groups.map(([month, evs]) => (
              <div key={month} className="month">
                <div className="month-label">{month}</div>
                <ul>
                  {evs.map((e, i) => (
                    <li
                      key={i}
                      className={selected === e ? 'sel' : undefined}
                      onClick={() => setSelected(e)}
                    >
                      <span className="dot" style={{ background: KIND_COLOR[e.kind] ?? '#888' }} />
                      <span className="date">{e.timestamp.slice(0, 10)}</span>
                      <span className="kind">{e.kind}</span>
                      <span className="title">{e.title}</span>
                      <span className="src">{e.source}</span>
                      {e.url && (
                        <>
                          <button
                            className="cmp-add"
                            title={tray.includes(e) ? 'Remove from compare' : 'Add to compare'}
                            onClick={(ev) => { ev.stopPropagation(); addToCompare(e) }}
                          >
                            {tray.includes(e) ? '✓' : '+'}
                          </button>
                          <a
                            href={e.url}
                            onClick={(ev) => {
                              ev.preventDefault()
                              window.archiveApi.openExternal(e.url!)
                            }}
                          >
                            open ↗
                          </a>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        </>
      )}

      {cases.length > 0 && (
        <section className="cases">
          <h2>Cases</h2>
          {cases.map((c) => (
            <div key={c.id} className="case-row">
              <button
                className="case-load"
                title={`${c.createdAt} — click to re-run`}
                onClick={() => {
                  fillFromArgs(c.args)
                  run(c.args)
                }}
              >
                {c.name}
              </button>
              <button
                className="case-del"
                title="Delete case"
                onClick={async () => setCases(await window.archiveApi.deleteCase(c.id))}
              >
                ×
              </button>
            </div>
          ))}
        </section>
      )}

      {!result && !busy && providers.length > 0 && (
        <p className="hint">
          Providers online: {providers.map((p) => p.name).join(' · ')}
        </p>
      )}

      {selected && (
        <aside className="detail">
          <div className="detail-head">
            <strong>{selected.title}</strong>
            <button className="gear" onClick={() => setSelected(null)} title="Close">✕</button>
          </div>
          <div className="meta">
            {selected.timestamp.slice(0, 10)} · {selected.kind} · {selected.source}
            {selected.statusCode ? ` · HTTP ${selected.statusCode}` : ''}
            {selected.mimeType ? ` · ${selected.mimeType}` : ''}
          </div>
          {selected.target && <div className="meta detail-target">{selected.target}</div>}
          {selected.digest && <div className="meta">digest: {selected.digest.slice(0, 16)}…</div>}
          <div className="meta">Citation: {selected.citation}</div>
          {waybackEmbedUrl(selected) && (
            <iframe className="preview" src={waybackEmbedUrl(selected)!} sandbox="" title="Snapshot preview" />
          )}
          <div className="export-row">
            {selected.url && (
              <button className="ghost" onClick={() => window.archiveApi.openExternal(selected.url!)}>
                Open snapshot ↗
              </button>
            )}
            <button
              className="ghost"
              onClick={() => { try { navigator.clipboard.writeText(selected.citation) } catch { /* noop */ } }}
            >
              Copy citation
            </button>
            {selected.url && (
              <button className="ghost" onClick={() => addToCompare(selected)}>
                {tray.includes(selected) ? 'In compare ✓' : '+ Add to compare'}
              </button>
            )}
          </div>
          {!waybackEmbedUrl(selected) && (
            <p className="meta">No in-app preview for this source — use Open ↗.</p>
          )}
        </aside>
      )}
    </div>
  )
}
