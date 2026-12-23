# DemoRoom Frontend

An Angular app for sharing music demos, uploading new versions and leaving comments on each recording.

## Run locally

1. Start the [DemoRoom backend](../backend/README.md) on port 3000. The Angular development server proxies API requests to it.
2. Run `npm ci` and then `npm start` in this repo.
3. Open [localhost:4200](http://localhost:4200).

Register and log in, then open **Upload demo** to upload your first MP3 to your personal workspace.

Run `npm test -- --watch=false` to run the tests once.

In production, run `npm run build` before starting the backend. Express serves the resulting Angular app and its API from the same origin.
