import type { CompiledQuery, SearchArgs } from '@shared/types'

/**
 * Query understanding — natural language → compiled search targets.
 * Tier 1: deterministic heuristics (always runs, offline, transparent).
 * Tier 2: optional local LLM polish via Ollama (ARCHIVE_LLM=off disables,
 *         OLLAMA_HOST / ARCHIVE_LLM_MODEL override). Failures fall back
 *         silently to heuristics — the UI always shows which tier ran.
 */

const URL_RE = /https?:\/\/[^\s"'<>)]+/gi
const DOMAIN_RE = /\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|org|net|io|ai|dev|app|me|tv|co|uk|gov|edu|info|biz|xyz|site|online|store|tech|us|ca|au|de|fr|eu|in|jp|kr|br|ru|cn|za|ng|ke|gh)(?:\/[^\s"'<>)]+)?/gi
const QUOTED_RE = /"([^"]{2,80})"|“([^”]{2,80})”/g
const HANDLE_RE = /(?<![\w/])@([A-Za-z0-9_.-]{2,40})/g
const STOP = new Set(
  ('a an the and or of in on at to for with about from by is are was were be been it its this that these those ' +
   'what when where who whom whose why how did does do can could should would will find search show tell give me my ' +
   'history historical archive archived wayback machine internet web page site pages capture snapshot snapshots ' +
   'look lookup investigate investigation evidence osint please').split(' '),
)

function heuristic(raw: string): CompiledQuery {
  const notes: string[] = []
  const terms: string[] = []
  const ranges: [number, number][] = [] // claimed char spans

  const claim = (re: RegExp, fn: (m: RegExpExecArray) => void) => {
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(raw))) {
      const start = m.index
      const end = m.index + m[0].length
      if (ranges.some(([s, e]) => start < e && end > s)) continue
      ranges.push([start, end])
      fn(m)
    }
  }

  let primaryTarget: string | undefined

  claim(URL_RE, (m) => {
    primaryTarget = primaryTarget ?? m[0].replace(/[.,;:!?)]+$/, '')
    notes.push(`URL detected: ${primaryTarget}`)
  })
  claim(DOMAIN_RE, (m) => {
    if (!primaryTarget) {
      primaryTarget = m[0].replace(/[.,;:!?)]+$/, '')
      notes.push(`Domain detected: ${primaryTarget}`)
    } else {
      terms.push(m[0].replace(/[.,;:!?)]+$/, ''))
    }
  })
  claim(QUOTED_RE, (m) => {
    const phrase = (m[1] ?? m[2] ?? '').trim()
    if (phrase) terms.push(phrase)
  })
  claim(HANDLE_RE, (m) => {
    terms.push(`@${m[1]}`)
    notes.push(`Handle detected: @${m[1]}`)
  })

  // Capitalised multi-word sequences → person/org names.
  const nameRe = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3})\b/g
  nameRe.lastIndex = 0
  let nm: RegExpExecArray | null
  while ((nm = nameRe.exec(raw))) {
    const name = nm[1]
    if (STOP.has(name.toLowerCase().split(' ')[0])) continue
    const s = nm.index, e = nm.index + name.length
    if (ranges.some(([rs, re]) => s < re && e > rs)) continue
    terms.push(name)
    notes.push(`Name candidate: ${name}`)
  }

  // Remaining lowercase keywords.
  const cleaned = raw
    .replace(URL_RE, ' ')
    .replace(DOMAIN_RE, ' ')
    .replace(QUOTED_RE, ' ')
    .replace(HANDLE_RE, ' ')
    .toLowerCase()
  for (const w of cleaned.split(/[^a-z0-9@._-]+/)) {
    if (w.length >= 3 && !STOP.has(w) && !terms.some((t) => t.toLowerCase() === w)) terms.push(w)
  }

  if (!primaryTarget) notes.push('No URL/domain found — index providers will have limited coverage')
  if (terms.length === 0) notes.push('No extractable keywords')

  return { raw, primaryTarget, terms: [...new Set(terms)].slice(0, 12), notes, ai: false }
}

async function ollamaPolish(raw: string): Promise<CompiledQuery | null> {
  if (process.env.ARCHIVE_LLM === 'off') return null
  const host = process.env.OLLAMA_HOST ?? 'http://localhost:11434'
  const model = process.env.ARCHIVE_LLM_MODEL ?? 'qwen2.5:3b'
  try {
    const res = await fetch(`${host}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        options: { num_predict: 256, temperature: 0.1 },
        prompt:
          'You are a query parser for an archival OSINT tool. ' +
          'Extract searchable targets from the user query. ' +
          'Reply with ONLY JSON: {"primaryTarget": "url-or-domain-or-null", "terms": ["keyword", ...], "notes": ["short note"]}. ' +
          'terms = people, orgs, usernames, quoted phrases, keywords worth searching archives for. ' +
          'Max 12 terms. No prose.\n\nQuery: ' + raw,
      }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) return null
    const data = (await res.json()) as { response?: string }
    const text = (data.response ?? '').trim()
    const jsonStart = text.indexOf('{')
    const jsonEnd = text.lastIndexOf('}')
    if (jsonStart < 0 || jsonEnd <= jsonStart) return null
    const parsed = JSON.parse(text.slice(jsonStart, jsonEnd + 1)) as {
      primaryTarget?: string | null
      terms?: unknown
      notes?: unknown
    }
    const terms = Array.isArray(parsed.terms) ? parsed.terms.filter((t): t is string => typeof t === 'string').slice(0, 12) : []
    const notes = Array.isArray(parsed.notes) ? parsed.notes.filter((n): n is string => typeof n === 'string').slice(0, 6) : []
    const primary = typeof parsed.primaryTarget === 'string' && parsed.primaryTarget !== 'null' ? parsed.primaryTarget : undefined
    return {
      raw,
      primaryTarget: primary ?? heuristic(raw).primaryTarget,
      terms: terms.length ? terms : heuristic(raw).terms,
      notes: [...notes, 'AI-assisted interpretation (local LLM)'],
      ai: true,
    }
  } catch {
    return null
  }
}

/** Pull an explicit or implied date range out of free text: "2014", "2010-2015", "between 2005 and 2012". */
function extractDates(raw: string): { from?: string; to?: string } {
  const range = raw.match(/\b((?:19|20)\d{2})\s*[-–—]\s*((?:19|20)\d{2})\b/)
  if (range) return { from: `${range[1]}-01-01`, to: `${range[2]}-12-31` }
  const between = raw.match(/\b(?:between|from)\s+((?:19|20)\d{2})\s+(?:and|to)\s+((?:19|20)\d{2})\b/i)
  if (between) return { from: `${between[1]}-01-01`, to: `${between[2]}-12-31` }
  const single = raw.match(/\b(?:in|since|during|before|after)?\s*((?:19|20)\d{2})\b/)
  if (single) {
    const y = single[1]
    if (/\bbefore\b/i.test(raw)) return { to: `${y}-12-31` }
    if (/\bafter\b/i.test(raw) || /\bsince\b/i.test(raw)) return { from: `${y}-01-01` }
    return { from: `${y}-01-01`, to: `${y}-12-31` }
  }
  return {}
}

export async function compileQuery(args: SearchArgs): Promise<CompiledQuery> {
  const raw = args.query.trim()
  if (!raw && !args.keywords?.trim()) return { raw, terms: [], notes: ['Empty query'], ai: false }

  const base = await ollamaPolish(raw || (args.keywords ?? ''))
  const heuristicResult = heuristic(raw || (args.keywords ?? ''))
  const compiled: CompiledQuery = base ?? heuristicResult

  // Explicit keyword field merges into terms (deduped, capped).
  if (args.keywords?.trim()) {
    const kw = args.keywords.trim()
    if (!compiled.terms.some((t) => t.toLowerCase() === kw.toLowerCase())) {
      compiled.terms = [...compiled.terms, kw].slice(0, 12)
    }
    compiled.notes.push(`Keywords field: ${kw}`)
  }

  // Dates: explicit fields win, then free-text extraction, then nothing.
  const dates = extractDates(raw)
  compiled.from = args.from || dates.from
  compiled.to = args.to || dates.to
  if (compiled.from || compiled.to) {
    compiled.notes.push(`Date range: ${compiled.from ?? '…'} → ${compiled.to ?? '…'}`)
  }
  if (!raw) compiled.notes.push('No target — metadata/keyword search only')

  return compiled
}
