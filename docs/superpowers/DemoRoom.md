# DemoRoom • One song, one link

**The promise** — Upload a demo once, send a link to the group chat and keep using that link through every revision. Friends sign in on their phones and request access once. The creator approves each listener for this demo and future revisions. The musician keeps the files, history and sharing controls in a private library.

[Stable-link plan](plans/2026-12-14-stable-links.md) · [Private listening follow-up](plans/2026-12-24-private-listening.md)

## First release

1. **My demos** opens after sign-in. Start with an empty state and Upload demo. Give solo musicians a personal workspace automatically using the existing band model. Never ask them to invent a band. Each row shows title, version, last update and sharing status. Search by title and sort newest first.
2. **Share** starts off. The creator enables sharing and copies the link. Forwarding it lets someone ask for access. The creator can approve or remove one listener without changing the URL for others. Approved listeners can play a listening copy. Only current band members get the original MP3 download. Copying again returns the same URL. Stop sharing invalidates it. Re-enabling creates a fresh link.
3. **Listen** opens `/s/<token>`. Return to that link after registration and sign-in. Until approved, show only Request access or Pending. Once authorised, show title, version, date and native player. Keep other demos, old mixes, private comments and change notes off this page. Use a generic link preview. Display a neutral unavailable message for a disabled link.
4. **Upload new version** goes on the existing demo. Keep the old recording available until the new upload succeeds. Reopening or refreshing the original link now plays the new take. A listener halfway through v1 finishes uninterrupted. Recheck on tab focus and offer “Play new version” without replacing playing audio automatically.

### Downloads

Only current members of the band that owns a demo can download original MP3s from its version history. Check membership on each request. Owning a demo, having a listener grant or belonging to a different band is insufficient. Personal workspace owners are members of their own workspace.

The shared player uses a separately encoded listening copy. It offers no Download button. Anyone who can play audio may still capture or save that copy. Removing someone stops future original downloads but cannot recall files already saved.

Pilot check — A member can download the exact v1 and v2 originals. An approved listener can play, comment and react but cannot fetch either original even with a copied URL. Remove the member while retaining listener access and repeat the check.

### Listener feedback

Approved listeners, band members and the creator can comment and react on the shared page. Show “Everyone with approved access can see your name and comment” above the composer. Existing band notes remain private. Show the creator the same listener thread in the library for each version.

**Comments follow the mix.** A note about the drums on v1 stays on v1. If v2 arrives while someone is typing, keep their draft and ask them to review the new mix before posting. Never silently move a comment.

**Reactions follow the song.** Offer ❤️ Like, 🔥 Fire, 👏 Applause and 🤯 Mind blown below the player. One reaction per account per demo. Tap again to remove or choose another to switch. Show totals and highlight your own choice. Other listeners see counts only. Reactions survive version changes.

Pilot check — Have one friend post a comment and like v1. Verify another approved listener sees both but no private notes. Upload v2. The like remains, the new thread is empty and the creator can find the v1 comment. Remove a listener and verify all feedback endpoints deny them.

### Shared constraints

Keep Angular, Express, MongoDB and MP3 uploads. Preserve existing version numbers and old comments.
Use sample recordings until access checks and playback pass together.

**Optional personal listen-only links.** The creator of a personal demo can explicitly issue a separate revocable `/listen/…` link. It permits signed-out playback of the current listening copy and reveals only title, version number and version date. This exception never applies to band demos, approval links, listening sets, comments, reactions or original downloads. Existing links keep their approval requirements.

### Private room contract

Demos start private. Only the creator can enable or revoke sharing. Every listener must sign in. Only the creator, current band members and approved listener accounts can play the shared demo.
When the creator leaves or is removed from a band, active links and existing listener approvals continue to work. The creator can stop sharing from Reviews. Library access, new links and approval management require current band membership.
A link belongs to a demo. Resolve currentVersionId on every fresh visit. A failed upload must leave the previous version playable.

Use a high-entropy share token unrelated to the demo ID. Keep it out of analytics, referrers, access logs and ordinary API responses. Authorised members retain history. Do not rely on obscurity of existing public endpoints. Restrict those before shipping. Revocation blocks new requests but cannot recall downloaded bytes.

## Hosting decision

Start with one HTTPS origin, a Node service serving the compiled Angular app, a persistent volume mounted at the backend uploads directory and a managed MongoDB database. This reuses the existing 50 MiB upload cap and relative paths. Single-instance only until private object storage replaces local disk. Keep the public domain stable across provider changes. Choose the domain, hosting provider and monthly budget before provisioning.

Inventory existing Mongo records and local uploads separately. A Git import cannot migrate an external database or untracked recordings. Back up both, restore into staging and verify every current pointer before cutover. Keep the previous host available for rollback with writes frozen. Never revert to publicly readable legacy endpoints.

## Prove it works

Send one link to two friends on different phones. Have them open it signed out, sign in, request approval, receive approval, play and scrub v1, then reopen the same message after v2. Forward to a third account and verify no metadata or audio is available. Remove one friend and verify only that friend loses access. Test an interrupted v3, a service restart and revocation. Pass only if both hear v2 without a replacement URL, no unrelated file is visible and the revoked link stops working. Repeat with three musicians and ask whether they reused a link for a real revision within a week.

## Review and listening sets

Listeners can attach playback times to comments and jump back to those moments. The creator’s review inbox groups feedback by version. Publishing another mix ends the current review.

Members can switch between mixes at the same position and restore an older recording as the next version. Restoring requires the same membership as uploading. It creates a new original and listening copy. The URL, approvals and song reactions survive. Comments and pinned release tracks stay with their existing versions. A concurrent change to the current mix cancels the restore.

A creator can arrange up to 30 of their shared demos from current workspaces into a set. The link never grants access to a demo. Check each track for each listener, including during continuous playback. Keep existing set access after the creator leaves a band while each demo is still shared. To edit a set, remove any unavailable tracks first.

## Decisions after the pilot

- If people share whole sessions, add folders with inherited read-only links and a playlist player. Explain exactly which future uploads become visible.
- If bands need collaborators outside their current membership, evaluate named editor invitations and owner-controlled removal.
- If mobile playback or storage costs become limiting, migrate bytes to private object storage behind the same URL contract. Keep permanent links independent of expiring media URLs.
