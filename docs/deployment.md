# Deployment

## Configuration

Run `python3 scripts/init.py` from the intended deployment directory; it never overwrites an existing `.env`. Set canonical HTTPS origins (without a trailing slash), host IDs and optional loopback ports in `.env`. Keep credentials and the SQLite volume private. The host ID command uses the public key field from the Orca runtime identity file; copy only the ID, not the file.

For an existing Caddy installation on the Docker host:

```caddyfile
auth.example.com {
    reverse_proxy 127.0.0.1:18970
}
relay.example.com {
    reverse_proxy 127.0.0.1:18971
}
```

If your proxy is itself a container, use the appropriate host gateway or private Docker network. Do not publish Relay's internal port. Keep the exact public origins consistent with the persisted Relay cell origin and Auth issuer.

Set `ORCA_CLOUD_API_URL=https://auth.example.com`, `ORCA_RELAY_URL=https://relay.example.com` and `ORCA_CLOUD_CLIENT_ID=orca-desktop` in the desktop environment. Restart the desktop app to pick up changes.

## Enrollment

The desktop host allowlist is enforced in both modes. Default enrollment is closed. In a controlled maintenance window, set `AUTH_ENROLLMENT_UNTIL` to a short future RFC3339 timestamp and run `docker compose up -d --wait auth guard`. Sign in with the generated password and pair intended mobile devices. Remove the deadline immediately after enrollment and apply the same command; if left in place, it expires automatically. Existing invitations can live for ten minutes. Verify paired devices and wait out old invitations before public exposure.

## Updates

Keep `.env` and the existing named data volume. Set `IMAGE_TAG` to one matching tag for all three images, then run:

```sh
docker compose pull
docker compose up -d --wait
```

Back up the configuration and database before upgrading. Do not use `docker compose down -v` on production data. Restore the prior image tag if necessary, using a compatible backup if the upstream database schema changed.

## Local builds

Run `python3 scripts/build.py` in the source checkout, then configure `IMAGE_PREFIX=orca-relay-next` and `IMAGE_TAG=local` in your deployment directory. These local tags are not GHCR packages. The CI workflow builds both architectures and publishes the matching set after tests pass.
