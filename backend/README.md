# DemoRoom

A REST API for sharing music demos and commenting on different versions of a recording.

## Run locally

1. With Node.js, FFmpeg and a MongoDB replica set available, run `npm ci`. Recording writes use multi-document transactions. For local development, start `mongod` with `--replSet rs0`, connect with `mongosh`, run `rs.initiate()` once, and include `replicaSet=rs0` in the connection URI.
2. Copy `.env.example` to `.env`. Set `MONGODB_URI`, use a random `JWT_SECRET` of at least 32 characters and set `JWT_EXPIRES_IN=15m`.
3. Run `npm start` and open [Swagger](http://localhost:3000/api-docs).

Register, log in and paste the token into **Authorize**. Omit the band ID to upload to your personal workspace.

The sample MP3s are in `recordings/`. New uploads stay in `uploads/` on the computer running the server.

Run `npm test` for the automated tests. The [REST Client examples](requests/api.http) include setup instructions.

Set `TEST_REPLICA_SET_URI` to a test replica set URI before running the suite to also verify concurrent uploads, rollback, and file cleanup. Those tests create and drop a new randomly named database.

Initial uploads use `POST /api/demos`. Add `?bandId=<id>` to use an existing band workspace. Express checks band membership before writing the multipart audio. Keep the uploads directory on a persistent volume. MongoDB records staged and deleted recordings for retryable file cleanup.
