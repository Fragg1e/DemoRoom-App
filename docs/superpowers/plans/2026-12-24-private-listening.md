# Finishing private listening

The [stable-link plan](2026-12-14-stable-links.md) covers the initial release. The working tree adds timed feedback, A/B switching, reviews, listening sets and a native Android listener. This pass finishes the following flows against the [private listening contract](../DemoRoom.md).

## Implementation order

1. **Restore a mix.** Let members who can upload publish a historical recording as the next version. Ask for confirmation and check the expected current version inside the publication transaction. Copy the original to its own private file and reuse encoding, membership checks, numbering and cleanup. Keep the link, grants, song reactions and previous versions. Start a fresh thread. Test stale requests, simultaneous restores, missing media, loss of membership and deletion.
2. **Protect set editing.** Only allow currently shared demos owned by the editor in their current workspaces. Recheck membership when writing. Keep existing playback and revocation available after departure. Never expand listener grants through a set.
3. **Play through a set.** Offer continuous playback through the accessible tracks in order. Check each next recording on demand. Respect manual selection, stop, session changes, access loss and the end of the list. Cover delayed responses and revocation in Angular tests.
4. **Open a link on Android.** Accept links from the system share sheet for the configured server. Keep the destination through registration and sign-in, handle partial registration success, and support listening through a set in the foreground. Check the debug build and lint, then exercise the flow with an isolated sample server where available.
5. **Verify and document.** Run backend typecheck, build and tests on a disposable MongoDB replica set, Angular tests and production build. Document the API, user steps and remaining checks.

## Verification

- Backend typecheck and build passed. All 125 tests passed on a disposable MongoDB replica set, including simultaneous restores, missing files, legacy paths and removal during publication, set creation, link creation and listener changes.
- All 139 Angular tests passed. The production build passed with a 466.09 kB initial bundle after loading demo detail, upload and listening routes on demand.
- Android debug assembly and lint passed with four warnings about the Gradle version, backup configuration and two hardcoded player labels. An emulator running a separate test installation opened a shared link while signed out, registered, requested access to two demos and played a two-track set to completion with silent MP3s. The sample database supplied approvals. A URL from another origin was rejected.
- No production migration, hosting, physical iOS testing or human pilot was performed.

## Release decisions

- Run the outstanding physical iOS Safari and consenting listener pilot with sample audio. Record whether listeners reuse the link after a revision. Verify real-device interruptions and menu gestures.
- Select a stable domain, host and budget before deployment. Test backups, staging restore, token redaction and restart per the [hosting guide](../../hosting.md). Configure verified Android App Links once the domain and signing certificate are known.
- Keep explicit per-demo approvals. Revisit inherited folder access and extra editing roles only with evidence from bands. Measure storage and mobile playback before changing storage providers. Evaluate Android background playback separately with media controls and device interruption tests.
