# DemoRoom

Band members can upload MP3 demos, add new versions and leave comments on each recording. The [REST API](backend/README.md) and [Angular app](frontend/README.md) have separate dependencies and lockfiles.

## Run locally

Install Node.js with npm and start MongoDB. Open two terminals at the repository root.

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

Open [DemoRoom](http://localhost:4200), register and log in. Choose **Create Demo**, create a band and upload a sample MP3 from [backend/recordings](backend/recordings/).

## Run tests

After installing both sets of dependencies, run these commands from the repository root.

```powershell
npm --prefix backend test
npm --prefix frontend test -- --watch=false
```

## Planned feature

A stable link for each demo would let band members return to the same URL after a new upload and listen to the latest version. This feature is still planned.

## Product direction

[One song, one link](docs/superpowers/DemoRoom.md) describes the hosted library and account-only listening experience. Follow the [implementation plan](docs/superpowers/plans/2026-12-14-stable-links.md) for the build order and release checks.

The imported API allows public reads. Use sample audio until the access controls are in place.
