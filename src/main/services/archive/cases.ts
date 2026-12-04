import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'
import { getDataDir } from '../../runtime-paths'
import type { CaseEntry, SearchArgs } from '@shared/types'

/** Investigation cases — saved search definitions an operator can revisit.
 *  Stored as JSON in the data dir; no schema migration needed at this size. */

export type { CaseEntry }

const MAX_CASES = 50

function casesPath(): string {
  return join(getDataDir(), 'cases.json')
}

function read(): CaseEntry[] {
  try {
    const p = casesPath()
    if (!existsSync(p)) return []
    return JSON.parse(readFileSync(p, 'utf8')) as CaseEntry[]
  } catch {
    return []
  }
}

function write(list: CaseEntry[]): void {
  try {
    const p = casesPath()
    const dir = join(getDataDir())
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    writeFileSync(p, JSON.stringify(list, null, 2))
  } catch { /* best-effort */ }
}

export function listCases(): CaseEntry[] {
  return read()
}

export function saveCase(name: string, args: SearchArgs, note?: string): CaseEntry[] {
  const entry: CaseEntry = {
    id: randomUUID().slice(0, 8),
    name: name.trim() || (args.query ?? args.keywords ?? 'untitled'),
    args,
    note,
    createdAt: new Date().toISOString(),
  }
  const list = [entry, ...read().filter((c) => c.name !== entry.name)].slice(0, MAX_CASES)
  write(list)
  return list
}

export function deleteCase(id: string): CaseEntry[] {
  const list = read().filter((c) => c.id !== id)
  write(list)
  return list
}
