# DemoRoom deployment and real-phone pilot

## Deployment sequence

1. Build the production Angular app, API and a test-only Android APK. Use a disposable loopback MongoDB replica set, a fresh signing secret and separate private media directories. Seed two distinguishable non-musical MP3s. Keep real accounts, recordings and production configuration out of the pilot.
2. Verify the app locally. Check sign-in, approval, authenticated playback, original downloads, denial, range requests, version switching, interrupted publication and revocation. Block new account registration on the temporary public endpoint. Give each tester a different sample account.
3. Expose only the pilot app over HTTPS using an explicitly requested [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/). Anyone with the URL can reach the sign-in page. The hostname lasts only for this tunnel session. Keep the workstation awake and online. Send one account and the listener links to each consenting tester privately. Never send the coordinator sheet or the creator login.
4. Run the device checks below on the same Wi-Fi and cellular data. Stop the tunnel and discard the temporary environment when finished. Record device, OS, browser, network, version heard, and pass or fail. Omit credentials, tokens and full URLs from reports.
5. Before real use choose the stable domain, host, budget and backup retention. Stage the [single-instance Docker deployment](hosting.md) behind HTTPS with persistent media and a private managed replica set. Rehearse a database and media restore, link redaction, graceful restart and rollback. Repeat the phone checks against staging. Freeze writes for cutover and keep the previous matching image, data and media recovery point. Do not migrate pilot accounts or use temporary links for real releases.

## Start a fresh pilot

Use the [local build prerequisites](../README.md#run-locally) plus a local `mongod` executable. The launcher creates its own one-node replica set on 127.0.0.1 port 27286. It ignores the regular database URI, generates a signing secret and runs the compiled API and browser build from a new temporary directory. Give it two short, distinctive test MP3s that you can share. A new run creates new accounts, links and data.

From the repository root in PowerShell, with backend and frontend dependencies installed, set the paths for your machine. Set `MONGOD` and `CLOUDFLARED` only if the executables are outside PATH.

```powershell
npm --prefix backend run build
npm --prefix frontend run build
$first = 'C:\samples\Birds.mp3'
$second = 'C:\samples\Rain.mp3'
node scripts/phone-pilot.mjs $first $second
```

The default only listens on loopback. For a remote pilot, stop the local session with Ctrl+C, install `cloudflared` and run the same command with `--tunnel` appended. This exposes the pilot app to the internet. Cloudflare handles the HTTPS traffic. Wait for the hostname to resolve. The launcher discards tunnel log lines after extracting the hostname. Keep this terminal running.

The printed pilot folder contains **private** `pilot.json` with the URL, credentials and paths. Keep this file local. Listener has both tracks approved, Guest can request the first track, Visitor is the denial check and Creator manages the demos. Sessions last one hour. Public registration is disabled. Login attempts are capped at 30 per minute across the pilot.

In another terminal, set the same two sample paths. Substitute the printed folder below. The optional Android build needs the [Android development tools](../android/README.md#debug-build) and a running HTTPS tunnel. Build a fresh APK whenever the hostname changes. Copy only the APK to the pilot folder. Share its download URL only with intended testers.

```powershell
$folder = 'C:\path\to\printed\pilot-folder'
$pilot = Get-Content -Raw -LiteralPath "$folder/pilot.json" | ConvertFrom-Json
if ($pilot.origin.StartsWith('https://')) {
    ./android/gradlew.bat -p android "-PdemoRoomOrigin=$($pilot.origin)" assemblePilot lintPilot
    if ($LASTEXITCODE -ne 0) { throw 'Android build failed' }
    Copy-Item android/app/build/outputs/apk/pilot/app-pilot.apk "$folder/DemoRoom.apk"
}
node scripts/check-phone-pilot.mjs $folder $first $second
```

Run the check before changing the seeded accounts or demos. It exercises the chosen origin, verifies the Android download when present and deletes its own temporary demo. Use the device checks below to cover interactions the script cannot validate.

Stop with Ctrl+C in the launcher terminal or create an empty `STOP` file inside the printed pilot directory. The launcher also stops after 24 hours. Shutdown, sleep, disconnection or a stopped tunnel can interrupt testing earlier. Verify the tunnel has stopped and remove only that run’s temporary folder and any copies of its credentials when finished. Do not reuse the APK after a tunnel change.

## Device checks

For a personal demo, open **Share** and choose **Create listen-only link**. The resulting `/listen/…` link lets anyone with the URL play the latest listening copy, including future versions. It grants no access to feedback, original downloads or the library. Anyone who receives the audio can capture it. Disable this link separately from the approval link. Band demos cannot enable this option.

Test a signed-out browser and the Android app with both link types. The original `/s/…` link must still require login. Disable the listen-only link and verify a fresh play fails. Previously received audio cannot be recalled.

On Android, turn off Wi-Fi as you tap **Refresh access** and again as you tap **Play recording**. Verify that the set or recording loads on mobile data. Turn Wi-Fi back on during playback and check the next track loads. The app retries a dropped read once. It does not repeat sign-in, registration or access requests.

| Test | Expected outcome |
| --- | --- |
| Open the demo in iOS Safari and Android Chrome while signed out | Sign-in returns to that demo. An approved listener can play and seek. |
| Use the request account on another phone | No title or player before approval. Request access, approve from Reviews on the creator account, then refresh. |
| Post a timed comment and react | Another approved listener can jump to the playback time. No private band notes appear. |
| Play all in the set | Both approved tracks play in order. A listener approved for one sees just one. |
| Upload the second sample as a new version of the first demo | The old player keeps going. Reopen the same URL to hear the other recording. A new mix has a fresh thread and keeps the reaction. |
| Interrupt the next upload before it completes | After refresh the last successful mix still plays. Check the server result before retrying. |
| Long-press a recording as creator | Menu opens without activating the row, dismisses on outside tap and stays closed during a scroll. |
| Remove one listener, then stop sharing | New playback fails for that account first, then for everyone on the revoked link. Check from fresh tabs. |

Use the browser for uploads, reviews, comments and account management. The optional Android app supports foreground listening and the system share sheet. Check pause, seek, track changes, lock and return separately. Record any browser suspension. Background playback in the Android app is outside this pilot.
