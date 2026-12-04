import type { CompiledQuery, HistoricalProvider, TimelineEvent } from '@shared/types'
import { fetchPaced, familyPacer, type Pacer } from './rate-limit'

const UA = 'ArchiveSentinel/0.1 (+https://sentinal-systems.uk)'
// Wayback domain scans are server-side heavy and routinely exceed 20s on
// densely-archived domains. 30s upper bound; on timeout we degrade to a
// narrower exact-URL query rather than keep the operator waiting.
const TIMEOUT_MS = 20_000
const CDX_TIMEOUT_MS = 30_000

async function fetchJson(url: string, timeoutMs = TIMEOUT_MS, pacer?: Pacer): Promise<unknown> {
  const res = await fetchPaced(url, {
    timeoutMs,
    pacer,
    headers: { 'User-Agent': UA, Accept: 'application/json' },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`)
  return res.json()
}

/** Wayback Machine — CDX index + Availability API. */
class WaybackProvider implements HistoricalProvider {
  id = 'wayback'
  name = 'Wayback Machine (CDX + Availability)'
  note?: string
  // CDX + Availability + advancedsearch are all Internet Archive — one
  // shared family budget (~1 req/sec sustained, burst 5).
  private pacer = familyPacer('internet-archive', 1, 5)

  async search(query: CompiledQuery): Promise<TimelineEvent[]> {
    this.note = undefined
    const target = query.primaryTarget ?? query.raw
    const events: TimelineEvent[] = []
    if (!target.trim()) {
      this.note = 'no URL/domain target — index providers skipped'
      return events
    }

    const q = encodeURIComponent(target)
    const isDomain = !target.includes('/') && !target.includes('youtu')
    const fields = 'timestamp,original,statuscode,mimetype,digest'
    const fd = query.from?.replace(/-/g, '')
    const td = query.to?.replace(/-/g, '')
    const dp = `${fd ? `&from=${fd}` : ''}${td ? `&to=${td}` : ''}`
    const exactCdx = `https://web.archive.org/cdx/search/cdx?url=${q}&output=json&fl=${fields}&collapse=digest&limit=5000${dp}`
    const domainCdx = `https://web.archive.org/cdx/search/cdx?url=${q}&matchType=domain&output=json&fl=${fields}&collapse=timestamp:6&limit=5000${dp}`
    const apexCdx = `https://web.archive.org/cdx/search/cdx?url=${q}&output=json&fl=${fields}&collapse=timestamp:6&limit=5000${dp}`

    let rows: string[][]
    try {
      rows = (await fetchJson(isDomain ? domainCdx : exactCdx, CDX_TIMEOUT_MS, this.pacer)) as string[][]
    } catch (e) {
      const primary = e instanceof Error ? e.message : String(e)
      if (!isDomain) throw new Error(`CDX query failed: ${primary}`)
      // Densely-archived domains can exceed the scan budget — degrade to
      // the apex URL rather than block the whole query.
      try {
        rows = (await fetchJson(apexCdx, CDX_TIMEOUT_MS, this.pacer)) as string[][]
        this.note = `domain scan failed (${primary}) — apex-only fallback`
      } catch (e2) {
        const secondary = e2 instanceof Error ? e2.message : String(e2)
        throw new Error(`CDX query failed: ${primary}; apex fallback: ${secondary}`)
      }
    }

    // Alias expansion — same entity under other canonical URLs
    // (YouTube @handle ↔ /channel/UC…). Monthly collapse, non-fatal.
    const aliasRows: string[][][] = []
    for (const alias of query.aliases ?? []) {
      try {
        const aq = encodeURIComponent(alias)
        const aliasCdx = `https://web.archive.org/cdx/search/cdx?url=${aq}&output=json&fl=${fields}&collapse=timestamp:6&limit=2000${dp}`
        aliasRows.push((await fetchJson(aliasCdx, CDX_TIMEOUT_MS, this.pacer)) as string[][])
      } catch { /* alias failures are non-fatal */ }
    }
    const allRows = [rows, ...aliasRows].flatMap((r) => r.slice(1))

    for (const r of allRows) {
      const [ts, original, status, mime, digest] = r
      if (!ts || !original) continue
      const epoch = Math.floor(Date.parse(`${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}T00:00:00Z`) / 1000)
      if (!Number.isFinite(epoch)) continue
      const iso = `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}T00:00:00.000Z`
      events.push({
        timestamp: iso,
        epoch,
        kind: 'snapshot',
        title: `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)} · ${original.slice(0, 120)}`,
        url: `https://web.archive.org/web/${ts}/${original}`,
        target: original,
        source: this.id,
        statusCode: status ? parseInt(status, 10) : undefined,
        mimeType: mime || undefined,
        digest: digest || undefined,
        confidence: 'high',
        citation: `web.archive.org CDX snapshot ${ts} of ${original}`,
      })
    }

    // Availability API — closest snapshot for exact URL.
    if (!isDomain) {
      try {
        const avail = (await fetchJson(`https://archive.org/wayback/available?url=${q}`, TIMEOUT_MS, this.pacer)) as {
          archived_snapshots?: { closest?: { url?: string; timestamp?: string; status?: string } }
        }
        const c = avail.archived_snapshots?.closest
        if (c?.timestamp && c.url) {
          const ts = c.timestamp.replace(/\D/g, '')
          const epoch = Math.floor(Date.parse(`${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}T00:00:00Z`) / 1000)
          events.push({
            timestamp: new Date(epoch * 1000).toISOString(),
            epoch,
            kind: 'closest',
            title: `Closest snapshot (${c.status ?? 'found'})`,
            url: c.url,
            target,
            source: this.id,
            confidence: 'high',
            citation: `archive.org Wayback Availability API for ${target}`,
          })
        }
      } catch {
        // Availability is best-effort — CDX result still stands.
      }
    }

    return events
  }
}

/** Archive.org — metadata/advancedsearch for items mentioning the target. */
class ArchiveOrgProvider implements HistoricalProvider {
  id = 'archiveorg'
  name = 'Archive.org Metadata Search'
  private pacer = familyPacer('internet-archive', 1, 5)

  async search(query: CompiledQuery): Promise<TimelineEvent[]> {
    const terms = query.terms.length ? query.terms.join(' ') : query.raw
    const q = `(${encodeURIComponent(terms)})`
    const url =
      `https://archive.org/advancedsearch.php?q=${q}` +
      `&fl[]=identifier&fl[]=title&fl[]=date&fl[]=mediatype&rows=50&page=1&output=json`
    const data = (await fetchJson(url, TIMEOUT_MS, this.pacer)) as {
      response?: { docs?: { identifier?: string; title?: string; date?: string; mediatype?: string }[] }
    }
    const docs = data.response?.docs ?? []
    return docs.flatMap((d) => {
      // Items without a parseable date aren't timeline evidence — skip
      // rather than fabricate a 1970 epoch.
      if (!d.date) return []
      const parsed = new Date(d.date)
      if (!Number.isFinite(parsed.getTime())) return []
      const iso = parsed.toISOString()
      const epoch = Math.floor(parsed.getTime() / 1000)
      return [{
        timestamp: iso,
        epoch,
        kind: 'item' as const,
        title: `${d.title ?? d.identifier ?? 'untitled'} [${d.mediatype ?? 'unknown'}]`,
        url: `https://archive.org/details/${d.identifier}`,
        target: `archive.org/details/${d.identifier}`,
        source: this.id,
        confidence: 'medium' as const,
        citation: `archive.org advancedsearch item ${d.identifier}`,
      }]
    })
  }
}

/** Common Crawl — public index API over recent crawls. */
class CommonCrawlProvider implements HistoricalProvider {
  id = 'commoncrawl'
  name = 'Common Crawl Index'
  note?: string
  private pacer = familyPacer('common-crawl', 2, 4)

  async search(query: CompiledQuery): Promise<TimelineEvent[]> {
    const target = query.primaryTarget ?? query.raw
    if (!target.trim()) {
      this.note = 'no URL/domain target — index providers skipped'
      return []
    }
    const collinfo = (await fetchJson('https://index.commoncrawl.org/collinfo.json', TIMEOUT_MS, this.pacer)) as {
      id: string; name: string
    }[]
    // Latest 3 crawls — index service is flaky (504s common), older indexes
    // are a legitimate fallback for recent-ish history.
    const recent = collinfo.slice(0, 3)
    const events: TimelineEvent[] = []
    const failures: string[] = []

    for (const col of recent) {
      const isDomain = !target.includes('/')
      const u = isDomain
        ? `https://index.commoncrawl.org/${col.id}-index?url=${encodeURIComponent(target)}&matchType=domain&output=json&limit=500`
        : `https://index.commoncrawl.org/${col.id}-index?url=${encodeURIComponent(target)}&output=json&limit=200`
      const res = await fetchPaced(u, {
        timeoutMs: TIMEOUT_MS,
        pacer: this.pacer,
        headers: { 'User-Agent': UA },
      })
      if (!res.ok) {
        failures.push(`${col.id}: HTTP ${res.status}`)
        continue
      }
      const text = await res.text()
      for (const line of text.split('\n')) {
        if (!line.trim()) continue
        try {
          const row = JSON.parse(line) as {
            url?: string; timestamp?: string; status?: string; mime?: string; digest?: string
          }
          if (!row.timestamp || !row.url) continue
          const fd = query.from?.replace(/-/g, '')
          const td = query.to?.replace(/-/g, '')
          if ((fd && row.timestamp < fd) || (td && row.timestamp > td + '235959')) continue
          const iso = `${row.timestamp.slice(0, 4)}-${row.timestamp.slice(4, 6)}-${row.timestamp.slice(6, 8)}T00:00:00.000Z`
          const epoch = Math.floor(Date.parse(iso) / 1000)
          if (!Number.isFinite(epoch)) continue
          events.push({
            timestamp: iso,
            epoch,
            kind: 'capture',
            title: `${row.timestamp.slice(0, 8)} · ${row.url.slice(0, 120)}`,
            url: row.url,
            target: row.url,
            source: this.id,
            statusCode: row.status ? parseInt(row.status, 10) : undefined,
            mimeType: row.mime || undefined,
            digest: row.digest || undefined,
            confidence: 'medium',
            citation: `Common Crawl ${col.name} index record for ${row.url}`,
          })
        } catch { /* skip malformed lines */ }
      }
    }
    if (events.length === 0 && failures.length > 0) {
      this.note = `index queries failed (${failures.join('; ')})`
    } else if (events.length === 0) {
      this.note = 'no captures in recent indexes'
    }
    return events
  }
}

/** YouTube — metadata recovery via oEmbed + Invidious instances.
 *  Wayback CDX already covers page snapshots; this adds *what the video
 *  was* (title, channel, upload date) even when the page is gone. */
class YouTubeProvider implements HistoricalProvider {
  id = 'youtube'
  name = 'YouTube Metadata (oEmbed + Invidious)'
  note?: string
  private pacer = familyPacer('youtube', 1, 3)

  private static VIDEO_RE = /(?:youtube\.com\/(?:watch\?[^ ]*v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/
  private static CHANNEL_RE = /youtube\.com\/(?:@([A-Za-z0-9_.-]+)|channel\/(UC[A-Za-z0-9_-]+)|c\/([^/]+)|user\/([^/]+))/

  async search(query: CompiledQuery): Promise<TimelineEvent[]> {
    this.note = undefined
    const target = query.primaryTarget ?? query.raw
    const events: TimelineEvent[] = []
    const vm = target.match(YouTubeProvider.VIDEO_RE)
    const cm = !vm ? target.match(YouTubeProvider.CHANNEL_RE) : null
    if (!vm && !cm) {
      this.note = 'not a YouTube URL'
      return events
    }

    if (vm) {
      const id = vm[1]
      const watchUrl = `https://www.youtube.com/watch?v=${id}`
      // oEmbed — keyless, gives title/author even for region-blocked videos.
      try {
        const res = await fetchPaced(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
          { timeoutMs: TIMEOUT_MS, pacer: this.pacer, headers: { 'User-Agent': UA } },
        )
        if (res.ok) {
          const d = (await res.json()) as { title?: string; author_name?: string }
          events.push({
            timestamp: new Date().toISOString(),
            epoch: Math.floor(Date.now() / 1000),
            kind: 'media',
            title: `▶ ${d.title ?? 'YouTube video'} — ${d.author_name ?? 'unknown channel'}`,
            url: watchUrl,
            target: watchUrl,
            source: this.id,
            confidence: 'medium',
            citation: `youtube.com oEmbed metadata for video ${id}`,
          })
        }
      } catch { /* oEmbed is best-effort */ }

      // Invidious instances — public API mirrors, may have upload date/description.
      const instances = (process.env.YT_INVIDIOUS ?? 'yewtu.be,inv.nadeko.net,iv.melmac.space')
        .split(',').map((s) => s.trim()).filter(Boolean)
      for (const inst of instances.slice(0, 2)) {
        try {
          const res = await fetchPaced(`https://${inst}/api/v1/videos/${id}`, {
            timeoutMs: TIMEOUT_MS, pacer: this.pacer, headers: { 'User-Agent': UA },
          })
          if (!res.ok) continue
          const d = (await res.json()) as {
            title?: string; author?: string; published?: number; description?: string; lengthSeconds?: number
          }
          const ts = d.published ? new Date(d.published * 1000).toISOString() : new Date().toISOString()
          const epoch = d.published ?? Math.floor(Date.now() / 1000)
          const dur = d.lengthSeconds ? ` · ${Math.floor(d.lengthSeconds / 60)}m` : ''
          events.push({
            timestamp: ts,
            epoch,
            kind: 'media',
            title: `▶ ${d.title ?? 'YouTube video'} — ${d.author ?? 'unknown'}${dur}`,
            url: watchUrl,
            target: watchUrl,
            source: this.id,
            confidence: 'medium',
            citation: `Invidious ${inst} metadata for video ${id}`,
          })
          if (d.description) {
            events.push({
              timestamp: ts,
              epoch,
              kind: 'mention',
              title: `description: ${d.description.slice(0, 140).replace(/\n/g, ' ')}`,
              url: watchUrl,
              target: watchUrl,
              source: this.id,
              confidence: 'low',
              citation: `Invidious ${inst} description excerpt for video ${id}`,
            })
          }
          break // first healthy instance wins
        } catch { /* try next instance */ }
      }
    } else if (cm) {
      const handle = cm[1] ? `@${cm[1]}` : target
      try {
        const res = await fetchPaced(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(handle)}&format=json`,
          { timeoutMs: TIMEOUT_MS, pacer: this.pacer, headers: { 'User-Agent': UA } },
        )
        if (res.ok) {
          const d = (await res.json()) as { title?: string; author_name?: string }
          events.push({
            timestamp: new Date().toISOString(),
            epoch: Math.floor(Date.now() / 1000),
            kind: 'media',
            title: `▶ channel: ${d.title ?? handle}`,
            url: target,
            target,
            source: this.id,
            confidence: 'medium',
            citation: `youtube.com oEmbed channel metadata for ${handle}`,
          })
        }
      } catch { /* best-effort */ }
    }

    if (events.length === 0) this.note = 'no YouTube metadata recovered'
    return events
  }
}

export function createProviders(): HistoricalProvider[] {
  return [
    new WaybackProvider(),
    new ArchiveOrgProvider(),
    new CommonCrawlProvider(),
    new YouTubeProvider(),
  ]
}
