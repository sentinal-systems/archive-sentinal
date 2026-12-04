# Archive Sentinal — web build + VPS deploy

Model (same as SentinalHall): **static bundle committed to the repo;
the VPS pulls and serves it read-only.** No build on the VPS, no
reach-back, no user data touches the server.

## What runs where

```
VPS (Debian 12)                        VISITOR BROWSER
─────────────────                      ────────────────
/opt/archive-sentinel                  full app in-tab:
  web/dist-archive-web/  ──nginx──►    providers fan out direct to
  (git pull, live-read)                archive.org / commoncrawl /
                                       youtube oembed (all CORS-ok)
archive-proxy.mjs :8790 ──nginx──►     Wayback CDX + playback via
  /api/archive/* → web.archive.org     /api/archive/* (no CORS upstream)
```

- Wayback is the only proxied provider — it sends no CORS headers.
  The proxy allowlists `/cdx/` and `/web/` GETs only; it is a read-only
  passthrough for public archive content.
- Cases/history/theme live in the visitor's localStorage. The in-memory
  search cache is per-session. Nothing is stored server-side.
- Snapshot diff runs entirely in the browser (fetch + LCS).
- YouTube alias resolution degrades on web (youtube.com page fetch has
  no CORS) — searches still work, aliases just don't expand.

## Build

```bash
npm run build:web   # → web/dist-archive-web/ (index.html + assets)
```

## VPS setup (one-time)

```bash
# repo checkout — pulls from the estate bare remote
git clone /opt/archive-sentinel-remote.git /opt/archive-sentinel

# proxy service
cp /opt/archive-sentinel/web/archive-proxy.service /etc/systemd/system/
systemctl enable --now archive-proxy

# nginx (sentinal-systems site) — add inside the 443 server block:
#   location ^~ /archive/ { alias /opt/archive-sentinel/web/dist-archive-web/; }
#   location ^~ /api/archive/ { proxy_pass http://127.0.0.1:8790/; }
nginx -t && systemctl reload nginx

# auto-deploy: VPS pulls repo, bundle is read live
crontab -e
*/5 * * * * git -C /opt/archive-sentinel pull --ff-only --quiet
```

## Verify

    curl -sI https://sentinal-systems.uk/archive/ | head -1
    curl -s "https://sentinal-systems.uk/api/archive/cdx/search/cdx?url=example.com&output=json&limit=1" | head -c 200
