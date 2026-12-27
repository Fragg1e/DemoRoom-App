# DemoRoom for Windows

The native Rust client uses egui, rodio and the DemoRoom API. It runs independently of the web frontend. Run the updated backend with MongoDB and FFmpeg as described in the [project setup](../README.md).

## Run

Open `desktop\target\release\demoroom.exe`. To build from source on Windows, install stable Rust for x64 MSVC, Visual Studio C++ build tools and the Windows SDK. Run these commands from the repository root.

```powershell
cargo test --locked --manifest-path desktop/Cargo.toml
cargo build --locked --release --manifest-path desktop/Cargo.toml
```

Sign in or create an account. Enter the HTTPS origin of your server or `http://localhost:3000` for local development. Leave off the `/api` path.

Run the app once to register DemoRoom links with Windows. Open a shared demo link in your browser and choose **Open in Windows app**. Private demos open after you sign in to the link's server. If the link points to a different server, Windows app sign-in requires you to select **Use this server** first. Confirm the displayed address before entering your credentials. Listen-only demos open directly. Open received listening set links and band invitation links in your browser.

## Library and collaboration

- **Home** opens your favourite band or personal library. **My demos** opens your personal workspace. Choose **All workspaces** to search across bands. The smaller window layout puts navigation in **Menu**.
- **Upload demo** accepts a title, description, destination and MP3. Select a row title or its **•••** button to play a version, download an original, restore a mix, post feedback or upload another MP3 with a change note. Use **Refresh** for changes made elsewhere.
- **Sharing** lets the creator manage approval links and listeners. Personal demos can also have a separate listen-only link. Anyone who receives that link can listen. Disabling an approval link removes its approvals and pending requests.
- **Shared** lists demos you've been approved to listen to. Select a demo to play its current mix, see comments and leave feedback.
- **Reviews** shows requests and listener comments by version. **Sets** lets you order demos with approval links. Recipients can play only tracks they already have access to.
- **Bands** manages invitations, membership and profile visibility. **Account** lets you edit your bio, instruments and photo.
- **Releases** lets you choose recordings, edit the track order and crop artwork. **Export to Music** saves a tagged MP3 or ZIP. Pick a new filename to keep existing files intact.

Use Tab and Shift+Tab to move between controls and Enter or Space to activate buttons. The player stays at the bottom of the window as you navigate. Closing the window keeps the client running when the tray is available. Use **Quit** before starting a replacement build.

## Background sync

- **Sync latest mixes** follows the latest published version of each linked demo, including restores. This leaves saved mix selections in DemoRoom unchanged.
- **Sync saved mixes** follows the release editor’s saved selections. Save a title and select a recording for every track first.
- **Sync** shows the items on this PC. Checks run about 30 seconds after each pass. Closing the window keeps the app in the system tray. Use the tray menu to reopen it or quit. If tray setup fails, closing quits. Launch the app again after restarting Windows.

Each item has its own folder under `%USERPROFILE%\Music\DemoRoom`. MP3 filenames follow track positions, so reordering a release changes the music at those paths. Removing a track can remove a managed MP3. Keep independent copies outside this folder. The client stages downloads, rechecks the manifest, and checks file size and modification time before replacing files. Move externally edited files out of the folder to resume updates.

In Spotify desktop, enable Local Files and add the synced folder as a source. In Apple Music for Windows, disable copying imported files into the media folder before importing the MP3s. Players control their own libraries and caches. New tracks may need importing and changes may require restarting playback. Phone and cloud updates are not guaranteed.

Sync and manual downloads run separately from playback. Quitting may wait for an active transfer. After an interrupted update, the next sync checks the item's recovery record before contacting the server. It restores the prior files if the update was incomplete or finishes cleanup if the new state was committed. Leave the hidden staging files in place. If recovery detects an external edit, move the edited track somewhere safe and retry.

## Access and storage

The app keeps the normal login token in memory. Sync uses separate read-only credentials for each item. Windows DPAPI protects the saved configuration at `%LOCALAPPDATA%\DemoRoom\sync.dat`. Local MP3s and their metadata are ordinary files. Anyone with access to the folder can open them.

Sync continues across sign-out. Use **Stop sync** while signed in to revoke access for that item. **Forget locally** while signed out drops the local credential only. Neither option removes saved recordings. Credentials expire after 90 days. Selecting a sync mode again replaces the previous credential for that account and item, including on another PC. The server checks current workspace membership on every fetch.

## Live Windows tests

Use a disposable local DemoRoom server with a fresh MongoDB replica set, isolated upload storage, FFmpeg and registration enabled. These tests create accounts, publish recordings and change permissions. They leave test data on the server. Use a Windows session with an audio output device. The tests drive egui controls and supply form values and file paths directly. The sync test runs in a child process with a temporary profile.

From the repository root, adjust the loopback port to match the server and run the following in PowerShell.

```powershell
$env:DEMOROOM_LIVE_ORIGIN = 'http://127.0.0.1:39873'
$env:DEMOROOM_LIVE_AUDIO = (New-Item -ItemType Directory -Path "desktop/target/tones-$([guid]::NewGuid())").FullName
ffmpeg -f lavfi -i "sine=frequency=440:duration=2" -ac 1 "$env:DEMOROOM_LIVE_AUDIO/mono.mp3"
ffmpeg -f lavfi -i "sine=frequency=660:duration=3" -ac 2 "$env:DEMOROOM_LIVE_AUDIO/stereo.mp3"
cargo test --locked --manifest-path desktop/Cargo.toml live:: -- --ignored --test-threads=1
```
