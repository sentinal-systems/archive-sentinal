import { contextBridge, ipcRenderer } from 'electron'
import type { CaseEntry, SearchArgs, SearchResult } from '@shared/types'

const api = {
  search: (args: SearchArgs): Promise<SearchResult> =>
    ipcRenderer.invoke('archive:search', args),
  providers: (): Promise<{ id: string; name: string }[]> =>
    ipcRenderer.invoke('archive:providers'),
  openExternal: (url: string): Promise<void> =>
    ipcRenderer.invoke('shell:open-external', url),
  cases: (): Promise<CaseEntry[]> => ipcRenderer.invoke('archive:cases'),
  saveCase: (name: string, args: SearchArgs, note?: string): Promise<CaseEntry[]> =>
    ipcRenderer.invoke('archive:cases:save', name, args, note),
  deleteCase: (id: string): Promise<CaseEntry[]> =>
    ipcRenderer.invoke('archive:cases:delete', id),
  diff: (urlA: string, urlB: string) =>
    ipcRenderer.invoke('archive:diff', urlA, urlB) as Promise<{
      ok: boolean; error?: string; added: string[]; removed: string[]
      unchanged: number; truncated: boolean
    }>,
}

contextBridge.exposeInMainWorld('archiveApi', api)
export type ArchiveApi = typeof api
