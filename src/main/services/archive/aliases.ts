import type { CompiledQuery } from '@shared/types'

/**
 * Entity alias resolution — one entity, many URL forms.
 * YouTube channels split CDX history across @handle, /channel/UC…,
 * /c/…, /user/…. Resolving the canonical channelId lets one search
 * cover all of them.
 */

const UA = 'ArchiveSentinal/0.1 (+https://sentinal-systems.uk)'

const HANDLE_RE = /youtube\.com\/@([A-Za-z0-9_.-]+)/i
const CHANNEL_RE = /youtube\.com\/channel\/(UC[A-Za-z0-9_-]+)/i
const LEGACY_RE = /youtube\.com\/(?:c|user)\/([^/?#]+)/i

async function fetchChannelId(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
      signal: AbortSignal.timeout(10_000),
      redirect: 'follow',
    })
    if (!res.ok) return null
    const html = await res.text()
    const m = html.match(/"channelId"\s*:\s*"(UC[A-Za-z0-9_-]{22})"/)
    return m?.[1] ?? null
  } catch {
    return null
  }
}

/**
 * Given a compiled query, return extra target URLs worth querying.
 * Currently: YouTube channel alias expansion. Returns [] when the
 * target isn't a resolvable channel or resolution fails — callers
 * treat aliases as best-effort enrichment, never fatal.
 */
export async function resolveAliases(query: CompiledQuery): Promise<string[]> {
  const target = query.primaryTarget ?? query.raw
  if (!/youtube\.com|youtu\.be/i.test(target)) return []

  const aliases = new Set<string>()
  const chan = target.match(CHANNEL_RE)
  const handle = target.match(HANDLE_RE)
  const legacy = target.match(LEGACY_RE)

  // Canonical channelId — from explicit /channel/ URL or resolved from page.
  let channelId: string | null = chan?.[1] ?? null
  if (!channelId && (handle || legacy)) {
    channelId = await fetchChannelId(target.startsWith('http') ? target : `https://${target}`)
  }
  if (channelId) aliases.add(`https://www.youtube.com/channel/${channelId}`)

  // Handle form (if we have one).
  if (handle) aliases.add(`https://www.youtube.com/@${handle[1]}`)

  // If we only had a channel ID, try resolving the handle from the page too.
  if (channelId && !handle && !legacy) {
    try {
      const res = await fetch(`https://www.youtube.com/channel/${channelId}`, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(10_000),
      })
      if (res.ok) {
        const html = await res.text()
        const hm = html.match(/"canonicalBaseUrl"\s*:\s*"(https:\/\/www\.youtube\.com\/@[^"]+)"/)
        if (hm) aliases.add(hm[1])
      }
    } catch { /* best-effort */ }
  }

  // Always include the input target itself if it's a channel-ish URL.
  if (handle || legacy || chan) aliases.add(target.startsWith('http') ? target : `https://${target}`)

  aliases.delete(target)
  return [...aliases].slice(0, 4)
}
