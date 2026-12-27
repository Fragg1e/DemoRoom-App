# DemoRoom

A REST API for sharing music demos and commenting on different versions of a recording.

## Run locally

1. Install Node.js, MongoDB configured as a replica set (a single-node replica set works locally) and FFmpeg with the `libopus` encoder on `PATH`. Run `npm ci` in this directory.
2. Copy `.env.example` to `.env`. Set `MONGODB_URI` to your replica set connection string, use a random `JWT_SECRET` of at least 32 characters and set `JWT_EXPIRES_IN=15m`.
3. Run `npm start` from this directory and open [Swagger](http://localhost:3000/api-docs).

Register, log in and paste the token into **Authorize**. Create a band before uploading your first demo.

Uploaded originals stay in `uploads/`. Existing catalogs may reference private files in `recordings/`. FFmpeg decodes uploads for validation and duration before the version and current pointer commit together. The original MP3 is never re-encoded. Identical new uploads share disk blocks via hard links, with one immutable path per version. Restores also use hard links where supported. On filesystems without hard links, originals remain independent. Ambiguous publication commits retain the original for reconciliation.

Shared demos and listening sets generate a private 96 kbps VBR Opus/WebM copy on first authorized playback. Keep `listening-copies/` private and writable with hard link support. Concurrent requests for one version share an encode on the single application host. New copies expire after 30 days of inactivity, checked daily and at startup. Existing MP3 listening copies remain playable. Original downloads still require band membership.

## Existing catalogs

1. Stop all application writers before upgrading. At startup the server audits duplicate `(demoId, versionNumber)` pairs before creating the unique index. If the audit reports duplicates, reconcile the affected rows and their references before starting again.
2. No media migration is required. Existing originals stay in place and new uploads are indexed by SHA-256. Never overwrite an original in place because other versions can link to the same bytes.
3. For optional offline cache warming, run `npm run build` then `node scripts/backfill-listening-copies.mjs` with writers stopped. This uses extra disk space. Check the report for failed versions.

## Tests

Run `npm test` for the unit and API tests. For integration tests, have `ffmpeg` and `ffprobe` on `PATH`, start a disposable MongoDB replica set and set `TEST_MONGODB_URI`. The suites use isolated databases and generate their audio fixtures. On PowerShell, for a test replica set named `demoroomLocal` on port 27147:

```powershell
$env:TEST_MONGODB_URI = 'mongodb://127.0.0.1:27147/?replicaSet=demoroomLocal'
npm run test:integration
```

The [REST Client examples](requests/api.http) include API setup instructions.

## Account and recording controls

- Production requires verified email addresses. Configure `PUBLIC_ORIGIN`, `SMTP_URL` and `SMTP_FROM` as described in the [hosting guide](../docs/hosting.md#account-email). Development allows sign-in without email verification by default. The integration suite includes a loopback SMTP test.
- With verification enabled, `POST /api/users/register` returns the pending verification result. `POST /api/users/email-verification/resend` uses the account email and password. `POST /api/users/email-verification/confirm` accepts the one-time email link code and current password. `POST /api/users/email-verification/decline` lets the email recipient cancel a brand-new pending signup.
- `POST /api/users/me/password` changes the password after verifying the current password. `DELETE /api/users/me/sessions` ends all logins and Windows sync grants.
- `POST /api/users/me/recovery-code` verifies the current password and issues a new one-time code. `POST /api/users/recover` accepts the account email, saved code and new password. Recovery uses the code once and ends existing sessions and Windows sync grants.
- `GET /api/users/me/export` downloads selected account records. `GET /api/support` publishes the configured support address.
- `GET /api/users/me/deletion-request` returns the pending request date, if any. `POST` verifies the current password and submits a request. `DELETE` cancels it. The operator handles erasure after review.
- `PUT /api/demos/:id/versions/:versionId/audio-alternative` accepts an `audioAlternative` string up to 8,000 characters from the demo creator. An empty value removes it. Playback metadata includes the alternative for authorized listeners.
- The [hosting guide](../docs/hosting.md#moderate-accounts-and-recordings) documents operator controls for suspending accounts and withdrawing recordings.

## Rename a band

`PATCH /api/bands/:id` requires a bearer token and a JSON body such as `{"name":"Blue Hour"}`.
Only the current owner of a non-personal band can rename it. A successful request returns
the updated band (200) with the same ID. The name must contain 1–60 characters after
trimming. Invalid names, extra fields and malformed IDs return 400. Missing authentication
returns 401. Personal, unavailable and other owners’ bands return 404.
