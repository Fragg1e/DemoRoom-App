# DemoRoom design proposal — The working sleeve

A musician sends one link through several takes. Give the song a recognizable sleeve that stays the same while the version label changes. A friend opening it on a phone should immediately know what they can do and which take they hear.

[Dribbble’s 2027 roundup](https://dribbble.com/stories/2026/12/15/top-design-trends-2027) informs three choices. Use UPQODE’s expressive typography for song titles, Heyo’s product branding for the sleeve and Habitat’s emphasis on trust for link permissions. Keep playback and sharing controls in predictable places across visits.

## First prototype — a phone opened from chat

Example content for an approved listener after loading. The bottom player represents the existing shared player, shown once.

~~~text
┌──────────────────────────────────┐
│ DemoRoom                         │
│ ┌──────────────────────────────┐ │
│ │ SHARED DEMO             ╱ ◉  │ │
│ │ Late Train             ╱     │ │
│ │ Version 3 · 18 Dec    ╱      │ │
│ └──────────────────────────────┘ │
│                                  │
│ Version 4 is ready               │
│ [ Play new version ]             │
│                                  │
│ React to the song                │
│ ♡ Like   Fire   Applause   …     │
│                                  │
│ Comments on version 3            │
│ 0:42  Jo · Keep that harmony.    │
│                                  │
├──────────────────────────────────┤
│ ▶  Late Train · v3    0:38 / 3:12│
│ ━━━━━━●────────────────────────  │
└──────────────────────────────────┘
~~~

- On first arrival keep the action visible without scrolling at 360 × 640. Use “Load recording” when a separate play gesture is needed. Once ready, bring attention to the actual player. Remove redundant status cards while retaining an accessible readiness announcement.
- Only show the update row when a new take exists. Leave v3 playing until the listener chooses v4 and it loads. On failure keep v3 and offer a retry. Preserve a draft with its original version and ask for review before posting to another take.
- Keep the existing four reactions and accessible names. Put the audience notice directly above the composer. For personal listen-only visits omit the whole feedback area, including counts.
- Before approval use a generic sleeve with “Private demo” and “Request access”. After requesting show “Pending approval” and keep account verification available. Disabled links show “Demo unavailable”. Never hint at a title through artwork, previews or loading placeholders.

## Creator journey

| Moment | Screen decision | Example copy |
| --- | --- | --- |
| First upload | Compact My demos header with one prominent upload action. Leave search out of the empty state. | Upload your first demo |
| Returning | Scan rows by title, version, date and actual sharing state. Use a small sleeve edge beside each title. Show both link types when both are active. | Late Train · v3 · 18 Dec |
| Share | Put the audience above each copy button. Lead with the approval link and show requests beside it. | Sign-in and approval required. Approved listeners can hear future versions and leave feedback. |
| Personal demo | Separate the optional listen-only control with a rule and explicit audience description. Keep it absent for band demos. | Anyone with this link can listen without signing in. No comments or reactions. |
| Disable | Name the affected link and explain what remains active before confirmation. | Disable approval link? Your listen-only link will still work. |
| Replace mix | Keep Upload new version beside the current take. After success confirm continuity only for active links. | Version 4 is ready. Your existing links still work. |

Keep private band notes apart from listener comments. Retain member-only original downloads in history. Reflect server permissions, including the former creator’s ability to stop sharing from Reviews after leaving a band.

## Visual rules

- Reuse DM Sans, the existing mono stack, theme variables and pressing.svg. Set the listening title in bold at clamp(2rem, 7vw, 4rem). Keep body copy at 1rem and use mono sparingly for time and version numbers.
- Keep the charcoal jacket and orange record. On narrow screens reduce the record to a cropped right edge. For long titles move the graphic above the text before sacrificing a word. Keep the date legible in both themes.
- Use warm paper and thin dividers between sections. Reserve solid orange with dark text for the next primary action. Pair access states with words. Leave the record still and let the playhead carry motion.
- On desktop cap the listening column at 44rem. Allow the library its existing 70rem width. Reserve room for the bottom player, keyboard focus and phone safe area.

## Build and validate

1. Prototype shared/listen.html, sleeves.css and the existing player first. Check request, pending, approved, listen-only, retry and revoked states against shared/listen.spec.ts. Keep existing API, audio storage and player lifetime unchanged.
2. Apply the same hierarchy to demos/demo-detail/demo-share.html and demos/demo-list/demo-list.html. Check private, either link alone and both links together. Verify removing one listener or disabling one link leaves unrelated access intact.
3. Run the [phone pilot](phone-pilot.md) with sample recordings. Ask a creator to send a link that requires approval and explain who can hear it if forwarded. Ask a listener to identify the playing take while a newer one is offered, then switch and find the correct thread.
4. Check 320px width, 200% zoom, keyboard navigation, visible focus, screen reader status updates, 44px touch targets and both themes. Verify the player never covers a focused field. Run the repository checks after implementation.

Scope is the Angular web experience. Keep the [private listening contract](superpowers/DemoRoom.md) authoritative. Native Android, releases and listening sets can adopt the visual rules after the core flow passes the pilot.
