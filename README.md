# DemoRoom

DemoRoom is a private library for musicians and bands. Upload an MP3, share one listening link, and use that same link for every revision.

- Upload demos to a personal or band workspace, publish new mixes, and keep the original recordings, version history, and private band comments.
- Enable sharing for a demo and approve listeners individually after they sign in. The link opens the latest published mix. The creator can remove a listener or revoke the link.
- Approved listeners play a separate listening copy, comment and reply on specific mixes, and react to the song. Only current band members can download the original MP3s.
- Attach playback times to comments, switch between two mixes at the same position, and track access requests and active reviews in the review inbox.
- Restore a previous mix as a new version while keeping each earlier recording and its comments.
- Build ordered private listening sets. Listeners can play one track or the full set and see only demos they can already access.
- Invite band members, manage lineups, and assemble release tracklists with cover art.

The [Angular frontend](frontend/) proxies API requests to the [Express backend](backend/). MongoDB stores accounts, permissions, and demo metadata. The backend stores originals and FFmpeg-generated listening copies on disk.

The [native Android prototype](android/README.md) connects to the same API for private listening.

## Review a mix

Open **Reviews** to check requests, mark the current mix for review and see listener feedback counts by version. Open the demo and use **Mix A** and **Mix B** to compare recordings at the same playback position. On an older recording, choose **Restore as new version** and confirm. Any current member who can upload can restore. This uses additional disk space for an exact copy of the original and a new listening copy. If another mix was published first, reload and review it before restoring.

For a session, enable sharing and approve listeners on each demo first. Open **Sets**, add up to 30 shared demos from your current workspaces, arrange them and save. Share the set URL. **Play all** plays the available tracks in order. Selecting a single track ends continuous playback. Revoking the set leaves the individual demo links intact. After leaving a band, you can still stop sharing your demos in **Reviews**.

## Run locally

Install Node.js with npm (the Docker build uses Node.js 22), FFmpeg with MP3 decoding and libopus encoding support on your PATH, and a MongoDB replica set or sharded cluster. A single-node replica set works for development. Uploading and publishing versions requires MongoDB transactions.

From the repository root, open a PowerShell terminal for the API.

```powershell
cd backend
npm ci
Copy-Item .env.example .env
```

If you already have a `backend/.env`, reuse it and skip the copy. Set `MONGODB_URI` to your replica-set connection string and `JWT_SECRET` to a random secret of at least 32 characters. `JWT_EXPIRES_IN` defaults to `15m`.

Run `npm start` from `backend/`. The API listens on port 3000, and [Swagger UI](http://localhost:3000/api-docs) lists its routes.

From the repository root in a second terminal, start Angular.

```powershell
cd frontend
npm ci
npm start
```

Open [DemoRoom](http://localhost:4200), register, and choose **Upload demo**. Select your personal workspace and upload a test MP3. Open **Share** and enable the listening link. Use a second account to request access, approve it from the creator account, and check that the same URL plays a newly uploaded version.

## Run checks

From the repository root after installing both sets of dependencies:

```powershell
npm --prefix backend run typecheck
npm --prefix backend test
npm --prefix frontend test -- --watch=false
npm --prefix frontend run build
```

To include the database integration tests, set `TEST_MONGODB_URI` to a disposable MongoDB replica-set connection string and run `npm --prefix backend run build` before the backend tests. These tests cover concurrent publication, access changes, and media handling.

## Hosting

For a disposable browser and Android test session, follow the [real-phone pilot guide](docs/phone-pilot.md).

The Docker image serves the compiled Angular app and the API from one origin. See the [hosting guide](docs/hosting.md) for HTTPS, persistent audio volumes, backups, and the staging smoke test. Use sample audio for the physical-phone pilot before hosting real recordings. The [product direction](docs/superpowers/DemoRoom.md) describes the private listening contract and pilot checks.
