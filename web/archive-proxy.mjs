#!/usr/bin/env node
// archive-proxy.mjs — Sentinal estate read-only Wayback proxy.
// Exists because web.archive.org sends no CORS headers, so the browser
// build cannot call CDX/playback directly. This forwards ONLY public
// archive GETs — allowlisted path prefixes, no user data, no state.
// Runs on 127.0.0.1:8790 behind nginx /api/archive/.

import http from 'node:http'
import https from 'node:https'

const UPSTREAM = 'web.archive.org'
const PORT = 8790
const HOST = '127.0.0.1'
// Only these upstream path prefixes are ever proxied.
const ALLOW = [/^\/cdx\//, /^\/web\//]
const MAX_MS = 60_000

const server = http.createServer((req, res) => {
  const u = new URL(req.url, `http://${HOST}`)
  if (req.method !== 'GET' || !ALLOW.some((re) => re.test(u.pathname))) {
    res.writeHead(403, { 'Content-Type': 'text/plain' })
    res.end('forbidden')
    return
  }
  const upstream = https.request(
    {
      host: UPSTREAM,
      path: u.pathname + u.search,
      method: 'GET',
      headers: {
        'User-Agent': 'ArchiveSentinal-Proxy/0.1 (+https://sentinal-systems.uk)',
        Accept: req.headers.accept ?? '*/*',
      },
      timeout: MAX_MS,
    },
    (up) => {
      const headers = {
        'Content-Type': up.headers['content-type'] ?? 'application/octet-stream',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=300',
      }
      const len = up.headers['content-length']
      if (len) headers['Content-Length'] = len
      res.writeHead(up.statusCode ?? 502, headers)
      up.pipe(res)
    },
  )
  upstream.on('timeout', () => { upstream.destroy(); res.writeHead(504); res.end('upstream timeout') })
  upstream.on('error', (e) => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' })
    res.end(`upstream error: ${e.message}`)
  })
  upstream.end()
})

server.listen(PORT, HOST, () => console.log(`archive-proxy on http://${HOST}:${PORT}`))
