import { contextBridge, ipcRenderer } from 'electron'
import type { SearchArgs, SearchResult } from '@shared/types'

const api = {
  search: (args: SearchArgs): Promise<SearchResult> =>
    ipcRenderer.invoke('archive:search', args),
  providers: (): Promise<{ id: string; name: string }[]> =>
    ipcRenderer.invoke('archive:providers'),
  openExternal: (url: string): Promise<void> =>
    ipcRenderer.invoke('shell:open-external', url),
}

contextBridge.exposeInMainWorld('archiveApi', api)
export type ArchiveApi = typeof api
