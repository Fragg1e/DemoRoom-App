# Hosting DemoRoom

For the temporary sample environment and device checklist, see the [real-phone pilot](phone-pilot.md).

Run one DemoRoom app container behind a TLS reverse proxy at the stable public origin. Express serves the Angular build and the API on port 3000. Use a separately managed MongoDB replica set with authentication and TLS in production. Keep one app replica while audio and artwork live on the host.

## Build and start

Run from the repository root with Docker and a replica-set URI reachable from the container. Store the environment file outside the checkout with owner-only permissions. Set `MONGODB_URI`, a persistent `JWT_SECRET` of at least 32 characters, and optionally `JWT_EXPIRES_IN` (defaults to `15m`).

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

The image excludes the MP3s under `backend/recordings`. The repository does not establish their redistribution rights. Smoke uses generated tones. For a migration, inventory records resolved through `recordings/` (including the legacy aliases for `ratchet-crew.mp3`). Copy verified, authorized source audio into private storage and mount that directory read-only at `/app/backend/recordings` while those references exist. Keep `uploads/` and `recordings/` paths and basenames intact when copying the files.

For local Angular development, start the backend on port 3000 and run `npm start` from `frontend/`. Angular proxies `/api/` requests to Express, so the browser uses the dev server's origin.

## HTTPS and proxy behavior

- Redirect HTTP to the canonical HTTPS origin. Forward both the SPA and API to the app. Preserve the request method, path, authorization and Range headers. Keep port 3000 private.
- Allow at least 55 MiB for the multipart request body at every ingress layer so a 50 MiB MP3 plus form overhead can reach the app. For nginx, use `client_max_body_size 55m`. Allow enough time for the whole upload and FFmpeg processing. [nginx request body limit](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size)
- Preserve API status codes and `Cache-Control` headers. Bypass shared caches for `/api/`, `/s/`, `/join/` and `/sets/`. Keep proxy routing and error handling from rewriting API responses to the Angular shell.
- Configure proxy, CDN, tracing, error reporting and analytics before exposing the origin. Log only the method, status, duration and a fixed route label for link requests. Redact tokens in `/s/<token>`, `/api/shared/<token>`, `/join/<token>`, `/api/bands/invite-links/<token>`, `/sets/<token>` and `/api/listening-sets/shared/<token>`. Omit raw URLs, query strings, referrers, credentials, request and response bodies. Disable logs that cannot be redacted. Make sample link requests and inspect logs at every layer to confirm the tokens are absent.

## Backup, restore and backfill

1. Freeze writes and wait for in-flight uploads to complete. Take a consistent MongoDB backup and snapshot or archive both private media volumes from that same point in time. Include any private legacy recording mount. Record the app image version and back up configuration and secrets separately in restricted storage. For self-managed MongoDB, use `mongodump` with writes quiesced. [MongoDB backup and restore tools](https://www.mongodb.com/docs/manual/tutorial/backup-and-restore-tools/)
2. Restore the database to an isolated compatible replica set and restore the media into fresh mounts. Preserve paths, ownership and permissions. If using a database dump, use `mongorestore` against the fresh staging database. Validate that each demo's current-version pointer refers to a version of that demo and that the version's original resolves to a readable MP3.
3. Before allowing writes or switching traffic, run `docker exec demoroom node scripts/backfill-listening-copies.mjs` on the restored app container. It generates missing copies and reports counts for created, existing and failed. Resolve every failure, run it again and verify current links play. Keep the recovered database and mounts together when promoting the restore.
4. Keep the previous image and matching database/media recovery point for rollback. Pause writes before a cutover or rollback so there is only one writer. Verify restored playback and downloads before reopening traffic.

## Sample staging check

Use an isolated database, private test volumes and a disposable app container. On a host with Node.js 22+, FFmpeg and Docker CLI access to that container, run:

```sh
SMOKE_CONTAINER=demoroom-smoke SMOKE_ORIGIN=http://127.0.0.1:3000 node scripts/smoke.mjs
```

The smoke generates two synthetic MP3s and sample accounts, restarts the named container after v2, verifies the shutdown completion log, and checks that the original URL resolves to v2 and that both original files survive. It also checks the SPA deep link and API 404, member removal, favourite fallback, download authorization, listener playback and revocation. Discard the staging database and test volumes afterward.

Before using real recordings, complete the [DemoRoom pilot](superpowers/DemoRoom.md#prove-it-works) with sample audio and consenting listeners on physical phones. Confirm the same link plays v2, approval and removal affect the intended accounts, interrupted v3 leaves v2 available, and revocation disables new playback. Browser and API checks cover application behavior. The physical-device and human pilot checks require separate verification.
