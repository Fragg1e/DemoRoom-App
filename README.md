# DemoRoom

Upload an MP3 demo, send one private listening link and keep using it through every revision. The [REST API](backend/README.md) and [Angular app](frontend/README.md) have separate dependencies and lockfiles.

## Run locally

Install Node.js with npm, install FFmpeg with MP3 encoding support on your PATH, and start a MongoDB replica set, such as a single-node local replica set or an Atlas cluster. Recording writes use transactions. Open two terminals at the repository root.

In the first terminal, install the API dependencies and create a local configuration file.

```powershell
cd backend
npm ci
Copy-Item .env.example .env
```

Edit `backend/.env`. Set `MONGODB_URI` to your database connection string, generate a random `JWT_SECRET` of at least 32 characters and set `JWT_EXPIRES_IN=15m`. Run `npm start` in the same terminal. Check the [API documentation](http://localhost:3000/api-docs) to confirm the server is ready.

In the second terminal, start the web app.

```powershell
cd frontend
npm ci
npm start
```

Open [DemoRoom](http://localhost:4200), register and log in. Choose **Upload demo** and upload a sample MP3 to your personal workspace from [backend/recordings](backend/recordings/).

## Run tests

After installing both sets of dependencies, run these commands from the repository root.

```powershell
npm --prefix backend run typecheck
npm --prefix backend test
npm --prefix frontend test -- --watch=false
npm --prefix frontend run build
```

## Development workflow

[AGENTS.md](AGENTS.md) applies Ponytail's implementation and review guidance in every Codex checkout. Ask Codex to review the current diff before a PR, or to audit the repo before a release. The [baseline audit](docs/ponytail-audit.md) records the current findings.

## Sharing and hosting

Open a demo's **Sharing** settings to enable the link and manage listener requests. Approved listeners can play the current mix, comment on it and react to the song. Current band members can download original recordings from the version history.

Set `TEST_REPLICA_SET_URI` in your shell to run the MongoDB integration tests against disposable databases. Those tests exercise concurrent writes, access changes, listener playback with FFmpeg and exact-byte original downloads.

See the [hosting guide](docs/hosting.md) for running the single-instance release and verifying the pilot with sample recordings. [One song, one link](docs/superpowers/DemoRoom.md) describes the product contract.
