# DemoRoom

DemoRoom is a private library for musicians and bands. Upload an MP3, share one listening link, and use that same link for every revision.

- Upload demos to a personal or band workspace, publish new mixes, and keep the original recordings, version history, and private band comments.
- Enable sharing for a demo and approve listeners individually after they sign in. The link opens the latest published mix. The creator can remove a listener or revoke the link.
- Approved listeners play a separate listening copy, comment and reply on specific mixes, and react to the song. Only current band members can download the original MP3s.
- Attach playback times to comments, switch between two mixes at the same position, and track access requests and active reviews in the review inbox.
- Restore a previous mix as a new version while keeping each earlier recording and its comments.
- Build ordered private listening sets. Listeners can play one track or the full set and see only demos they can already access.
- Invite band members, manage lineups, and assemble release tracklists with cover art.
- Choose **Export to Music** beside a demo version or from a saved release’s menu. Prepare the file, download it, then follow the Apple Music or Spotify instructions in the dialog. EPs, albums and multi-track singles come as ZIPs. Extract the numbered MP3s before importing.

Exports use the saved track order, selected mixes, artist, release year and cropped cover when available. Choose a mix for every track and save the release first. The browser tags copies locally and checks access to each original through the existing download endpoint. A downloaded copy stays on your device. Export again to pick up changes.

### Native Windows app

The [Rust desktop app](desktop/README.md) lets you sign in, play recordings, upload a new mix and sync demos, singles, EPs and albums. It keeps checking for changes in the Windows tray after the browser closes.

### Follow the latest mix in a browser

1. In desktop Chrome or Edge on HTTPS or localhost, open a demo and expand **Sync to Apple Music & Spotify** under Demo actions. Choose a dedicated MP3 in a local music folder. Selecting an existing file authorizes replacement.
2. Wait for the first synced mix. In Spotify desktop, enable Local Files and add that folder as a source. In Apple Music, disable copying imported files into the media folder and import the MP3 in place.
3. Keep the DemoRoom tab open and signed in. Uploads and restores trigger a check, and DemoRoom checks every 30 seconds for changes elsewhere. Background tabs may run less often. Return to the demo to see progress or stop sync.

Reloading, closing the tab or signing out ends the session. Choose the same MP3 to resume. The file remains on disk. Player caches and cloud copies may require restarting playback or reimporting. This follows individual demos only. Saved release tracklists keep their selected mixes.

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

Review the [security, privacy, and accessibility launch audit](docs/launch-audit.md) before accepting real accounts or recordings.
