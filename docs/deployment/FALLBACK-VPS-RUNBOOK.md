# ShortForge Control-Plane Fallback Runbook (GCP `e2-micro` / RackNerd 2 GB)

**Purpose:** Contingency deployment target if Botkeep capacity (`provisioning: false`, HTTP `503`) remains unavailable after the 24-hour retry window.  
**Architecture:** Off-box `linux-x64` Node 22 `.next/standalone` build (`~142 MB`) + `CAS_DRIVER=s3` (Backblaze B2 `botkeep-storage`, prefix `cas/`) so control-plane disk and egress remain minimal.  
**Gate:** Do not execute until a human provisions the target VM (`Ubuntu 24.04 LTS x86_64`, Node `22.x`, public IP + DNS A record).

---

## 1. Off-Box Build (`linux-x64`, Node 22)

Run on an `x86_64` Linux build host (e.g., `box1` or CI runner):

```bash
cd /data/workspace/ShortForge/apps/web
npm ci
npm run build
# Package standalone + static + public (~142 MB)
mkdir -p /tmp/sf-dist
cp -a .next/standalone/. /tmp/sf-dist/
mkdir -p /tmp/sf-dist/.next
cp -a .next/static /tmp/sf-dist/.next/static
cp -a public /tmp/sf-dist/public
tar -czf /tmp/shortforge-standalone.tar.gz -C /tmp/sf-dist .
```

Verify `better-sqlite3` native binding inside the package:

```bash
NODE_PATH=/tmp/sf-dist/node_modules node -e 'const D=require("better-sqlite3"); const db=new D(":memory:"); db.exec("SELECT 1"); console.log("SQLITE_OK");'
```

---

## 2. Target Host Bootstrap (`GCP e2-micro` \$0 / `RackNerd 2 GB` \$36/yr)

1. Install Node.js `22.x` and `caddy` (`apt-get install -y caddy`).
2. Create service user and directories:
   ```bash
   sudo useradd -r -m -s /bin/bash shortforge
   sudo mkdir -p /opt/shortforge /var/lib/shortforge
   sudo chown -R shortforge:shortforge /opt/shortforge /var/lib/shortforge
   ```
3. Upload and extract `/tmp/shortforge-standalone.tar.gz` into `/opt/shortforge`.
4. Provision `/opt/shortforge/.env.production` (`chmod 600`, `chown shortforge:shortforge`) with:
   - `NODE_ENV=production`
   - `PORT=3000`
   - `CAS_DRIVER=s3`
   - `B2_APPLICATION_KEY_ID`, `B2_APPLICATION_KEY`, `B2_BUCKET_NAME=botkeep-storage`, `B2_REGION=eu-central-003`, `B2_ENDPOINT_URL=s3.eu-central-003.backblazeb2.com`
   - `INSTABOX_CONTROL_PLANE_ADMIN_SECRET`, `INSTABOX_WORKER_SECRET*`

---

## 3. Systemd & Caddy HTTPS Reverse Proxy

1. Install `/etc/systemd/system/shortforge-controlplane.service`:
   - `WorkingDirectory=/opt/shortforge`
   - `EnvironmentFile=/opt/shortforge/.env.production`
   - `ExecStart=/usr/bin/node /opt/shortforge/server.js`
   - `Restart=on-failure`, `StartLimitBurst=5`
2. Configure `/etc/caddy/Caddyfile` for automatic TLS:
   ```caddyfile
   cp.yourdomain.com {
       reverse_proxy 127.0.0.1:3000
   }
   ```
3. Enable & start:
   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now shortforge-controlplane caddy
   curl -fsS https://cp.yourdomain.com/api/health
   ```

---

## 4. Repoint Workers, Vercel & Smoke Verification

1. Update `CONTROL_PLANE_URL=https://cp.yourdomain.com` on `box3..box8, box10..box13` (`sf-worker` containers) and confirm `10/10 HEALTHY` heartbeats.
2. Update Vercel rewrite destination in `apps/web/next.config.mjs` (or Vercel env) to `https://cp.yourdomain.com` and deploy Vercel.
3. Run 1 render-only smoke job (`POST https://cp.yourdomain.com/api/rendering/instabox/dispatch`) and confirm `s3://botkeep-storage/cas/...` upload + streaming SHA-256 verification + `TreasuryEconomicPermit` settlement.
4. Keep `box1` warm as fallback until 24h stability is confirmed.
