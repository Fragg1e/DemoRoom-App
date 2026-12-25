# DemoRoom reliability and mobile audit

Reviewed 24–25 December 2026 against the working tree based on `7baf01d`. The tree already included changes to original storage and on-demand listening copies. The checks below exercised those changes together with the fixes from this review.

## Entry points and data flow

| Entry point | Request and persistence path |
| --- | --- |
| Angular library and demo details | The authenticated demo routes check band membership and creator permissions. DemoService edits MongoDB documents or deletes the demo, versions, comments and reactions in a transaction. File cleanup follows confirmed deletion. |
| Upload, restore and download | DemoVersions calls the version routes. DemoVersionService publishes the version and current pointer together. Originals live on disk. A member can retrieve the original MP3. |
| Shared demo and listening set | Listen, SharedListeningSet and Android RoomApi send authenticated requests. Express resolves the share, current version and viewer permissions in MongoDB. The listening copy service returns cached MP3 or WebM audio, generating a WebM copy on demand. The browser uses a blob URL and Android uses a private temporary file. |
| Comments and reactions | Band threads use the version routes. Shared feedback uses the token routes. Access can come from the creator, individual listener approval or membership. A band-only grant ends with membership. |

## Findings and fixes

| Location | Impact | Fix and regression coverage |
| --- | --- | --- |
| [DemoService](../backend/src/services/demoService.ts#L35) and [shared reactions](../backend/src/controllers/shared.ts#L164) | A membership removal between route authorization and commit could still allow edits, deletion or a reaction. | Check creator identity inside the write and take a conflicting write on the band for membership-dependent operations. Preserve independent listener and creator grants. [Integration tests](../backend/tests/reviewSets.integration.test.ts) remove membership after the transaction takes its snapshot and check the surviving data. |
| [RoomApi](../android/app/src/main/java/app/demoroom/android/RoomApi.java#L106) and [pilot checker](../scripts/check-phone-pilot.mjs#L63) | Both expected MP3, so new WebM copies failed. Partial downloads could reach the player. | Accept either audio type, reject empty or mismatched lengths and clean up failed downloads. Verified both formats and an empty response on the emulator. |
| [MainActivity](../android/app/src/main/java/app/demoroom/android/MainActivity.java#L160) | A slow recording could start after the listener switched away and came back. | Invalidate the pending audio request on stop. A delayed response left the player stopped and cache empty. |
| [Player](../frontend/src/app/player.ts#L72), [Listen](../frontend/src/app/shared/listen.ts#L18) and [sets](../frontend/src/app/shared-listening-set.ts#L15) | Mobile resume could miss a permission change. A pending queue could retain stale tracks, and accepting a new mix only loaded it. | Recheck when visible, refresh pending and remaining tracks, retry a stale set URL only for a newer available version and request playback after explicit acceptance. Tests cover revocation, queued publication, cancellation and native media errors. |
| [DemoVersions](../frontend/src/app/demos/demo-versions/demo-versions.ts#L126) and [CommentList](../frontend/src/app/demos/comment-list/comment-list.ts#L66) | A late response could override a second A/B tap or hide a new version or comment. Every closed band thread fetched comments. | Cancel superseded loads, wait for history before publication, fetch threads on first expansion and preserve in-page drafts during retry. [Component tests](../frontend/src/app/demos/demo-versions/demo-versions.spec.ts) force slow and failed requests. |
| [Navigation](../frontend/src/app/app.html#L5), [recordings](../frontend/src/app/demos/demo-versions/demo-versions.css) and [feedback](../frontend/src/app/shared/feedback.ts) | The mobile header consumed two extra rows. Actions crowded small screens and reaction counts split across lines. | Added collapsible navigation with Escape and focus return, paired A/B controls, larger action targets, unbroken counts and scroll space for the fixed player. |

## Verification

- Backend typecheck and build passed. All 133 tests passed with a disposable single-node MongoDB replica set. This includes concurrent writes, uncertain commit results and file cleanup.
- All 147 Angular tests passed. The production build passed. Chromium layout checks used fixture data at 11 widths from 320 to 1366 CSS pixels. Library, demo, comment, listener and set views had no page-level horizontal overflow.
- A separate loopback pilot with sample audio passed sign-in, approval, denial, range requests, publication, byte-for-byte original download, revocation and deletion. Chromium exercised seeking, automatic track advancement, Stop and keyboard navigation against that pilot.
- Android debug assembly and lint passed with one Gradle wrapper update advisory. An API 37 emulator exercised sign-in, shared sets, playback advancement, pause and backgrounding. Playback was checked through player state with audio output disabled.

## Coverage limits

The audit assumes one application host and a local media directory. It did not test multi-host publishing, sustained load, a production restore or sound quality. No physical phone was attached. Use the [phone checklist](phone-pilot.md#device-checks) for iPhone Safari, physical Android devices, cellular handoffs, the on-screen keyboard and lock-screen behavior. The updated build was tested locally. A new remote pilot needs a fresh HTTPS link and matching Android pilot build.
