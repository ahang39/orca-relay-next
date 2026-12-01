# Deployment and operations

English | [简体中文](deployment.zh-CN.md)

## Deploy from GitHub Container Registry

Use the [quick start](../README.md#quick-start). `docker compose pull` downloads the public Auth, Relay and Guard images for your architecture; no registry login or local build is required. Keep the same image tag for all three services. Download the [Docker ZIP](https://github.com/ahang39/orca-relay-next/releases/latest/download/orca-relay-next-docker.zip), or use the canonical [docker/](../docker/) directory in a checkout. After initialization only `compose.yaml` and the private `.env` are required at runtime. Release ZIPs pin the tested matching image tag.

| Configuration | Meaning |
|---|---|
| `IMAGE_PREFIX` | `ghcr.io/ahang39/orca-relay-next` |
| `IMAGE_TAG` | `latest` or a matching published build tag |
| `AUTH_ORIGIN`, `RELAY_ORIGIN` | Your two canonical HTTPS origins, without trailing slashes |
| `AUTH_PASSWORD` | Generated desktop login password |
| `AUTH_ALLOWED_RELAY_HOSTS` | Comma-separated approved desktop public-key IDs |
| `AUTH_ENROLLMENT_UNTIL` | Empty or expired: closed; future RFC3339 timestamp: temporary enrollment |
| `AUTH_SIGNING_KEY`, `ASSIGNMENT_SIGNING_KEY` | Generated server signing material; keep private and persistent |
| `AUTH_PORT`, `RELAY_PORT` | Loopback host ports, default 18970 and 18971 |

Run `python3 init.py` in the extracted deployment directory (or `docker/`) with `.env.example` next to it. It will never overwrite an existing `.env`. Keep the generated password and signing keys private. To view the password in your own server terminal, run `grep '^AUTH_PASSWORD=' .env`; do not paste the output into issue reports or chats.

## Reverse proxy

Example for Caddy running on the Docker host (replace both domains):

```caddyfile
auth.example.com {
    reverse_proxy 127.0.0.1:18970
}
relay.example.com {
    reverse_proxy 127.0.0.1:18971
}
```

Ensure DNS, trusted HTTPS certificates and WebSocket upgrades work. For a proxy in a container, use the appropriate host gateway or private Docker network. Never publish the official Relay service directly: that bypasses Guard. Preserve the exact public origins, including any non-default HTTPS port, across restarts. The Relay cell origin and Auth issuer must remain consistent with stored data.

```sh
curl -fsS https://auth.example.com/health
curl -fsS https://relay.example.com/health
docker compose ps
```

## Desktop configuration

### macOS

Run these commands before opening Orca. Replace example origins with your own. Fully quit Orca first (not just close its window).

```sh
launchctl setenv ORCA_CLOUD_API_URL https://auth.example.com
launchctl setenv ORCA_RELAY_URL https://relay.example.com
launchctl setenv ORCA_CLOUD_CLIENT_ID orca-desktop
open -a Orca
```

`launchctl setenv` applies to the current login session; repeat after logout/reboot, or use your own LaunchAgent for persistence.

### Windows (PowerShell)

Fully exit Orca before setting the user environment. No administrator privileges are needed for these user-level settings.

```powershell
[Environment]::SetEnvironmentVariable('ORCA_CLOUD_API_URL', 'https://auth.example.com', 'User')
[Environment]::SetEnvironmentVariable('ORCA_RELAY_URL', 'https://relay.example.com', 'User')
[Environment]::SetEnvironmentVariable('ORCA_CLOUD_CLIENT_ID', 'orca-desktop', 'User')
```

Sign out of Windows and sign back in so newly started GUI applications inherit the variables, then open Orca normally. Existing processes may retain old values.

### Register approved desktop IDs

Orca stores `orca-e2ee-keypair.json` in the relevant runtime/profile user-data directory. Start the desktop app and enable its mobile connection functionality if necessary. Locate the active profile's file; installations and multiple profiles may use different paths. These commands search filenames only:

macOS:

```sh
find "$HOME/Library/Application Support" -name orca-e2ee-keypair.json -print 2>/dev/null
```

Windows (PowerShell):

```powershell
Get-ChildItem -Path $env:APPDATA -Filter orca-e2ee-keypair.json -File -Recurse -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName
```

On that desktop, with Python 3 and [init.py](../docker/init.py) available, run the following (replace the file path; use `py -3` instead of `python3` on Windows if appropriate):

```sh
python3 init.py host-id "/path/to/orca-e2ee-keypair.json"
```

Copy only the resulting 16-character ID, not the file. Set `AUTH_ALLOWED_RELAY_HOSTS` on the server to the comma-separated IDs of your approved desktops. If the key is missing, check the active profile and mobile connection settings before proceeding; do not invent an ID or regenerate an existing key. Host allowlisting is checked in both enrollment modes. Apply changes to Auth using `docker compose up -d --no-deps --wait auth`.

## Enrollment lock (Turtle mode)

| Mode | Configuration | Behavior |
|---|---|---|
| Locked (default) | `AUTH_ENROLLMENT_UNTIL=` or an expired deadline | New sign-in, invitations and device credential installation denied; existing authorized devices may reconnect/renew |
| Maintenance window | A future RFC3339 timestamp | Password login and new pairing enabled temporarily; the host allowlist still applies |

**Open a one-hour window**: generate the deadline with Python:

```sh
python3 -c 'from datetime import datetime, timezone, timedelta; print((datetime.now(timezone.utc)+timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ"))'
```

Set `AUTH_ENROLLMENT_UNTIL` in `.env` to the printed timestamp and apply both services together:

```sh
docker compose up -d --no-deps --wait auth guard
```

Sign in on each approved desktop using the generated password, then use Orca's mobile pairing flow to scan the QR code and connect. Test each intended mobile connection.

**Close the window**: set `AUTH_ENROLLMENT_UNTIL=` in `.env` and run the same command. Do not log out of a working desktop just to test the lock; fresh sign-in is intentionally denied. Guard restarts may briefly interrupt active connections. The deadline is enforced automatically if you leave it in place. Verify existing devices and wait out any outstanding invitations (up to ten minutes).

```sh
curl -i https://auth.example.com/v1/desktop/auth/authorize
# Expected locked response: HTTP 403, {"error":"enrollment_locked"}
docker compose logs --tail=20 guard
# A Guard freshly started with an empty deadline logs enrollment locked=true.
curl -fsS https://relay.example.com/health
```

Confirm that paired devices reconnect. An empty deadline is persistent across restarts. Closing enrollment does not revoke existing tokens or devices; use Orca's device revocation mechanism for lost devices. See [SECURITY.md](../SECURITY.md) for threat-model limitations.

## Upgrades and rollback

Preserve `.env` and the named SQLite data volume. Back them up before upgrading. Use a consistent published build tag from [Actions](https://github.com/ahang39/orca-relay-next/actions) for all components when reproducibility matters; the rolling `latest` tags are promoted sequentially. Set `IMAGE_TAG` to the new matching build tag (or `latest` to follow rolling releases), update `compose.yaml` from the new bundle if it changed, then run:

```sh
docker compose pull
docker compose up -d --wait
docker compose ps
```

Check public health, lock state and an existing mobile connection after the upgrade. To roll back, set the previous matching build tag and apply the same commands. Restore a compatible database backup if an upstream schema migration requires it. Never use `docker compose down -v` on production data.

## Troubleshooting

| Symptom | What to check |
|---|---|
| `enrollment_locked` (403) | Expected in locked mode. For intentional new login, open a short maintenance window and apply Auth and Guard. |
| `local_enrollment_locked` | New pairing is denied by Guard. Check the deadline and whether both services were updated. |
| `host_not_allowed` (403) | Recalculate the active desktop profile's ID locally, verify the intended host, update the allowlist and recreate Auth. |
| Incorrect password | Read the existing server `.env` entry; do not rerun initialization or change signing keys. |
| Clicking Authorize appears to do nothing | Use a current image, start a fresh sign-in from Orca, and check the browser's loopback callback. The browser must run on the same desktop as Orca, and the local callback must be reachable. |
| QR pairing or reconnect fails | Check both public `/health` endpoints, TLS certificates, exact origins, reverse proxy WebSocket support, client environment and `docker compose logs --tail=100`. Confirm the host and device remain authorized. |
| `docker compose pull` fails | Check the public GHCR package/tag, DNS and network access. Use the same available tag for all three images. |

When filing an issue, include the Orca version, OS, image tag, relevant redacted errors and reproducible steps. Never include `.env`, passwords, tokens, QR codes, keypair files or the database.

## Local development

Run `python3 scripts/build.py` in the checkout, then enter `docker/`, initialize the configuration if needed, and set `IMAGE_PREFIX=orca-relay-next` and `IMAGE_TAG=local`. These are local development tags, not GHCR packages. See [development tests](../README.md#development).
