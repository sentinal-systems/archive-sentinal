import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { join } from 'path'
import { setDataDir } from './runtime-paths'
import { searchArchive, listProviders } from './services/archive/aggregate'
import { listCases, saveCase, deleteCase, type CaseEntry } from './services/archive/cases'
import { diffSnapshots, type DiffResult } from './services/archive/diff'
import type { SearchArgs } from '@shared/types'

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    title: 'Archive Sentinal',
    backgroundColor: '#0b0e14',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  setDataDir(app.getPath('userData'))
  ipcMain.handle('archive:search', (_e, args: SearchArgs) => searchArchive(args))
  ipcMain.handle('archive:providers', () => listProviders())
  ipcMain.handle('archive:cases', () => listCases())
  ipcMain.handle('archive:cases:save', (_e, name: string, args: SearchArgs, note?: string) => saveCase(name, args, note))
  ipcMain.handle('archive:cases:delete', (_e, id: string) => deleteCase(id))
  ipcMain.handle('archive:diff', (_e, urlA: string, urlB: string): Promise<DiffResult> => diffSnapshots(urlA, urlB))
  ipcMain.handle('shell:open-external', (_e, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) return shell.openExternal(url)
  })

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
