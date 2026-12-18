# DemoRoom

A REST API for sharing music demos and commenting on different versions of a recording.

## Run locally

1. Install Node.js, MongoDB configured as a replica set (a single-node replica set works locally) and FFmpeg with the `libmp3lame` encoder on `PATH`. Run `npm ci` in this directory.
2. Copy `.env.example` to `.env`. Set `MONGODB_URI` to your replica set connection string, use a random `JWT_SECRET` of at least 32 characters and set `JWT_EXPIRES_IN=15m`.
3. Run `npm start` from this directory and open [Swagger](http://localhost:3000/api-docs).

Register, log in and paste the token into **Authorize**. Create a band before uploading your first demo.

Bundled MP3s are in `recordings/`. Uploaded originals stay in `uploads/`. A version becomes current after FFmpeg creates its full-length 128 kbps MP3 and MongoDB commits the version and current-version pointer together. Keep `listening-copies/` on a private, persistent filesystem with the originals. If the commit outcome cannot be established, the service retains both files for reconciliation against MongoDB.

## Existing catalogs

1. Stop all application writers before upgrading. At startup the server audits duplicate `(demoId, versionNumber)` pairs before creating the unique index. If the audit reports duplicates, reconcile the affected rows and their references before starting again.
2. From this directory, with the production `MONGODB_URI`, original recordings and FFmpeg available, run `npm run build` and then `node scripts/backfill-listening-copies.mjs`.
3. Check the report before restarting writers. The command exits nonzero if any record fails and prints affected version IDs. Resolve missing originals or invalid existing files, then rerun the command. Completed copies are reused. The backfill leaves version numbers and current-version pointers intact.

## Tests

Run `npm test` for the unit and API tests. For the integration suite, have `ffprobe` on `PATH`, start a disposable MongoDB replica set and set `TEST_MONGODB_URI`. The suite creates and drops a randomly named database and uses the bundled sample audio. On PowerShell, for a test replica set named `demoroomLocal` on port 27147:

```powershell
$env:TEST_MONGODB_URI = 'mongodb://127.0.0.1:27147/?replicaSet=demoroomLocal'
npm run test:integration
```

The [REST Client examples](requests/api.http) include API setup instructions.

## Rename a band

`PATCH /api/bands/:id` requires a bearer token and a JSON body such as `{"name":"Blue Hour"}`.
Only the current owner of a non-personal band can rename it. A successful request returns
the updated band (200) with the same ID. The name must contain 1–60 characters after
trimming. Invalid names, extra fields and malformed IDs return 400. Missing authentication
returns 401. Personal, unavailable and other owners’ bands return 404.
