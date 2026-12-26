# DemoRoom performance and reliability audit

25 December 2026 · Working tree based on `3058508`, including uncommitted Windows, web, server and Android changes. This review assumes a single Express host with local recordings and a MongoDB replica set. It covers the main flows below. It does not certify every endpoint or measure production latency.

## Flow map

| Entry | Where the data goes |
| --- | --- |
| Angular demo list and version history | Authenticated demo routes resolve workspaces and versions in MongoDB. Publication validates MP3s with FFmpeg and updates the current version transactionally. Restore and deletion must preserve recordings still in use. |
| Shared links and listening sets | Angular, Android and Windows use the shared routes. Approval links, personal listen-only links and listening sets have separate access checks. The listening copy service reuses cached audio or generates WebM. Android plays a private temporary file. |
| Comments, reactions and reviews | Version and shared routes resolve the audience and recording. Review queries aggregate listener feedback across versions. |
| Music export and sync | Browser exports use authenticated original downloads. The Windows worker reads the workspace catalogue and uses per-item sync credentials for manifests, artwork and audio. Release tracks can use saved mixes or follow current ones. |

Graphify reported 1,665 nodes and 3,812 edges after refresh. Its caller lookup missed links to `VersionService.downloadOriginal` in the graph. The text fallback exposed the version history, export and browser sync callers. Source inspection also covered templates, route registration and Android lifecycle code.

## Fixed during this review

| Priority and location | Impact | Change and evidence |
| --- | --- | --- |
| High · [Windows sync](../desktop/src/sync.rs) | An edit to track A during a download of B could become the new baseline. A future sync could overwrite that edit. | Keep the prior file stamp for unchanged tracks, validate it again and record staged file stamps for replacements. A regression test edits A during B and attempts another sync. Parallel tests use isolated temporary folders. |
| Medium · [Browser sync](../frontend/src/app/services/music-sync.ts) | A rename without a new recording left the old title in the MP3. Local edits could still appear synced until another upload. | Check both title and version, verify unchanged files and index the returned demos once per poll. Tests cover a rename, external changes, permission loss, logout and failed writes. |
| Medium · [Releases API](../backend/src/routes/releaseRoutes.ts) and [Windows library](../desktop/src/worker.rs) | Sorting releases by date read empty demo metadata. | Return the saved timestamp and use the correct source for each row type. API and Rust tests cover both sides. |
| Medium · [MongoDB startup](../backend/src/config/database.ts) | Every startup grouped the entire version collection even when its unique index existed. | Ask MongoDB to ensure indexes first. Run diagnostics only on duplicate-key failure. Tests verify the normal path skips aggregation and pre-existing duplicates still block startup. |
| Medium · [Membership](../backend/src/models/bandModel.ts), [demo](../backend/src/models/demoModel.ts) and [comment](../backend/src/models/commentModel.ts) queries | Repeated membership, library and thread reads lacked matching indexes. | Added indexes on member IDs, workspace ID and version plus chronological thread order. Confirm query plans and write cost on representative data before claiming a latency gain. |
| Medium · [Sync API](../backend/src/routes/desktopSync.ts) and [desktop worker](../desktop/src/worker.rs) | Repeated linear searches multiplied the work of resolving a release. | Build maps once per catalogue or manifest, keep demo ownership checks and read only needed demo and version fields. The server still checks membership on every fetch. |
| Medium · [Windows rendering](../desktop/src/main.rs) | Each library redraw copied rows including their version histories and repeatedly lowercased titles while sorting. | Share the row snapshot, sort references, cache title keys per sort and skip search formatting for an empty query. |

## Original recommendations

See the [implementation and benchmark results](library-performance.md) for the follow-up. The findings and verification below describe the original audit.

1. **Crash recovery** · [Windows sync](../desktop/src/sync.rs) rolls back ordinary failures. Power loss during a multi-file rename can leave a partial album and staged backups. Add a durable transaction record and a restart test before automatically cleaning abandoned backups. Current edit detection uses size and modification time, so same-size edits with preserved timestamps may escape detection.
2. **Desktop responsiveness** · [Worker](../desktop/src/worker.rs) handles interactive requests and background transfers serially. Large downloads can delay playback and sign-out. Measure queue wait with a slow album and allow cancellation between files while preserving the final manifest check.
3. **Library payloads** · [Browser sync](../frontend/src/app/services/music-sync.ts) polls the full demo list. [Release catalogue](../backend/src/services/releaseTracks.ts) loads every version for the workspace. Measure payload and database cost for a large workspace. If material, request only followed IDs and fetch history on demand. Retain membership filtering and cover revision checks.
4. **Android maintenance** · [Gradle wrapper](../android/gradle/wrapper/gradle-wrapper.properties) triggered the one lint warning about a newer Gradle patch. Test an upgrade separately against all build variants.

## Verification

| Check | Result |
| --- | --- |
| Backend typecheck, build and tests with a disposable MongoDB replica set | 136 tests passed |
| Angular tests and production build | 161 tests passed |
| Rust locked tests, optimized build and startup with `--smoke` | 10 tests passed and startup exited successfully |
| Android debug unit tests, APK build and lint | 4 tests passed, zero lint errors and one warning |

No live accounts, external music libraries or production data were used for verification. The Windows startup check does not exercise sign-in, tray recovery or playback. Physical devices, production-size workloads, Apple Music and Spotify cache refresh, and abrupt power loss remain unverified. Run the updated backend for Windows release-date sorting and ensure the new indexes are created in the deployment.
