# Orca Relay Next

English | [简体中文](README.zh-CN.md)

**Secure, self-hosted relay for Orca. Your devices, your infrastructure.**

[![Build](https://github.com/ahang39/orca-relay-next/actions/workflows/release.yml/badge.svg)](https://github.com/ahang39/orca-relay-next/actions/workflows/release.yml)
[![MIT License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Docker](https://img.shields.io/badge/Docker-amd64%20%7C%20arm64-2496ED?logo=docker&logoColor=white)](#quick-start)
[![Upstream](https://img.shields.io/badge/upstream-Orca%20Stable-blue)](https://github.com/stablyai/orca/releases/latest)

Connect your Orca desktop and mobile devices using a relay you control. An independent Auth adapter and a small enrollment Guard wrap the official Relay, with no upstream source patches and no external database.

- **Closed enrollment:** allow only approved desktop keys and freeze new device pairing automatically.
- **Official Stable releases:** follow the latest non-prerelease Orca release, never nightly or RC builds.
- **Docker Compose:** three independent, multi-architecture images, one SQLite volume.
- **No upstream patches:** upgrade the Relay independently of the security layer.

## Quick start

**No compilation or GitHub login required.** Public GHCR images support Linux `amd64` and `arm64`. You need Docker Compose v2, Python 3 and OpenSSL for initialization, and two HTTPS origins served by a reverse proxy.

### 1. Initialize

```sh
git clone https://github.com/ahang39/orca-relay-next.git
cd orca-relay-next
python3 scripts/init.py
```

Edit `.env`: set `AUTH_ORIGIN`, `RELAY_ORIGIN` and `AUTH_ALLOWED_RELAY_HOSTS` (comma-separated approved desktop IDs). To obtain an ID, start Orca on that desktop, locate the active profile's `orca-e2ee-keypair.json`, then run `python3 scripts/init.py host-id /path/to/orca-e2ee-keypair.json` locally. Copy only the resulting ID to the server, never the keypair. The generated login password is the `AUTH_PASSWORD` entry in `.env`.

### 2. Pull and start

```sh
docker compose pull
docker compose up -d --wait
```

Configure HTTPS reverse proxy routes for Auth (`127.0.0.1:18970`) and Guard (`127.0.0.1:18971`), then configure the desktop's cloud and relay environment variables. Follow the [deployment guide](docs/deployment.md#desktop-configuration) for copyable macOS and Windows commands, including locating the host key. The official Relay remains internal.

### 3. Pair, then lock

Enrollment is **closed by default**. To pair, generate a deadline one hour in the future:

```sh
python3 -c 'from datetime import datetime, timezone, timedelta; print((datetime.now(timezone.utc)+timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ"))'
```

Put the result in `AUTH_ENROLLMENT_UNTIL` in `.env`, then apply it:

```sh
docker compose up -d --no-deps --wait auth guard
```

Sign in to Orca with `AUTH_PASSWORD`, pair your intended mobile devices, and confirm they connect. **Enable the enrollment lock (Turtle mode)** by clearing `AUTH_ENROLLMENT_UNTIL=` in `.env` and running the same Compose command. Existing devices can reconnect and renew; new sign-in, invitations and device credential installation are denied. The window also closes automatically at its deadline. Restarting Guard briefly interrupts connections; check that your paired devices reconnect.

Verify the lock using your own Auth origin:

```sh
curl -i https://auth.example.com/v1/desktop/auth/authorize
# HTTP 403, {"error":"enrollment_locked"}
```

See [operations and troubleshooting](docs/deployment.md#enrollment-lock-turtle-mode) for verification, upgrades, and common errors. Never expose the internal Relay directly.

## Architecture

```mermaid
flowchart TD
    D[Orca Desktop] --> P[HTTPS reverse proxy]
    M[Orca Mobile] --> P
    P --> A[Auth / approved host keys]
    P --> G[Guard / enrollment policy]
    G --> R[Official Orca Relay]
    R --> S[(SQLite)]
    R -. JWKS .-> A
```

Auth and Guard share one expiration-based enrollment policy. The official Relay alone handles host proof, device credentials and encrypted transport. Only Auth and Guard have loopback host ports; Relay is reachable inside the Compose network.

## Images and releases

The release workflow resolves GitHub's latest official stable release and freezes its commit for the entire run. It verifies source blobs, runs Auth/Guard tests and a real upstream Relay integration test, then builds all three images for Linux AMD64 and ARM64. The published image names are:

| Component | Image |
|---|---|
| Auth | `ghcr.io/ahang39/orca-relay-next/auth` |
| Relay | `ghcr.io/ahang39/orca-relay-next/relay` |
| Guard | `ghcr.io/ahang39/orca-relay-next/guard` |

All three share matching tags. `latest` follows the successful stable build; prefer the exact `orca-vX.Y.Z-<source revision>-r<run ID>-<attempt>` tag for reproducible deployments. Project release tags (`v*`) can publish fixed project versions. Check [Actions](https://github.com/ahang39/orca-relay-next/actions) and [Packages](https://github.com/ahang39?tab=packages) for available builds. Use the same immutable image tag for all components; the three `latest` tags are promoted sequentially, not transactionally.

## Security and limitations

Read [SECURITY.md](SECURITY.md) for the threat model. This is a single-owner service, not a multi-tenant authentication platform. Existing stateless refresh credentials are not revoked by logout. Enrollment locks do not defend against compromised trusted endpoints or volumetric denial of service.

## Development

```sh
node --test auth/auth.test.mjs
go -C guard test -race ./...
go -C guard vet ./...
python3 scripts/build.py
python3 tests/test_integration.py
```

`relay/upstream.json` is the reproducible local stable snapshot. `python3 relay/fetch.py --latest` refreshes it. CI always resolves a fresh official Stable snapshot. The test runner uses temporary secrets, ports and its own SQLite volume and cleans them up. Actual desktop/mobile pairing should be validated when the upstream protocol changes.

## License

MIT. Unofficial community project, not affiliated with Orca or Stably. The upstream [Orca](https://github.com/stablyai/orca) MIT and Gorilla WebSocket BSD license notices are included in [LICENSES](LICENSES/). The upstream Dockerfile is used as provided, with a final distribution stage adding its license notice.
