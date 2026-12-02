import { join } from 'path'

/**
 * Runtime data-dir seam. Electron main sets this to app.getPath('userData');
 * tests/headless runs fall back to ARCHIVE_SENTINEL_DATA or ./.archive-sentinel-data.
 * Services must never import electron directly.
 */
let dataDir: string | null = null

export function setDataDir(dir: string | null): void {
  dataDir = dir
}

export function getDataDir(): string {
  return dataDir ?? process.env.ARCHIVE_SENTINEL_DATA ?? join(process.cwd(), '.archive-sentinel-data')
}
