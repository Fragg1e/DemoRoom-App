# DemoRoom audit follow-up

Windows records pending file changes before replacing tracks. Restart tests simulate interruptions before and after the album state is committed, including offline recovery and a conflicting local edit. They do not simulate physical power loss. Edit detection still relies on file size and modification time. A blocked download test verifies that playback and sign-out can proceed independently.

The browser starts with 100 demos. **Show more** requests another page. Search and alternate sorting can fetch all remaining pages. Browser polling checks followed demos in batches of up to 100. Windows still loads the demo list up front. Both clients can request current and pinned release mixes and load older versions on demand. Deploy the updated backend before updating clients.

## Local API benchmark

Generated 2,000 demos with 10 versions each and a 12-track release. Measured authenticated loopback HTTP requests on Node 26.13.0 and MongoDB 8.0.17. Each case had one warm-up and 20 measured requests interleaved with the other cases.

| Response | Body bytes | Median ms | p95 ms |
| --- | ---: | ---: | ---: |
| Full demo list | 974,891 | 46.99 | 61.63 |
| First 100 demos | 48,861 | 5.17 | 7.10 |
| Status of 10 followed demos | 881 | 2.59 | 3.02 |
| Release catalogue with all versions | 1,750,382 | 147.25 | 170.88 |
| Catalogue with current and pinned versions | 431,282 | 28.37 | 39.96 |
| One demo's version history | 1,762 | 3.21 | 3.66 |

Compared with the full responses on the same build, the initial page transferred 95% fewer bytes, the ten-demo poll 99.91% fewer and the selected catalogue 75% fewer. Timings end when the body arrives. They exclude client parsing, rendering, audio transfers and external music player refresh. Loading all pages incurs additional round trips.

## Reproduce

Set `TEST_MONGODB_URI` to a disposable MongoDB replica set. From the repository root run the following commands. The script creates a randomly named database and drops it on completion. Arguments specify demo count, versions per demo and rounds.

```powershell
npm --prefix backend run build
node backend/scripts/benchmark-library.mjs 2000 10 20
```

## Verification

Backend typecheck, build and 138 tests passed. Angular production build and 163 tests passed. The Windows optimized build and 15 Rust tests passed. The running desktop instance was left open, so the new executable did not receive a separate startup smoke test.

The Android wrapper now uses Gradle 9.9.4 with a pinned distribution checksum. Four Android tests passed. Debug, release, pilot and Wi-Fi assembled and lint reported no issues for each. These local checks used placeholder HTTPS origins and a temporary test CA for Wi-Fi. Rebuild with the intended configuration before installing. Gradle still reports deprecations ahead of version 10.
