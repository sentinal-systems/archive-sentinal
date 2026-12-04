# Archive Sentinal — VPS Staging & Deploy Runbook

Full procedure for taking the **sealed** v0.1.0 release live on the estate
VPS (`217.160.156.197`, Debian 12). Follows seal-first doctrine: nothing
public consumes a build until `VERIFY.ps1` passes and hashes are recorded.

Surfaces:

| Surface | URL | Served from |
|---|---|---|
| Product page + downloads | `https://sentinal-systems.uk/product-5` | `/var/www/sentinal-systems/dist` (website repo build) |
| Web-served app | `https://sentinal-systems.uk/archive/` | `/opt/archive-sentinel/web/dist-archive-web/` via nginx |
| Wayback proxy | `https://sentinal-systems.uk/api/archive/` | `archive-proxy.service` → `127.0.0.1:8790` |
| GitHub release | `github.com/sentinal-systems/archive-sentinal/releases/tag/v0.1.0` | release assets |

---

## 0. Preconditions (local, Windows workstation)

```powershell
cd C:\Users\htsou\CascadeProjects\archive-sentinel

# 1. Seal must verify — do not proceed on FAIL
powershell -File release\v0.1.0\payload\VERIFY.ps1

# 2. Website must be freshly built with sealed checksums in content.ts
cd "D:\Home Projects\Sentinal-Systems-website\visentrix-app"
npm run build          # produces dist/ — 12 prerendered routes incl /product-5
ls dist\downloads\     # must contain both Archive-Sentinal-*.exe
```

Expected sealed sizes (cross-check against `release\v0.1.0\payload\MANIFEST.sha256`):

- `Archive-Sentinal-Setup-0.1.0.exe` — 121,232,830 bytes
- `Archive-Sentinal-0.1.0-portable.exe` — 110,027,508 bytes

---

## 1. GitHub Release assets

Sealed exes must be the release assets (unsealed builds must never be
downloadable). Done 2026-12-05 via API; to repeat or verify:

```bash
TOKEN=$(printf "protocol=https\nhost=github.com\n\n" | git credential fill | grep '^password=' | cut -d= -f2)

# List assets — sizes must match MANIFEST.sha256 payload sizes
curl -s -H "Authorization: Bearer $TOKEN" \
  https://api.github.com/repos/sentinal-systems/archive-sentinal/releases/tags/v0.1.0

# Replace an asset: DELETE /repos/.../releases/assets/{id}
# then POST binary to https://uploads.github.com/repos/.../releases/{release_id}/assets?name=<filename>
```

Verify downloads: fetch each asset, `Get-FileHash -Algorithm SHA256`,
compare against `MANIFEST.sha256`.

---

## 2. Website deploy (product page + downloads)

The website docroot is `/var/www/sentinal-systems/dist`. Deploy the whole
`dist/` tree (includes prerendered `/product-5`, sitemap, `llms.txt`,
and `downloads/` with the sealed exes).

```bash
# On workstation — from visentrix-app/
# Take a rollback copy on the VPS FIRST:
ssh root@217.160.156.197 "cp -a /var/www/sentinal-systems/dist /var/www/sentinal-systems/dist.bak-$(date +%Y%m%d)"

# Upload (rsync preferred; scp -r works)
rsync -az --delete dist/ root@217.160.156.197:/var/www/sentinal-systems/dist/
```

`--delete` is safe: that docroot contains only the website build.

Verify:

```bash
curl -sI https://sentinal-systems.uk/product-5          # 200
curl -s https://sentinal-systems.uk/product-5 | grep -o '<title>[^<]*'   # prerendered HTML, not blank SPA
ssh root@217.160.156.197 "cd /var/www/sentinal-systems/dist/downloads && sha256sum Archive-Sentinal-*.exe"
# hashes must equal MANIFEST.sha256 entries
```

---

## 3. Web-served app (`/archive/`)

### Current state (2026-12-05)

The unsealed web build was pulled from nginx after the doctrine violation
was caught. `/etc/nginx/sites-enabled/sentinal-systems` currently has:

```nginx
# /archive/ web app removed 2026-12-05 pending sealed deploy — explicit 404 so SPA fallback does not mask it
location ^~ /archive/ { return 404; }
location ^~ /api/archive/ { return 404; }
```

Pre-removal config backup: `/root/sentinal-systems.nginx.bak-archive-removal`
(on the VPS, outside `sites-enabled` so nginx ignores it).

### Restore procedure (when cleared to go live)

The web bundle is committed at `web/dist-archive-web/` in this repo and is
byte-identical to the sealed payload's `web/` copy. The VPS
`archive-sentinel-deploy.timer` (every 5 min) already keeps
`/opt/archive-sentinel` current — no manual file copy needed.

On the VPS, replace the two 404 stub lines with:

```nginx
    # --- Archive Sentinal web app (static bundle, repo-pulled) ---
    location ^~ /archive/ {
        alias /opt/archive-sentinel/web/dist-archive-web/;
        index index.html;
        try_files $uri $uri/ /archive/index.html;
        add_header X-Content-Type-Options "nosniff" always;
        add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    }

    # Wayback read-only proxy for the web build (CDX sends no CORS)
    location ^~ /api/archive/ {
        proxy_pass http://127.0.0.1:8790/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 75s;
    }
```

Then:

```bash
nginx -t && systemctl reload nginx
systemctl is-active archive-proxy.service   # must be 'active'
systemctl is-enabled archive-proxy.service  # must be 'enabled' (survives reboot)
```

Verify:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://sentinal-systems.uk/archive/          # 200
# NOTE: proxy is allowlist-strict — bare /api/archive/cdx?... returns 403 by design.
# Correct probe path includes /search/cdx:
curl -s 'https://sentinal-systems.uk/api/archive/cdx/search/cdx?url=example.com&output=json&limit=1' | head -c 200   # JSON rows
```

Then load `/archive/` in a browser, run a search, confirm Wayback events
appear (proves the proxy path end-to-end).

---

## 4. Post-deploy verification checklist

- [ ] `VERIFY.ps1` PASS locally before any of the above
- [ ] GitHub release assets = sealed sizes/hashes
- [ ] `/product-5` prerendered and linked from TabBar
- [ ] `downloads/` exe hashes match `MANIFEST.sha256`
- [ ] `/archive/` serves app; a live search returns events
- [ ] `/api/archive/` proxy returns CDX JSON
- [ ] `archive-proxy.service` enabled for reboot persistence
- [ ] Website `llms.txt` / sitemap include `/product-5` (auto via build)

## 5. Rollback

- **Website:** `rsync -az --delete /var/www/sentinal-systems/dist.bak-<date>/ /var/www/sentinal-systems/dist/`
  (or restore the timestamped `dist.bak-*` dir taken in step 2)
- **nginx:** copy `/root/sentinal-systems.nginx.bak-archive-removal` back over
  `sites-enabled/sentinal-systems`, `nginx -t && systemctl reload nginx`
  — note this restores the *unsealed* app, so prefer re-adding the 404 stubs
  instead of rolling back to it
- **GitHub:** re-upload prior assets only as a last resort; the unsealed
  build should never be re-published

## 6. Known honest limitations (web build)

- In-memory cache only (no disk cache like desktop)
- YouTube alias resolution unavailable (youtube.com page fetch has no CORS)
- LLM query compiler falls back to heuristic cross-origin
- Web bundle is minified but **not** obfuscated — it is public-facing
  static JS by nature; integrity is covered by `MANIFEST.sha256` in the
  sealed payload, not by source hiding
