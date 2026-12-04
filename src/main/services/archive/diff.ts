import { fetchPaced, familyPacer } from './rate-limit'

/**
 * Snapshot diff engine — fetch two Wayback captures (id_ raw mode),
 * reduce to text lines, line-level LCS diff. Bounded: snapshots are
 * capped before diffing so pathological pages can't hang the UI.
 */

const UA = 'ArchiveSentinel/0.1 (+https://sentinal-systems.uk)'
const pacer = familyPacer('internet-archive', 1, 5)
const MAX_CHARS = 400_000
const MAX_LINES = 1_500
const MAX_OUT = 200

export interface DiffResult {
  ok: boolean
  error?: string
  added: string[]
  removed: string[]
  unchanged: number
  truncated: boolean
}

/** /web/<ts>/<url> → /web/<ts>id_/<url> (raw original content, no wayback chrome). */
function rawUrl(playback: string): string {
  return playback.replace(/\/web\/(\d{14})\//, '/web/$1id_/')
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  deg: '°', pound: '£', euro: '€', copy: '©', reg: '®',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', times: '×', divide: '÷',
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, name) => NAMED_ENTITIES[name.toLowerCase()] ?? m)
}

const BLOCK_TAG = /<(p|div|li|tr|td|th|h[1-6]|br|section|article|header|footer|nav|ul|ol|table|blockquote|pre)[^>]*>/gi

async function fetchText(playbackUrl: string): Promise<string[]> {
  const res = await fetchPaced(rawUrl(playbackUrl), {
    timeoutMs: 30_000,
    pacer,
    headers: { 'User-Agent': UA, Accept: 'text/html,*/*' },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const html = (await res.text()).slice(0, MAX_CHARS)
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(BLOCK_TAG, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 0)
    .slice(0, MAX_LINES)
}

/** Classic LCS line diff — O(n·m), bounded by MAX_LINES. */
function lcsDiff(a: string[], b: string[]): { added: string[]; removed: string[]; unchanged: number } {
  const n = a.length, m = b.length
  // DP table of lengths — (n+1)*(m+1) ints; 1500² ≈ 2.25M entries OK.
  const dp = new Uint32Array((n + 1) * (m + 1))
  const at = (i: number, j: number) => i * (m + 1) + j
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[at(i, j)] = a[i] === b[j]
        ? dp[at(i + 1, j + 1)] + 1
        : Math.max(dp[at(i + 1, j)], dp[at(i, j + 1)])
    }
  }
  const added: string[] = []
  const removed: string[] = []
  let unchanged = 0
  let i = 0, j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) { unchanged++; i++; j++ }
    else if (dp[at(i + 1, j)] >= dp[at(i, j + 1)]) { removed.push(a[i++]) }
    else { added.push(b[j++]) }
  }
  while (i < n) removed.push(a[i++])
  while (j < m) added.push(b[j++])
  return { added, removed, unchanged }
}

export async function diffSnapshots(urlA: string, urlB: string): Promise<DiffResult> {
  try {
    const [a, b] = await Promise.all([fetchText(urlA), fetchText(urlB)])
    const d = lcsDiff(a, b)
    return {
      ok: true,
      added: d.added.slice(-MAX_OUT).reverse(),
      removed: d.removed.slice(-MAX_OUT).reverse(),
      unchanged: d.unchanged,
      truncated: d.added.length > MAX_OUT || d.removed.length > MAX_OUT,
    }
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
      added: [], removed: [], unchanged: 0, truncated: false,
    }
  }
}
