# Private library and stable demo links Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Share a song once and always hear its current recording on reopening.

**Architecture:** Keep separate npm projects in the monorepo. Use the existing currentVersionId pointer and an account-restricted listening route distinct from authenticated library routes.

**Tech Stack:** Angular, TypeScript, Express, Mongoose, Zod, Vitest, Supertest

**Spec:** [DemoRoom pilot](../DemoRoom.md)

## Global Constraints

- Keep Angular, Express, MongoDB and MP3 uploads. Preserve existing version numbers and old comments.
- Use sample recordings until access checks and playback pass together.
- Demos start private. Only the creator can enable or revoke sharing. Every listener must sign in. Only the creator, current band members and approved listener accounts can play the shared demo.
- A link belongs to a demo. Resolve currentVersionId on every fresh visit. A failed upload must leave the previous version playable.

## Progress checklist

- [x] Review the product brief, implementation plan and imported application.
- [x] Establish clean backend and frontend baselines. Backend 23 passing, frontend 19 passing after restoring two missing optional peer dependencies in the lockfile.
- [x] Task 1 — Protect the private library API. Commits `0390624`, `f3c4032`. Eleven regression assertions failed before the fix. All 32 backend tests, the build and both reviews passed.
- [x] Task 2 — Load library recordings through authenticated requests. Commits `7f6e542`, `f28a77a`. Twelve regression cases failed before their fixes. All 30 frontend tests, the production build and both reviews passed.
- [x] Apply compatible dependency fixes surfaced by npm audit. Commits `ef942fc`, `cd28290`. Clean installs, both suites and both builds passed. npm reported zero remaining advisories in the checked dependency sets.
- [x] Task 3 — Encode listening copies and publish versions atomically. b68fc28, 71cf3c9 and e45e8b4. Both reviews passed. Backend build and 49 tests passed with a disposable replica set.
- [x] Task 4 — Issue and revoke stable links and manage listener approvals. 5d2d912. Both reviews, backend build and 59 tests passed.
- [x] Task 5 — Authorize and serve shared metadata and listening copies. 20d2bdd. Both reviews, 69 backend tests, build and four-account local API pilot passed. Proxy redaction deferred to deployment.
- [x] Task 6 — Build the listening page and preserve the sign-in return path. d50dcdb and accb9c1. Both reviews, 61 frontend tests, build, phone-width registration, both login routes and uninterrupted v1 to v2 browser checks passed.
- [x] Task 7 — Add owner sharing controls. 654dbad. Both reviews, 66 frontend tests, build and two-session creator and listener walkthrough passed.
- [x] Task 8 — Create personal workspaces. 894a377. Spec and quality approved. Backend build and 62 tests passed.
- [x] Task 9 — Default uploads to the personal workspace. 5b21664 and aefabc6. Both reviews, 44 frontend and 63 backend tests and builds passed.
- [x] Task 9a — Store version-specific listener comments. 0c0c2db. Both reviews, 70 backend tests and build passed. Concurrent sample upload accepted two v1 posts and rejected four stale drafts with 409.
- [x] Task 9b — Store song-level reactions. 2720a74. Both reviews, 72 backend tests and build passed. Two approved sample accounts verified persisted reactions and separate v2 thread.
- [x] Task 9c — Add feedback to the player and library. 665c46f. Both reviews, 70 frontend tests, build and two-listener sample pilot including draft conflict and removal passed.
- [x] Task 9d — Expose explicit original downloads in the band library. f81d76b. Both reviews, 74 backend and 71 frontend tests and builds passed. Verified both original downloads byte-for-byte, 403 on removal in the same tab and continued approved playback.
- [x] Task 9e — Keep audio playing across DemoRoom screens and browser tab switches. 7444512, 2720def and 33b94e8. Both reviews, 79 frontend tests, build and Chromium tab, Account, return and leave checks at desktop or phone widths passed. Physical phone background suspension remains a pilot check.
- [x] Task 9f — Lead with the band list, move creation behind a button and let owners rename bands. 4cf1d37. Both reviews, 75 backend and 81 frontend tests and builds passed. Verified list-first layout, create dialog, rename, invitation, favourite and upload destination on sample accounts.
- [x] Task 9g — Style **Room** in the DemoRoom wordmark with the existing orange accent. Keep **Demo** in the standard text colour and preserve the accessible name DemoRoom. Verify contrast in both themes on desktop and mobile. 8ee1d88. Both reviews, 81 frontend tests, build and computed styles at 390 and 1366 px passed.
- [x] Task 9h — Add an optional bio and instrument selection to Account. 9927cb5 and 104d64f. Both reviews, 76 backend and 83 frontend tests, builds and keyboard, mobile, custom instrument and re-login checks passed.
- [x] Task 9i — Choose instruments on joining and show band lineups with clickable member profiles. e76593a, 0d88c6e, b34f54c and fae6cec. Both reviews, 77 backend and 85 frontend tests and builds passed. Verified two bands, three accounts, opt-ins, keyboard navigation, acceptance and removal.
- [x] Task 9j — Create and save private single, EP and album drafts. cd525e9. Both reviews, 78 backend and 86 frontend tests and both builds passed. Browser checks covered all types, editing, empty drafts, read-only access and membership removal.
- [x] Task 9k — Arrange tracklists, select mixes and edit cover art. 68524eb and 578751b. Both reviews, 86 backend and 90 frontend tests, both builds and the sample browser pilot passed. Restart recovered the same draft and cover bytes.
- [x] Task 9l — Preview releases in streaming-service layouts on phone and desktop. 525394f, f4793d2 and 7cef1fb. Both reviews, 89 backend and 94 frontend tests, both builds and Chromium sample release checks at 390 and 1366 px passed.
- [x] Task 9m — Add right-click and long-press menus to bands, demos, versions, members, releases and tracks. 740b0f4 and c4e4b65. Both reviews, 89 backend and 109 frontend tests, both builds and Chromium simulated touch and keyboard checks passed. Physical device verification is open below.
- [x] Task 9n — Show clickable usernames and profile pictures beside private and shared comments. b10ec54 and 8f2940f. Both reviews, 93 backend and 114 frontend tests, both builds and Chromium author/photo checks passed.
- [x] Task 9o — Right-click or long-press to react with emojis, reply, or edit and delete your own comments. 16a2ffe, 656c1d2 and 04d8c0f. Both reviews, 106 backend and 118 frontend tests, both builds and two-account desktop/mobile-width Chromium smoke passed.
- [x] Task 10 — Package the single-host deploy and run local restart smoke checks. b684d0a and d769309. Both reviews, 106 backend and 122 frontend tests, both builds, Docker image build, graceful restart and two-copy backfill passed with generated audio.
- [x] Review the full branch, run both suites and builds, and record pilot verification. Follow-ups 479a7db, 25af7d5, 8998468 and b44c6c9 passed final review. Final verification passed 112 backend tests, 123 frontend tests, both builds, the Docker graceful restart and backfill smoke, and automated Chromium sample checks.

Mark each task complete after implementation, spec review and code-quality review. Record the commit and verification notes as work proceeds. Run the human pilot with consenting listeners and sample recordings when a reachable environment is available. Hosting and any paid services require separate approval.

### Revised execution order, 15 December

After Task 4, implement Task 8 and the account and band features below before Task 9. Then resume Tasks 5–7, 9a–9o and 10. Run each task through test-first implementation and independent specification and quality reviews.

- [x] Account and band API. Persist the favourite per account. Restrict selection to current band memberships. Support invitations by account ID, acceptance, decline, leaving and owner removal. Protect personal spaces and the owner's membership. Clear stale favourites. 1e134a0. Both reviews, 63 backend tests and build passed.
- [x] Account and band UI. Show identity, account ID, sign-out, band memberships, invites, create, leave, member management, favourite selection and band navigation. Open the favourite on the homepage with a personal fallback. Keep a direct route to personal demos and scope demo lists and uploads to the selected workspace.
- [x] Polish the responsive visual design across the library, account, bands, authentication, player and forms. Verify desktop and phone layouts with sample data. 08f07d5. Both reviews, 45 frontend tests, production build and light/dark walkthroughs at 390 and 1366 px passed.

### Implementation checkpoint

Implementation through Task 10 and the final branch review are complete. Physical iOS Safari and Android Chrome menu verification is pending. Use the existing codex/stable-links checkout. The main repository moved to C:/Dev/DemoRoom-App. Local sample preview at http://127.0.0.1:4317 uses a fresh loopback replica set on 27147. Verified sign-in, Home studio favourite, sample playback and desktop/mobile navigation. Continue at the first unchecked item in revised order. Keep sample data separate from real recordings.

- [x] Run the physical Android Chrome menu and playback checks with sample audio.
- [ ] Run the physical iOS Safari menu checks and the human pilot with consenting listeners and sample audio.
- [x] Keep active links and existing listener approvals when a creator leaves or is removed. The creator can revoke those links from Reviews. Library access, new links and approval management require current band membership. MongoDB tests cover both departure paths and requests racing with revocation. An Android emulator confirmed that revoking from Reviews stops playback on focus and removes the revoked track from a shared set while its other track stays available.

Android 17 emulator checks with synthetic audio passed for demo-card and recording-row long-press menus, release without accidental activation, outside-tap dismissal, swipe cancellation and short-tap navigation. Shared listening set playback was verified as an approved listener in Chrome 159 after fixing track replacement. The first track, the second track and the return to the first each started on one tap.

Physical Android 17 and Chrome 159 passed demo and recording menu parity, outside-tap dismissal, release without accidental activation, short-tap navigation, swipe cancellation, and a release track drag-handle gesture that kept the menu closed. The track reordering button worked. An approved listener played two synthetic MP3s in the shared set, switched between them with one tap each, and paused, resumed and stopped playback.

## Review Focus

- A forwarded URL alone grants no playback or metadata.
- Revoked tokens cannot start new requests, including range requests.
- A failed update preserves the previous mix.
- Playback survives publication of a newer take.
- Direct links work after a host restart.

---

## File map and execution

API means backend/. UI means frontend/. Root means the monorepo root. Run npm ci in each package. Use a feature branch. Assign one implementer per task, then a separate reviewer for behaviour and code quality. Record results and resolve findings before moving on. Review the full branch before merging. Run commands from the indicated root. Paths in each row include the tests. Create files marked + and edit the others.

**API · Restrict demo access to current members**  
`src/routes/demoRoutes.ts`, `src/routes/versionRoutes.ts`, `src/routes/commentRoutes.ts`, `src/controllers/demo.ts`, `src/controllers/version.ts`, `src/services/demoService.ts`, `openapi.json`, `tests/api.test.ts`, `tests/services.test.ts`

**UI · Load private recordings on demand**  
`src/app/app.routes.ts`, `src/app/services/version.ts`, `src/app/services/version.spec.ts`, `src/app/demos/demo-versions/demo-versions.ts`, `src/app/demos/demo-versions/demo-versions.html`, `src/app/demos/demo-versions/demo-versions.spec.ts`

**API · Publish completed versions atomically**  
`src/services/demoVersionService.ts`, `src/models/demoVersionModel.ts`, `src/controllers/version.ts`, `tests/services.test.ts`, `README.md`, `src/config/database.ts`, `src/controllers/demo.ts`, `src/services/demoService.ts`, `+src/services/listeningCopy.ts`, `+scripts/backfill-listening-copies.mjs`

**API · Issue and revoke one link per demo**  
`src/models/demoModel.ts`, `src/routes/demoRoutes.ts`, `+src/controllers/sharing.ts`, `tests/api.test.ts`, `openapi.json`

**API · Stream the current mix to approved accounts**  
`src/app.ts`, `+src/routes/sharedRoutes.ts`, `+src/controllers/shared.ts`, `tests/api.test.ts`, `openapi.json`

**UI · Build the mobile listening page**  
`src/app/app.routes.ts`, `src/app/guards/auth.guard.ts`, `src/app/login/login.ts`, `src/app/register/register.ts`, `src/app/services/api-credentials.ts`, `src/app/login/login.spec.ts`, `+src/app/shared/listen.ts`, `+src/app/shared/listen.html`, `+src/app/shared/listen.spec.ts`, `src/index.html`

**UI · Add owner sharing controls**  
`src/app/services/demo.ts`, `src/app/demos/demo-detail/demo-detail.ts`, `src/app/demos/demo-detail/demo-detail.html`, `src/app/demos/demo-detail/demo-detail.spec.ts`

**API · Create a personal library**  
`src/models/bandModel.ts`, `src/services/bandService.ts`, `src/routes/bandRoutes.ts`, `src/controllers/band.ts`, `src/controllers/demo.ts`, `tests/api.test.ts`

**UI · Make solo uploads the default**  
`src/app/services/band.ts`, `src/app/models/demo.ts`, `src/app/demos/demo-create/demo-create.ts`, `src/app/demos/demo-create/demo-create.html`, `src/app/demos/demo-list/demo-list.ts`, `src/app/demos/demo-list/demo-list.html`, `src/app/demos/demo-list/demo-list.spec.ts`, `src/app/demos/demo-create/demo-create.spec.ts`

**Root · Package a persistent single-host deployment**  
`+Dockerfile`, `+.dockerignore`, `+docs/hosting.md`, `+scripts/smoke.mjs`, `backend/src/app.ts`, `backend/src/server.ts`, `frontend/angular.json`, `frontend/src/app/services/api-credentials.ts`, `frontend/src/app/services/auth.ts`, `frontend/src/app/services/demo.ts`, `frontend/src/app/services/version.ts`, `frontend/src/app/services/comment.ts`, `frontend/src/app/services/band.ts`, `frontend/src/app/services/api-credentials.spec.ts`

### Task 1 · Restrict demo access to current members

**Files** — API row 1 above.

**Consumes** — req.user!.sub, BandService.getBandsByUserId(userId), VersionController.requireBandMember

**Produces** — DemoService.getAllDemos(bandIds: string[]): Promise<IDemo[]> using the demo model type. GET /api/demos returns only matching rows.

- [x] Add these Vitest cases to the listed tests. Use the existing mocks and fixtures. Each line gives the case name and core assertion.

```ts
// copied URL
expect(anonymousAudio.status).toBe(401)
// after removal, repeat for detail, versions, audio, comments and comment POST
expect(removed.status).toBe(403)
// member list and empty roster
expect(list.body.map((d: {_id:string}) => d._id)).toEqual([ownDemoId])
expect(empty.body).toEqual([])
// member can listen
expect(audio.status).toBe(200)
```

- [x] Run `npm test` and confirm failure on restrict demo access to current members.
- [x] Pass the caller’s band IDs from getAllDemos to DemoModel.find({bandId: {$in: bandIds}}). Update the existing service mock and list tests.
- [x] Apply authenticateJWT to all demo, version and comment routes. After ID validation reuse requireBandMember on every route with a demo ID. Keep creator checks and existing upload checks. Supply member fixtures to prior success cases.
- [x] Set Cache-Control to private, no-store on audio responses and document bearer requirements and 401/403 responses in openapi.json.
- [x] Run `npm test` and `npm run build`. Expect zero failures and a successful build.
- [x] Commit in API.

```sh
git add src/routes/demoRoutes.ts src/routes/versionRoutes.ts src/routes/commentRoutes.ts src/controllers/demo.ts src/controllers/version.ts src/services/demoService.ts openapi.json tests/api.test.ts tests/services.test.ts
git commit -m "Restrict demo access to current members"
```

### Task 2 · Load private recordings on demand

**Files** — UI row 2 above.

**Consumes** — authGuard, authInterceptor, VersionService.getAudioUrl

**Produces** — VersionService.getAudio(demoId:string, versionNumber:number): Observable<Blob> and DemoVersions.loadAudio(n:number):void

- [x] Add these Vitest cases to the listed tests. Use the existing mocks and fixtures. Each line gives the case name and core assertion.

```ts
// no eager downloads
expect(getAudio).not.toHaveBeenCalled()
// after Load recording
expect(getAudio).toHaveBeenCalledWith(demoId,2)
// destroy fixture
expect(revoke).toHaveBeenCalledWith('blob:mix2')
// failed fetch
expect(button.disabled).toBe(false)
```

- [x] Run `npm test -- --watch=false` and confirm failure on load private recordings on demand.
- [x] Guard home and demo detail with authGuard. Use HttpClient.get with responseType blob for getAudio.
- [x] Replace direct src with a per-version object URL signal map. Keep each audio element mounted. Add Load recording, disable while pending, show retry on failure and leave play under native controls.
- [x] Cancel pending subscriptions on teardown and revoke URLs on replacement, sign-out or destruction. Test with stubbed URL methods.
- [x] Run `npm test -- --watch=false` and `npm run build`. Expect zero failures and a successful build.
- [x] Commit in UI.

```sh
git add src/app/app.routes.ts src/app/services/version.ts src/app/services/version.spec.ts src/app/demos/demo-versions/demo-versions.ts src/app/demos/demo-versions/demo-versions.html src/app/demos/demo-versions/demo-versions.spec.ts
git commit -m "Load private recordings on demand"
```

### Task 3 · Publish completed versions atomically

**Files** — API row 3 above.

**Consumes** — createDemoVersion(demoId,audioPath,changeNote) and demo.currentVersionId

**Produces** — Same signature. A completed upload advances the pointer once.

- [x] Add these Vitest cases to the listed tests. Use the existing mocks and fixtures. Each line gives the case name and core assertion.

```ts
// failed save
expect(reloaded.currentVersionId).toEqual(v1._id)
// simultaneous uploads
expect(new Set(numbers).size).toBe(numbers.length)
expect(current.versionNumber).toBe(Math.max(...numbers))
```

- [x] Run `npm test` and confirm failure on publish completed versions atomically.
- [x] Audit duplicate (demoId,versionNumber) pairs before creating a unique compound index. Stop migration if duplicates exist.
- [x] On a replica set, save version and update the pointer in one Mongo session transaction. Retry write conflicts with a fresh latest lookup. Return 409 on duplicate key and clean up losing uploads only after confirmed abort. Document replica set setup in backend/README.md.
- [x] Generate a separate full-length 128 kbps MP3 with FFmpeg using fixed arguments and stripped metadata before publishing a version. Store privately under listening-copies/<versionObjectId>.mp3. On failure retain the previous current pointer. Remove abandoned and deleted copies. Backfill existing recordings before enabling links. Serve only the matching copy in task 5.
- [x] Apply upload failure handling to both initial and subsequent versions. Preserve files and database state if the transaction commit outcome is unknown. A failed response or post-commit read must not undo a successful publish.
- [x] Exercise concurrency against a disposable replica set in addition to the mocked tests.
- [x] Run `npm test` and `npm run build`. Expect zero failures and a successful build.
- [x] Commit in API.

```sh
git add src/services/demoVersionService.ts src/models/demoVersionModel.ts src/controllers/version.ts tests/services.test.ts README.md src/config/database.ts src/controllers/demo.ts src/services/demoService.ts src/services/listeningCopy.ts scripts/backfill-listening-copies.mjs
git commit -m "Publish completed versions atomically"
```

### Task 4 · Issue and revoke one link per demo

**Files** — API row 4 above.

**Consumes** — authenticateJWT, requireBandMember and requireDemoCreator

**Produces** — PUT /api/demos/:id/share returns {path:string}. DELETE on the same route returns 204. GET returns {path:string|null} for creator only.

- [x] Add these Vitest cases to the listed tests. Use the existing mocks and fixtures. Each line gives the case name and core assertion.

```ts
// repeated enable
expect(second.body.path).toBe(first.body.path)
// member without ownership
expect(member.status).toBe(403)
// re-enable after revoke
expect(fresh.body.path).not.toBe(first.body.path)
expect(list.body[0]).not.toHaveProperty('shareToken')
```

- [x] Run `npm test` and confirm failure on issue and revoke one link per demo.
- [x] Add optional shareToken with select:false and a sparse unique index. Generate 32 random bytes with node:crypto in base64url. Set only if absent via conditional update. Read the stored winner on concurrent enables.
- [x] Implement getShare, enableShare and revokeShare as Express RequestHandlers. Return /s/<token> and use $unset on revoke. Apply all three guards and document routes.
- [x] Store pendingIds and listenerIds as private ObjectId arrays on Demo. Add creator-only GET /api/demos/:id/share/listeners returning {id,username,status}[] and PUT or DELETE /api/demos/:id/share/listeners/:userId for approval or removal. Require a pending request for approval. Clear both arrays on link revocation. Include the active token in conditional request and approval writes so a concurrent revoke or re-enable cannot restore a grant. Test that removing one listener preserves the other and re-enabling restores no grants. Keep all arrays out of ordinary responses.
- [x] Run `npm test` and `npm run build`. Expect zero failures and a successful build.
- [x] Commit in API.

```sh
git add src/models/demoModel.ts src/routes/demoRoutes.ts src/controllers/sharing.ts tests/api.test.ts openapi.json
git commit -m "Issue and revoke one link per demo"
```

### Task 5 · Stream the current mix to approved accounts

**Files** — API row 5 above.

**Consumes** — DemoModel.shareToken and currentVersionId. Reuse relativeAudioPath and audio delivery from version.ts.

**Produces** — GET /api/shared/:token returns {title:string,versionNumber:number,createdAt:string}. GET /api/shared/:token/audio/:versionNumber streams MP3.

- [x] Add these Vitest cases to the listed tests. Use the existing mocks and fixtures. Each line gives the case name and core assertion.

```ts
// repeat for metadata, audio and Range
expect(signedOut.status).toBe(401)
expect(unapproved.status).toBe(403)
expect(pending.status).toBe(403)
expect(removed.status).toBe(403)
// same URL after v2
expect(reopened.body.versionNumber).toBe(2)
expect(Object.keys(reopened.body).sort()).toEqual(['createdAt','title','versionNumber'])
// Range bytes=0-9
expect(slice.status).toBe(206)
// revoked or arbitrary old version
expect(denied.status).toBe(404)
```

- [x] Run `npm test` and confirm failure on stream the current mix to approved accounts.
- [x] Require authenticateJWT for all shared routes. POST /api/shared/:token/request adds the caller once to pendingIds for an active link, returns 202 and reveals no demo details. Rate limit and deduplicate requests. Test repeat submissions and invalidated links.
- [x] Implement resolveShared(token:string,userId:string) in shared.ts. Validate exactly 43 base64url characters and match the current version by both _id and demoId. Check creator, live band membership or listenerIds on each request. Return 403 with only pending:boolean for other accounts. Never grant library access from listenerIds. Use identical 404 responses for missing or revoked access.
- [x] Use authenticated HttpClient playback of the separately encoded listening copy from task 3 for the current version only. Never serve original bytes through the shared route. Reject stale version requests and refresh metadata if publication raced the click. Previously loaded bytes can finish playing. Recheck access for all new requests including Range.
- [x] Set no-store and no-referrer, support byte ranges with Express sendFile and redact token paths at proxy and application. Document the response allowlist.
- [x] Run `npm test` and `npm run build`. Expect zero failures and a successful build.
- [x] Commit in API.

```sh
git add src/app.ts src/routes/sharedRoutes.ts src/controllers/shared.ts tests/api.test.ts openapi.json
git commit -m "Stream the current mix to approved accounts"
```

### Task 6 · Build the mobile listening page

**Files** — UI row 6 above.

**Consumes** — Authenticated metadata and audio paths from task 5

**Produces** — Listen component at /s/:token behind a sign-in guard with refresh():void

- [x] Add these Vitest cases to the listed tests. Use the existing mocks and fixtures. Each line gives the case name and core assertion.

```ts
expect(afterLogin.url).toBe(originalSharePath)
expect(unapproved.querySelector('audio')).toBeNull()
expect(pending.textContent).toContain('Pending')
// refresh during playback
expect(player.src).toBe(originalSrc)
expect(host.textContent).toContain('Play new version')
// revoked
expect(host.textContent).toContain('Demo unavailable')
```

- [x] Run `npm test -- --watch=false` and confirm failure on build the mobile listening page.
- [x] Preserve only a validated local /s/ path with a 43-character base64url token through login, registration and session expiry. Reject external return URLs. On 403 show Request access or Pending and no player. POST only on user action. Give the signed-in requester their own account ID so they can privately confirm it with the creator. Clear loaded audio on logout or access denial. Keep return paths out of login and registration URLs by carrying them in browser navigation state.
- [x] Fetch on open, pageshow and focus. Render title, version, date and native controls. Use the authenticated object URL pattern from task 2. Show Demo unavailable on 404 and Retry on network failure.
- [x] Offer Play new version on change while playing. Switch only on acceptance or a fresh visit. Add a generic title and no-referrer meta tag.
- [x] Run `npm test -- --watch=false` and `npm run build`. Expect zero failures and a successful build.
- [x] Commit in UI.

```sh
git add src/app/guards/auth.guard.ts src/app/login/login.ts src/app/register/register.ts src/app/services/api-credentials.ts src/app/login/login.spec.ts src/app/app.routes.ts src/app/shared/listen.ts src/app/shared/listen.html src/app/shared/listen.spec.ts src/index.html
git commit -m "Build the mobile listening page"
```

### Task 7 · Add owner sharing controls

**Files** — UI row 7 above.

**Consumes** — Task 4 creator endpoints and canEditDemo()

**Produces** — DemoService.share(id:string,method:'GET'|'PUT'|'DELETE'):Observable<{path:string|null}|null>

- [x] Add these Vitest cases to the listed tests. Use the existing mocks and fixtures. Each line gives the case name and core assertion.

```ts
// copy twice
expect(writeText).toHaveBeenLastCalledWith(location.origin + path)
// revoke
expect(host.textContent).toContain('Private')
```

- [x] Run `npm test -- --watch=false` and confirm failure on add owner sharing controls.
- [x] Render Share only for creator. Read existing state on open. Show pending requests and approved listeners with username and stable account ID. Explain that names may repeat and verify the ID with the friend before approval. Wire Approve and Remove to task 4, refresh the list and test both actions. Explain that removing a grant leaves independent band access intact. Copy the absolute URL with selectable text fallback.
- [x] Confirm Stop sharing and clear displayed link only after success. Keep upload on the same demo and refresh displayed version without regenerating the link.
- [x] Run `npm test -- --watch=false` and `npm run build`. Expect zero failures and a successful build.
- [x] Commit in UI.

```sh
git add src/app/services/demo.ts src/app/demos/demo-detail/demo-detail.ts src/app/demos/demo-detail/demo-detail.html src/app/demos/demo-detail/demo-detail.spec.ts
git commit -m "Add owner sharing controls"
```

### Task 8 · Create a personal library

**Files** — API row 8 above.

**Consumes** — Authenticated account ID and existing Band model

**Produces** — PUT /api/bands/personal returns the caller’s private Band. Demo list adds shared:boolean and currentVersionNumber:number|null.

- [x] Add these Vitest cases to the listed tests. Use the existing mocks and fixtures. Each line gives the case name and core assertion.

```ts
// idempotent
expect(repeat.body._id).toBe(first.body._id)
expect(demos.body[0].shared).toBe(true)
```

- [x] Run `npm test` and confirm failure on create a personal library.
- [x] Upsert My demos by ownerId and personal:true with a partial unique owner index for personal bands. Seed memberIds with owner only. Protect with authenticateJWT.
- [x] Project sharing state and version number with a batched currentVersionId lookup. Strip tokens before serialisation.
- [x] Run `npm test` and `npm run build`. Expect zero failures and a successful build.
- [x] Commit in API.

```sh
git add src/models/bandModel.ts src/services/bandService.ts src/routes/bandRoutes.ts src/controllers/band.ts src/controllers/demo.ts tests/api.test.ts
git commit -m "Create a personal library"
```

### Task 9 · Make solo uploads the default

**Files** — UI row 9 above.

**Consumes** — Task 8 fields plus updatedAt:string from Mongo timestamps and the personal band endpoint

**Produces** — BandService.personal():Observable<Band> and DemoList.visibleDemos computed signal

- [x] Add these Vitest cases to the listed tests. Use the existing mocks and fixtures. Each line gives the case name and core assertion.

```ts
// no band setup
expect(formData.get('bandId')).toBe(personalId)
// case insensitive search
expect(component.visibleDemos().map(d=>d.title)).toEqual(['Bass mix'])
```

- [x] Run `npm test -- --watch=false` and confirm failure on make solo uploads the default.
- [x] Default upload to the personal band with an optional existing band selector. Show My demos and Upload demo when empty.
- [x] Filter titles case-insensitively and sort updatedAt descending. Display version, date and sharing state on every row.
- [x] Run `npm test -- --watch=false` and `npm run build`. Expect zero failures and a successful build.
- [x] Commit in UI.

```sh
git add src/app/services/band.ts src/app/models/demo.ts src/app/demos/demo-create/demo-create.ts src/app/demos/demo-create/demo-create.html src/app/demos/demo-list/demo-list.ts src/app/demos/demo-list/demo-list.html src/app/demos/demo-list/demo-list.spec.ts src/app/demos/demo-create/demo-create.spec.ts
git commit -m "Make solo uploads the default"
```

### Task 9a · Keep listener comments separate from private notes

**API files** — Edit src/models/commentModel.ts, src/services/commentService.ts, src/controllers/shared.ts, src/routes/sharedRoutes.ts, tests/api.test.ts and openapi.json.

**Contract** — GET and POST /api/shared/:token/versions/:versionNumber/comments return a list or one item with id, authorName, text and createdAt. POST accepts only text. Apply task 5 authorisation on every call. Serialize comment publication against updates to the current version so a draft cannot be accepted for a stale version.

- [x] In tests/api.test.ts cover legacy notes, a stale draft, denied reads and writes, and author identity from the session.

```ts
expect(shared.body.map((c: {text:string}) => c.text)).toEqual(['Great chorus'])
expect(stale.status).toBe(409)
expect(removed.status).toBe(403)
expect(created.body.authorName).toBe('Ben')
```

- [x] Run npm test in backend and confirm missing routes fail.
- [x] Add audience enum band or listeners. Default missing values and all ordinary comment writes to band. Filter ordinary reads to band or missing. Reject client-supplied audience and author. Use existing trimmed 1–5000 character validation.
- [x] Resolve the current version under the authorised demo. Return 409 on mismatch. Store audience listeners and authenticated user ID. Project username only from user records. Add member-only GET /api/demos/:id/versions/:versionId/listener-comments in src/routes/versionRoutes.ts for historical listener threads. Use the existing version-number lookup scoped to demo.
- [x] Run npm test and npm run build. Confirm both pass and commit as “Separate listener feedback from private band notes”.

### Task 9b · Record one reaction per account and song

**API files** — Create src/models/reactionModel.ts. Edit src/controllers/shared.ts, src/routes/sharedRoutes.ts, src/services/demoService.ts, tests/api.test.ts and openapi.json.

**Contract** — GET, PUT and DELETE /api/shared/:token/reaction return {counts:{like,fire,applause,mindBlown},mine}. PUT accepts {kind} using one of those keys. mine is a key or null.

- [x] Test retry, switch, remove, v2 continuity, invalid kinds and revoked access.

```ts
expect(repeated.body.counts.like).toBe(1)
expect(switched.body.counts).toEqual({like:0,fire:1,applause:0,mindBlown:0})
expect(afterUpload.body.mine).toBe('fire')
expect(cleared.body.mine).toBeNull()
expect(invalid.status).toBe(400)
expect(revoked.status).toBe(404)
```

- [x] Confirm npm test fails before adding the routes.
- [x] Reuse task 5 access checks. Upsert by demoId and session userId with a unique compound index. DELETE removes only the caller’s row. Aggregate counts without exposing other identities. Clean up rows on demo deletion.
- [x] Run npm test and npm run build. Confirm both pass and commit as “Store one changeable song reaction per listener”.

### Task 9c · Put feedback below the player

**UI files** — Create src/app/shared/feedback.ts, feedback.html and feedback.spec.ts in the same folder. Edit src/app/shared/listen.ts and listen.html, plus src/app/demos/demo-versions/demo-versions.ts and demo-versions.html.

**Contract** — Use tasks 9a and 9b on the shared page. In the library show only the member-visible listener thread alongside the separate band discussion.

- [x] Test accessible reaction selection, draft preservation on conflict and removal of private UI after access loss.

```ts
expect(like.getAttribute('aria-pressed')).toBe('true')
expect(textarea.value).toBe('Great chorus')
expect(denied.querySelector('textarea')).toBeNull()
```

- [x] Confirm npm test -- --watch=false fails in frontend.
- [x] Render the four labelled buttons from the spec. Send DELETE for a second tap on the active choice, otherwise PUT. Disable during requests and use returned counts. Keep previous state on network failure.
- [x] Label the thread with the playing version and display the audience notice. Preserve drafts on errors. On 409 prompt the user to listen again and explicitly confirm reuse of their draft. Clear feedback on denial and ignore late responses after navigation.
- [x] Run npm test -- --watch=false and npm run build. Verify the two-listener pilot in the spec. Commit as “Add listener comments and song reactions”.

### Task 9d · Reserve original MP3s for current band members

**API files** — Edit src/routes/versionRoutes.ts, src/controllers/version.ts, src/controllers/shared.ts, tests/api.test.ts and openapi.json.

**UI files** — Edit frontend/src/app/services/version.ts and frontend/src/app/demos/demo-versions/demo-versions.{ts,html,spec.ts}. Cover shared controls in frontend/src/app/shared/listen.spec.ts.

**Contract** — GET /api/demos/:id/versions/:versionId/download returns the selected original as an attachment. The existing versionId parameter is the version number. Only the authenticated band library exposes Download MP3. All shared pages use listening copies.

- [x] Write API tests for both original endpoints (audio and download), including byte ranges, direct URLs, a different band's member and a removed creator. Use two distinct audio fixtures for original and listening copy. Test that the shared page has no download action.

```ts
expect(signedOut.status).toBe(401)
expect(approvedListener.status).toBe(403)
expect(otherBand.status).toBe(403)
expect(removedCreator.status).toBe(403)
expect(member.headers['content-disposition']).toMatch(/^attachment/)
expect(member.body).toEqual(originalBytes)
expect(shared.body).toEqual(listeningCopyBytes)
expect(missingCopy.status).toBe(503)
```

- [x] Confirm failures with npm test in backend and npm test -- --watch=false in frontend.
- [x] Apply authenticateJWT, parameter validation and requireBandMember before both original routes. Resolve the recording by demo ID and version together. Reuse relativeAudioPath, send private no-store headers and name the attachment demo-v<number>.mp3. Never expose storage directories through static hosting.
- [x] Verify that shared playback continues to use the task 3 listening copy and returns 503 when it is missing, without serving the original.
- [x] Add VersionService.downloadOriginal(demoId:string, versionNumber:number):Observable<Blob>. Use an authenticated request on each click, save through a temporary object URL and revoke it. Disable duplicate clicks and handle denial. Suppress native download controls where supported. Treat this as presentation only.
- [x] Run both suites and builds. Verify membership removal with an already open tab. Commit as “Restrict original downloads to the owning band”.

### Task 9e · Keep audio playing across navigation and browser tabs

**Goal** — A musician or approved listener can start a recording, visit Account, Bands or another DemoRoom screen, or switch to another browser tab and keep listening from the same position. The original tab stays open. Browser or operating system suspension may interrupt background playback.

- [x] Write failing tests for library and shared playback across route changes, tab visibility changes and return to the original screen. Verify elapsed time advances without a restart, duplicate audio request or second player.
- [x] Keep the active audio element and its object URL alive in the application shell across route changes. Provide accessible compact controls with title, version, play/pause, seek and stop on other signed-in screens. Opening another demo must not interrupt playback until the user chooses to play it.
- [x] Preserve paused state and playback position on return. Recheck shared access on focus and offer a newer version without interrupting the current take. Keep listener drafts tied to their original version.
- [x] Stop and release audio on explicit stop, sign-out, session expiry, account switch or confirmed access loss. Revoke replaced object URLs. Keep shared playback on listening copies and keep tokens out of navigation URLs outside the shared page.
- [x] Run both suites and builds. With sample audio, verify Account navigation and switching to a second browser tab and back on desktop and mobile. Check pause, resume, replacement, revocation and logout. Record platform limitations, commit and complete both reviews.

### Task 9f · Browse, create and rename bands

**Goal** — Make the band list the main content of the Bands screen. The owner can rename a band from this screen. The band name is currently the only editable profile field.

- [x] Test that Bands opens with the membership list and no visible name field. Place a **Create band** button to the right of the Bands heading, keeping it accessible on small screens and when the list is empty.
- [x] Open the creation form in a dialog only when the button is activated. Focus the name field, support Cancel and Escape, return focus to the button on cancellation and show the new band in the list after creation.
- [x] Write failing API and UI tests for owner edits, cancellation, invalid names, denied edits by other members and outsiders, and protection of the personal workspace.
- [x] Add authenticated PATCH /api/bands/:id. Require the current owner and a non-personal band in the update filter. Accept only name, trimmed to 1–60 characters. Reject attempts to change ownership, membership, invitations or personal status. Document the endpoint.
- [x] Show Edit band only to the owner. Prefill the current name, provide Save and Cancel, prevent duplicate submissions and preserve the draft on errors.
- [x] Verify the saved name appears in Bands, invitations, the band library, the favourite homepage and upload destinations. Preserve the band ID, favourites, members, demos and existing links.
- [x] Run both suites and builds, check owner and member views on desktop and mobile, commit and complete both reviews.

### Task 9h · Edit your musician profile

**Goal** — From Account, add a short About me bio and select the instruments you play. Both fields are optional and private to the account by default.

- [x] Write failing API and UI tests for existing accounts with no profile, selecting several instruments, custom entries, editing, clearing, cancelling, saving across sign-ins and preventing cross-account access.
- [x] Store the bio and instruments on the user record. Read and update only the signed-in account through an authenticated profile endpoint. Validate lengths, trim entries, remove duplicates and reject unrelated fields. Keep these details out of band rosters and shared pages.
- [x] Show Edit profile on Account. Offer accessible multi-select options such as guitar, bass, drums, piano, vocals and violin, plus a way to enter an unlisted instrument. Allow removing selections, saving or cancelling. Preserve unsaved edits if saving fails.
- [x] Verify keyboard and mobile use, both themes and persistence after signing back in. Run both test suites and builds, commit and complete both reviews.

### Task 9i · Show who plays what in each band

**Goal** — Open a band to see its current lineup. Select a musician to see their bands and the instruments they play in each. A musician can play bass in one band and sing and play guitar in another.

- [x] Write failing API and UI tests for joining, creating a band, multiple instruments per membership, existing members, editing, profile visibility, leaving, removal and rejoining.
- [x] Ask “What do you play in this band?” when accepting an invitation or creating a band. Require at least one selection to complete the action. Suggest instruments from Account, include vocals and allow custom entries. Save the choices with membership atomically. Keep them independent of the private profile list.
- [x] Let each member edit their own instruments per band. Prompt existing members to fill in missing instruments without interrupting access. Show “Not specified” until they do. Remove the association when membership ends and ask again on rejoining.
- [x] Give every current band member a read-only lineup showing each member and their instruments, including the owner. Keep invitation details and management controls restricted to the owner.
- [x] Make each current member card, including the owner’s, a full-card link to that musician’s profile. Support click, tap and keyboard activation with visible focus. Keep management buttons separate so they never open the profile. Provide a way back to the band lineup.
- [x] Show the selected musician’s display name, instruments in this band, visible memberships and instruments per band. Include their bio and general instruments only if they choose to share them with bandmates. Keep email, account settings and private fields off other members’ views. Use a stable account identifier so duplicate names open the right profile.
- [x] Test card navigation on desktop and mobile, keyboard access, duplicate names, returning to the lineup, separate management actions and direct profile links after membership removal.
- [x] Show mutual bands by default. Let musicians opt in per band to showing other memberships to their bandmates. Exclude personal workspaces and pending invitations. Enforce visibility on the server and keep demos and rosters restricted to members.
- [x] Verify with two bands and three accounts that different instruments appear in the right lineup, visibility updates on removal and private profile details stay private. Check desktop and mobile, run both suites and builds, commit and complete both reviews.

### Task 9j · Create singles, EPs and albums

**Goal** — Start a private release in My demos or a band workspace, save it while incomplete and return to it later.

- [x] Write failing tests for creating, reopening and editing each release type, empty drafts, workspace isolation and loss of membership.
- [x] Add Releases to each workspace. Let the creator set or change the release type, title, artist credit and optional release date. Save drafts without requiring finished tracks or artwork.
- [x] Restrict reading to current workspace members and editing to the release creator while still a member. Enforce access on the server. Keep drafts separate from demo sharing links.
- [x] Run both suites and builds, commit and complete both reviews.

### Task 9k · Arrange tracks and edit cover art

- [x] Write failing tests for saving track order, editing titles, missing tracks, artwork changes, rejected files and unauthorised access.
- [x] Add demos from the same workspace, choose the mix for each track and allow working titles before recordings exist. Support drag and drop, keyboard and touch-friendly move controls, removal and automatic renumbering. Keep release titles and order separate from source demos. Preserve chosen versions when newer mixes arrive.
- [x] Upload, crop, reposition, replace or remove square cover art. Preview the crop before saving. Validate image type, size and dimensions on the server, strip metadata and store artwork privately on persistent storage. Preserve the existing cover if a replacement fails.
- [x] Verify saved edits after reopening, restart persistence and unchanged source recordings. Run both suites and builds, commit and complete both reviews.

### Task 9l · Preview releases on streaming services

- [x] Write failing tests for switching service and screen size, live updates, incomplete releases, long titles, missing art and multi-track ordering.
- [x] Offer Spotify and Apple Music as initial preview styles with phone and desktop views. Show the cover at full and thumbnail sizes, artist, title, release type, date, numbered tracks and available durations. Reflect unsaved edits immediately and preserve them when returning to the editor.
- [x] Label previews as illustrative mockups. Render locally without connecting to a streaming account, sending files to a service or publishing the release.
- [x] Verify a single, EP and album using sample recordings and artwork across both services and sizes. Run both suites and builds, commit and complete both reviews.

### Task 9m · Right-click and long-press actions throughout DemoRoom

**Goal** — Right-click an item to see actions for that specific item. Keep ordinary clicks for opening it. Start with bands and reuse the menu across the app.

- [x] Write failing tests for the selected item, permissions, favourite state, keyboard and touch access, dismissal and focus restoration. Check that opening a menu never navigates or triggers an action.
- [x] On band cards offer Open band, Favourite or Remove from favourites, View members and Upload demo. Offer Edit band and Manage members to owners and Leave band to non-owners. Preserve confirmation before leaving.
- [x] On demos offer Open, Play and creator actions such as Edit, Upload new version and Share. On recording versions offer Play and Download original for current members. On member cards offer View profile and applicable owner management actions.
- [x] On release drafts and tracks offer relevant actions such as Edit release, Preview, Change cover, Choose mix, Move up, Move down and Remove from tracklist. Reuse existing permission checks and handlers. Keep destructive actions separate and confirm consequential changes.
- [x] On mobile, long-press any supported item to open the same menu with the same actions and permissions as right-click. Cancel on scrolling, dragging, early release or touch cancellation. Prevent duplicate menus and suppress the follow-up tap after opening. Keep ordinary taps and track reordering working.
- [x] Test long-press on physical Android Chrome for action parity, dismissal and no accidental navigation or action on release. Verify short taps, scrolling and drag gestures leave the menu closed.
- [ ] Repeat the long-press, short-tap, scroll and drag checks on physical iOS Safari.
- [x] Open the same menu from a visible three-dot button on desktop and touchscreens, or with Shift+F10 or the menu key on a focused item. Support arrow keys, Enter, Escape, outside click and focus return. Position near the pointer or button within the viewport.
- [x] Keep native browser menus outside supported items and on editable fields, selected text and native audio controls. Close menus on navigation. Verify desktop and phone layouts in both themes, run both suites and builds, commit and complete both reviews.

### Task 9n · Identify comment authors with usernames and profile pictures

- [x] Write failing tests for multiple authors, duplicate usernames, missing photos, older comments and revoked access in both private band discussions and listener threads.
- [x] Let users upload, change or remove their profile picture in Account. Validate and resize images, strip metadata and store them privately. Explain that people who can read their comments can see their username and picture.
- [x] Show a small avatar alongside the username on every comment, including earlier versions in the library. Use initials when a photo is missing or fails to load. Preserve comments whose author can no longer be resolved with a neutral avatar and an unavailable-author label.
- [x] Make the avatar (including fallback initials) and username a single accessible link to the author’s musician profile in both private and listener threads. Use the account ID to distinguish identical usernames. Leave unavailable authors unlinked.
- [x] Apply Task 9i visibility rules on the server. A listener with comment access alone sees only the author’s username and avatar. Test photo and name clicks, keyboard navigation, duplicate names, privacy and returning to the same comment without interrupting playback.
- [x] Resolve authors by stored account ID on the server. Respect thread access when serving photos and keep private account fields out of responses. Update the listener composer notice to mention profile pictures.
- [x] Verify desktop and mobile layouts with two accounts, photo changes and fallback avatars. Run both suites and builds, commit and complete both reviews.

### Task 9o · React to comments, reply and manage your own posts

- [x] Write failing API and UI tests for replies, author-only edits and deletion, lost access, version changes and attempts to reply across threads.
- [x] Use the Task 9m menu on comments and replies in private band discussions and shared listener threads. Right-click, long-press, the three-dot button and keyboard access must offer the same actions. Preserve normal profile link taps and text selection.
- [x] Add an accessible emoji picker to the same right-click and long-press menu for comments and replies. Include quick reactions and a More emojis option. Support the three-dot button and keyboard too.
- [x] Show emoji counts beneath the relevant comment and highlight the current user's choices. Selecting the same emoji again removes that reaction. Keep comment reactions separate from song reactions.
- [x] Click or tap the reactions beneath a comment or reply to open a list showing each person’s username, avatar and emoji choices. Allow filtering by emoji and viewing all reactions. Support keyboard activation and return focus on close. Opening the list must leave reactions unchanged. Add or remove reactions through the comment menu.
- [x] Make each username and profile picture (including fallback initials) in the reaction list a single accessible link to that musician’s profile. Reuse Task 9n author links and privacy rules. Test both targets, keyboard activation, duplicate names and returning to the same comment with the reaction list and emoji filter preserved.
- [x] Restrict the list to people with current access to that thread. Keep song reactions anonymous to other listeners. Test multiple people using the same emoji, one person using several emojis, filtering, removal and revoked access.
- [x] Test with two accounts in private and shared threads. Verify counts persist after refresh, repeated requests never double-count, lost access blocks reads and writes, and deleted comments cannot receive reactions.
- [x] Offer Reply to anyone who can post in the thread. Show who they are replying to, allow cancellation and group replies with the original comment. Keep replies on the same demo, recording version and audience. Preserve drafts if the mix changes.
- [x] Show Edit and Delete only for the signed-in author. Prefill the original text, support Save and Cancel and mark saved changes as edited. Confirm deletion. When replies remain, replace the removed text with a deleted-comment placeholder so other people keep their replies.
- [x] Enforce current thread access and authorship on the server for edits and deletion, including direct API calls. Do not grant editing or deletion of other people's comments to band owners or demo creators.
- [x] Verify with two accounts on desktop and mobile, including a long-press that opens the menu without activating a profile link. Run both suites and builds, commit and complete both reviews.

### Task 10 · Package a persistent single-host deployment

**Files** — Root row 10 above.

**Consumes** — Production HTTPS origin, Mongo replica set, JWT configuration and persistent uploads mount

**Produces** — Single image with Angular SPA fallback excluding /api and the existing Express API

- [x] Add these smoke checks to the local deployment script. Use generated sample recordings and disposable accounts. Each line gives the core assertion.

```ts
// node smoke script, using node:assert/strict
assert.equal(deepLink.status,200)
assert.equal(unknownApi.status,404)
assert.equal(afterRestart.versionNumber,2)
```

- [x] Run `node scripts/smoke.mjs` and confirm failure on package a persistent single-host deployment.
- [x] Create frontend/proxy.conf.json and wire it into angular.json. Use relative /api paths and a local Angular proxy to port 3000. Update interceptor and service URL fixtures together. Serve built browser files from Express. Keep /api failures out of the SPA fallback.
- [x] Install FFmpeg in the runtime image. Mount private persistent storage for listening-copies alongside uploads, exclude both directories from image builds and verify backfill before cutover. Build both lockfiles in separate stages. Exclude secrets, uploads and node_modules. Run from /app/backend with /app/backend/uploads mounted. Document proxy limits above 50 MiB, HTTPS, log redaction, backup and restore. Verify the bundled recordings are appropriate for the deployment. Real recordings belong on the private volume. Verify membership removal and the favourite fallback after deployment.
- [x] Run docker build -t demoroom . and node scripts/smoke.mjs against staging using sample data. Restart the container between v2 upload and reread. Complete the separately tracked physical-device and human pilot checks before real recordings.
- [x] Run `node scripts/smoke.mjs` and `docker build -t demoroom .`. Expect zero failures and a successful build.
- [x] Commit in Root.

```sh
git add frontend/proxy.conf.json frontend/src/app/services/*.spec.ts frontend/src/app/demos/*/*.spec.ts Dockerfile .dockerignore docs/hosting.md scripts/smoke.mjs backend/src/app.ts backend/src/server.ts frontend/angular.json frontend/src/app/services/api-credentials.ts frontend/src/app/services/auth.ts frontend/src/app/services/demo.ts frontend/src/app/services/version.ts frontend/src/app/services/comment.ts frontend/src/app/services/band.ts frontend/src/app/services/api-credentials.spec.ts
git commit -m "Package a persistent single-host deployment"
```
