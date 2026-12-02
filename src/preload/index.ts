import { contextBridge, ipcRenderer } from 'electron'
import type { SearchResult } from '@shared/types'

const api = {
  search: (target: string): Promise<SearchResult> =>
    ipcRenderer.invoke('archive:search', target),
  providers: (): Promise<{ id: string; name: string }[]> =>
    ipcRenderer.invoke('archive:providers'),
}

contextBridge.exposeInMainWorld('archiveApi', api)
export type ArchiveApi = typeof api
