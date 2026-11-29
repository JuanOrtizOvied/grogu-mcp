# Deploying grogu-mcp to production

Architecture: the app runs on a **host** (Linux box / EC2 / VM) and a **named cloudflared tunnel**
exposes it at a **stable HTTPS URL**. Environment variables live **on the host** (a systemd
`EnvironmentFile`). No AWS. No Cloudflare-managed env.

Why a *named* tunnel: the ephemeral `trycloudflare` quick tunnel gives a new URL on every restart, which
breaks Auth0 — the API audience is bound to `PUBLIC_URL`. A named tunnel gives a fixed hostname on a
Cloudflare zone you own.

## Prerequisites
- A domain on **Cloudflare** (a zone), e.g. `yourdomain.com`. You'll use a subdomain like
  `grogu.yourdomain.com`.
- A Linux host with Node 20+ and `cloudflared` installed.
- Network reachability from the host to the three Postgres databases.

---

## 1. Build and place the app
On the host (or build elsewhere and copy `dist/`, `package.json`, `package-lock.json`, `node_modules/`):

```bash
git clone <repo> /opt/grogu-mcp && cd /opt/grogu-mcp
npm ci
npm run build          # compiles to dist/ and copies panel.html + plantilla.xlsx
sudo useradd --system --no-create-home grogu   # service user (once)
sudo chown -R grogu:grogu /opt/grogu-mcp
```

## 2. Environment file (secrets live here, on the host)
Create `/etc/grogu-mcp/grogu.env` (root-owned, `chmod 600`). This is the production equivalent of `.env`:

```ini
# Databases
DATABASE_URL=postgres://USER:PASSWORD@HOST:5432/boba_fett
GROGU_DATABASE_URL=postgres://USER:PASSWORD@HOST:5432/grogu
WAN_KENOBI_DATABASE_URL=postgres://USER:PASSWORD@HOST:5432/wan_kenobi

# OpenAI (embeddings for consultar_canon)
OPENAI_API_KEY=sk-REPLACE_ME

# Auth0 (this server is an OAuth resource server).
# AUTH0_AUDIENCE MUST equal ${PUBLIC_URL}/mcp and match the Auth0 API identifier.
AUTH0_ISSUER=https://YOUR_TENANT.us.auth0.com/
AUTH0_AUDIENCE=https://grogu.yourdomain.com/mcp

# Server / public URL
PORT=3000
AUTH_ENABLED=true
PUBLIC_URL=https://grogu.yourdomain.com
```

```bash
sudo mkdir -p /etc/grogu-mcp
sudo install -o root -g root -m 600 /dev/stdin /etc/grogu-mcp/grogu.env   # then paste, or edit the file
```

## 3. Create the named cloudflared tunnel
Run as the user that will own the tunnel (these commands hit YOUR Cloudflare account):

```bash
cloudflared tunnel login                                  # pick your zone in the browser
cloudflared tunnel create grogu-mcp                       # prints <TUNNEL_ID>, writes ~/.cloudflared/<TUNNEL_ID>.json
cloudflared tunnel route dns grogu-mcp grogu.yourdomain.com
```

Move the config + credentials into place:

```bash
sudo mkdir -p /etc/cloudflared
sudo cp deploy/cloudflared/config.yml /etc/cloudflared/config.yml
sudo cp ~/.cloudflared/<TUNNEL_ID>.json /etc/cloudflared/<TUNNEL_ID>.json
sudo sed -i "s/<TUNNEL_ID>/<TUNNEL_ID>/; s/grogu.YOURDOMAIN.com/grogu.yourdomain.com/" /etc/cloudflared/config.yml
```

Edit `/etc/cloudflared/config.yml` and confirm `tunnel:`, `credentials-file:` and the `hostname:` are correct
(see `deploy/cloudflared/config.yml` in this repo for the template).

## 4. Run both as services
```bash
sudo cp deploy/systemd/grogu-mcp.service        /etc/systemd/system/
sudo cp deploy/systemd/grogu-cloudflared.service /etc/systemd/system/
sudo useradd --system --no-create-home cloudflared 2>/dev/null || true
sudo chown -R cloudflared:cloudflared /etc/cloudflared
sudo systemctl daemon-reload
sudo systemctl enable --now grogu-mcp
sudo systemctl enable --now grogu-cloudflared
```

Check:
```bash
systemctl status grogu-mcp grogu-cloudflared
curl -s -X GET https://grogu.yourdomain.com/mcp   # expect 405 Method not allowed (server is up)
```

> Alternative to the tunnel unit: after placing `/etc/cloudflared/config.yml`, `sudo cloudflared service install`
> installs its own systemd service that reads the same config.

## 5. Point Auth0 at the stable URL
In the Auth0 dashboard, the **API identifier (audience)** must equal `https://grogu.yourdomain.com/mcp`
(exactly `AUTH0_AUDIENCE`). If you previously used an ephemeral tunnel URL, update it once here; with a
stable hostname you never touch it again. See the Auth0/DCR recipe in project memory for the full
connector config.

## 6. Connect from Claude
Add a custom MCP connector pointing at `https://grogu.yourdomain.com/mcp`. The OAuth flow (Dynamic Client
Registration) runs against `PUBLIC_URL`; because it's stable, the connector keeps working across restarts.

---

## Validating first from your Mac (optional)
The tunnel steps are identical; you just run the app with `npm start` instead of systemd:
```bash
npm run build
PUBLIC_URL=https://grogu.yourdomain.com AUTH_ENABLED=true PORT=3000 \
  DATABASE_URL=... GROGU_DATABASE_URL=... WAN_KENOBI_DATABASE_URL=... OPENAI_API_KEY=... \
  AUTH0_ISSUER=... AUTH0_AUDIENCE=https://grogu.yourdomain.com/mcp \
  node dist/server.js
# in another shell:
cloudflared tunnel --config /path/to/config.yml run grogu-mcp
```

## Updating a deploy
```bash
cd /opt/grogu-mcp && git pull && npm ci && npm run build
sudo systemctl restart grogu-mcp
```
(The tunnel keeps running; only restart `grogu-cloudflared` if you change the tunnel config.)
