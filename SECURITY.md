# Security policy

This is an unofficial, single-owner deployment. Report suspected security issues privately through GitHub private vulnerability reporting when enabled; do not publish credentials, pairing codes, private keys or database files in issues.

Auth implements password-protected PKCE with single-use authorization codes, bounded requests and a rate limit. A desktop public-key allowlist applies even during enrollment. The official Relay performs host-key proof and verifies device credentials. Guard blocks new invitations and credential installation when enrollment is closed and denies unknown control messages and unlisted public Relay routes. Do not bypass Guard or expose the official Relay directly.

Refresh tokens are stateless and logout does not immediately revoke issued tokens. A signing-key compromise requires rotation and re-enrollment. Old invitations can remain valid for up to ten minutes. Use short enrollment windows, keep the password and private keys secret, and verify enrolled devices. Existing approved endpoint compromise and volumetric denial of service are outside the enrollment boundary.

Use current tested stable images; review upstream protocol changes before upgrading. Source code and images should never include a deployment's `.env`, database or private keys.
