# Relay Guard

One static Go binary (gorilla/websocket), non-root scratch image. Only the desktop control WebSocket is inspected; ordinary device/data connections are standard reverse-proxy tunnels. Official Relay source, credentials, proofs, and SQLite remain upstream-owned.

The shared RFC3339 enrollment deadline maps to `ENROLLMENT_UNTIL` in Guard. Missing or expired means locked. Deadline is checked per control message, including on already-open sockets. Locked mode denies `invite-create` and `device-credential-install`; handshake/proof, auth refresh, status, resume and revoke pass. Unknown commands and unlisted public routes fail closed in all modes. The host allowlist is enforced separately by Auth. An enrollment lock does not revoke existing credentials.

`python3 scripts/build.py` from the project root builds the images; `go test -race ./...` and `go vet ./...` for regression. Review the upstream public routes and control-message contract before updating. No independent configuration or persistent storage.
