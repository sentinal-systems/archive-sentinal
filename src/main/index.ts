import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'path'
import { setDataDir } from './runtime-paths'
import { searchArchive, listProviders } from './services/archive/aggregate'

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    title: 'Archive Sentinel',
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
  ipcMain.handle('archive:search', (_e, target: string) => searchArchive(target))
  ipcMain.handle('archive:providers', () => listProviders())

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
