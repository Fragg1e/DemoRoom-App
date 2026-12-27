# Hosting DemoRoom

For the temporary sample environment and device checklist, see the [real-phone pilot](phone-pilot.md).

Run one DemoRoom app container behind a TLS reverse proxy at the stable public origin. Express serves the Angular build and the API on port 3000. Use a separately managed MongoDB replica set with authentication and TLS in production. Keep one app replica while audio and artwork live on the host.

## Build and start

Run from the repository root with Docker and a replica-set URI reachable from the container. Store the environment file outside the checkout with owner-only permissions. Set `MONGODB_URI`, a persistent, randomly generated `JWT_SECRET` of at least 32 characters, and optionally `JWT_EXPIRES_IN` (defaults to `15m`). Set `REGISTRATION_ENABLED=false` to close account creation. The default allows registration. For an invited pilot, restrict ingress while provisioning accounts, then close registration. Swagger and the OpenAPI JSON are served in development.

Set `SUPPORT_EMAIL` to the monitored address you want published on the Help and reporting page. Configure the mailbox before publishing it. After upgrading to session revocation support, existing users sign in again. Account settings let them change their password, save a one-time recovery code, download account records and end sessions across clients. Password changes, recovery and ending all sessions also disconnect Windows sync.

Configure the [public privacy notice and copyright contact](public-notices.md) before opening registration to the public. The configured notice is linked from the web footer and registration flows.

## Account email

Production requires verified email addresses by default. Configure `PUBLIC_ORIGIN` with the canonical HTTPS origin, `SMTP_FROM` with the verified sender address, and `SMTP_URL` with the provider's submission endpoint. Use `smtps://` for implicit TLS or `smtp://` for required STARTTLS. Encode any reserved characters in credentials and store the URL in the restricted environment file. Set up sender authentication with the mail provider and publish the provider's required DNS records. Verification links use `PUBLIC_ORIGIN` and place the one-time token in the URL fragment. Keep request bodies and auth diagnostics out of proxy, application and tracing logs. [Nodemailer SMTP settings](https://nodemailer.com/smtp)

Run `node scripts/check-account-mail.mjs` from the built backend, or run the same command inside the container. This checks the SMTP connection without sending a message. Before reopening sign-ups, verify delivery to a mailbox you control and exercise registration, resend, expiration, and a password-recovery notification. A user with an existing unverified account signs in with their current password, requests a link on the web login page, and confirms with that password. Verification ends earlier sessions and disconnects earlier Windows sync grants.

Registration links expire after one hour. Accounts created while verification is required remain pending for up to 48 hours and can be canceled by the email recipient before verification. A database expiration index removes abandoned pending signups. Verified accounts and existing accounts awaiting their first verification keep their data.

```sh
docker build -t demoroom .
docker volume create demoroom-uploads
docker volume create demoroom-listening-copies
docker run -d --name demoroom --restart unless-stopped --stop-timeout 60 \
  --env-file /etc/demoroom/app.env \
  -p 127.0.0.1:3000:3000 \
  -v demoroom-uploads:/app/backend/uploads \
  -v demoroom-listening-copies:/app/backend/listening-copies \
  demoroom
```

The image runs as the Node user from `/app/backend`. For bind mounts, create both host directories first and give that user (UID/GID 1000 in the image) read and write access. Keep the two mounts outside any web root. MongoDB holds profile photos, release cover sources and the generated cover images. Reuse the same mounts when replacing the container.

On SIGTERM or SIGINT the app stops accepting new connections, waits for active HTTP requests, and disconnects from MongoDB. Docker waits up to the configured stop timeout before forcing termination. For planned restarts, stop new uploads at the proxy and let active uploads finish first. Set the timeout to fit the host's observed drain time. [Docker stop timeout](https://docs.docker.com/reference/cli/docker/container/run/#stop-timeout)

The image excludes `backend/recordings` and the smoke test generates its own tones. For a migration, inventory records resolved through `recordings/` (including the legacy aliases for `ratchet-crew.mp3`). Copy recordings you are authorized to host into private storage and mount that directory read-only at `/app/backend/recordings` while those references exist. Keep `uploads/` and `recordings/` paths and basenames intact when copying the files.

For local Angular development, start the backend on port 3000 and run `npm start` from `frontend/`. Angular proxies `/api/` requests to Express, so the browser uses the dev server's origin.

## HTTPS and proxy behavior

- Redirect HTTP to the canonical HTTPS origin and configure HSTS at the TLS edge after validating HTTPS. Forward both the SPA and API to the app. Preserve the request method, path, authorization and Range headers. Keep port 3000 private. Set `TRUST_SINGLE_PROXY=true` only when every request reaches Express through one trusted proxy that overwrites `X-Forwarded-For` with the verified client address. With another topology, apply per-client limits at the edge and leave that setting off. [Express proxy guidance](https://expressjs.com/en/5x/guide/behind-proxies/)
- Set proxy connection and request-rate limits, bound concurrent uploads and configure storage quotas and free-space alerts. App-level login and registration counters cover a single process and reset on restart. The app allows four concurrent password operations and four FFmpeg jobs. FFmpeg work has a two-minute deadline. Tune ingress limits in staging with representative recordings.
- Allow at least 55 MiB for the multipart request body at every ingress layer so a 50 MiB MP3 plus form overhead can reach the app. For nginx, use `client_max_body_size 55m`. Allow enough time for the whole upload and FFmpeg processing. [nginx request body limit](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size)
- Preserve API status codes and `Cache-Control` headers. Bypass shared caches for `/api/`, `/s/`, `/join/` and `/sets/`. Keep proxy routing and error handling from rewriting API responses to the Angular shell.
- Configure proxy, CDN, tracing, error reporting and analytics before exposing the origin. Log only the method, status, duration and a fixed route label for link requests. Redact tokens in `/s/<token>`, `/listen/<token>`, `/api/shared/<token>`, `/api/shared/listen/<token>`, `/join/<token>`, `/api/bands/invite-links/<token>`, `/sets/<token>` and `/api/listening-sets/shared/<token>`. Omit raw URLs, query strings, referrers, credentials, request and response bodies. Disable logs that cannot be redacted. Make sample link requests and inspect logs at every layer to confirm the tokens are absent.

## Backup, restore and backfill

1. Freeze writes and wait for in-flight uploads to complete. Take a consistent MongoDB backup and snapshot or archive both private media volumes from that same point in time. Include any private legacy recording mount. Record the app image version and back up configuration and secrets separately in restricted storage. For self-managed MongoDB, use `mongodump` with writes quiesced. [MongoDB backup and restore tools](https://www.mongodb.com/docs/manual/tutorial/backup-and-restore-tools/)
2. Restore the database to an isolated compatible replica set and restore the media into fresh mounts. Preserve hard links, paths, ownership and permissions. Never modify linked originals in place. If using a database dump, use `mongorestore` against the fresh staging database. Validate that each demo's current-version pointer refers to a version of that demo and that the version's original resolves to a readable MP3.
3. Test an authorized cold playback with FFmpeg (libopus) available, then verify seeking, replay and original download. WebM listening copies regenerate on demand. Retain legacy MP3 copies. Keep the recovered database and mounts together when promoting the restore.
4. Keep the previous image and matching database/media recovery point for rollback. Pause writes before a cutover or rollback so there is only one writer. Verify restored playback and downloads before reopening traffic.

## Sample staging check

Use an isolated database, private test volumes and a disposable app container. For this synthetic smoke test, explicitly set `EMAIL_VERIFICATION_REQUIRED=false` and `REGISTRATION_ENABLED=true` on that container. Test real mail delivery separately with verification enabled. On a host with Node.js 22+, FFmpeg and Docker CLI access to the smoke container, run:

```sh
SMOKE_CONTAINER=demoroom-smoke SMOKE_ORIGIN=http://127.0.0.1:3000 node scripts/smoke.mjs
```

The smoke generates two synthetic MP3s and sample accounts, restarts the named container after v2, verifies the shutdown completion log, and checks that the original URL resolves to v2 and that both original files survive. It also checks the SPA deep link and API 404, member removal, favourite fallback, download authorization, listener playback and revocation. Discard the staging database and test volumes afterward.

Before using real recordings, complete the [DemoRoom pilot](superpowers/DemoRoom.md#prove-it-works) with sample audio and consenting listeners on physical phones. Confirm the same link plays v2, approval and removal affect the intended accounts, interrupted v3 leaves v2 available, and revocation disables new playback. Browser and API checks cover application behavior. The physical-device and human pilot checks require separate verification.

## Moderate accounts and recordings

Run these commands from the built backend with `MONGODB_URI` pointing to the intended environment. Verify the record ID and keep a restricted incident record before changing access.

```sh
node scripts/moderate.mjs account suspend ACCOUNT_ID
node scripts/moderate.mjs account restore ACCOUNT_ID
node scripts/moderate.mjs recording withdraw DEMO_ID
node scripts/moderate.mjs recording restore DEMO_ID
node scripts/moderate.mjs deletion list
```

Suspension blocks sign-in, recovery, existing sessions and Windows sync for that account. Existing shares owned by the account require a recording action. Recording withdrawal blocks new delivery through band downloads, listening links, sets and Windows sync. It revokes sharing links and preserves the underlying records and files for review. Restoring a recording makes it available again through the band library. Create new links and grant approvals again if sharing resumes. Previously downloaded files and audio already delivered can persist on recipients' devices. Use a disposable recording to verify the whole reporting and restoration process before accepting real reports.

The deletion queue lists up to 100 pending requests with account IDs and request dates. Pass the last account ID as a final argument to list the next page. Check the queue on your published support schedule and confirm the request is still pending immediately before taking action. Review band ownership, shared content, and retention for backups and logs before erasing records. Account owners can cancel a pending request from their settings.
