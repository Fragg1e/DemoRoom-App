# Legacy MP3 history

The two files are staged for removal from the next Git revision. The index removal preserves the local files. Advertised GitHub branch and pull-request refs were inspected by ID and matched against local commit trees. That inspection required no fetching or playback of media.

| File | Introduced in original history | Renamed | Imported under the current path |
| --- | --- | --- | --- |
| `sample.mp3` | `65955df`, `requests/sample.mp3` | `393245d`, `recordings/sample.mp3` | `40927b5`, `backend/recordings/sample.mp3` |
| `ratchet-crew.mp3` | `04b6783`, `requests/ratchet-crew.mp3` | `393245d`, `recordings/ratchet-crew.mp3` | `40927b5`, `backend/recordings/ratchet-crew.mp3` |

Both files are present in the latest commit of the five advertised origin branches.

| Origin branch | Commit |
| --- | --- |
| `main` | `27033c2` |
| `windows-native-client` | `69ea2ac` |
| `codex/finish-demo-room` | `f1a2b37` |
| `codex/stable-links` | `afc57e5` |
| `codex/npm-advisories` | `bd5443a` |

The three advertised pull-request heads, `refs/pull/1/head`, `refs/pull/2/head` and `refs/pull/3/head`, point to the three `codex/` commits above. The origin advertised no tags. All five local branch tips contain both files as well. Copies may also exist in forks, clones, cached GitHub views, and downloadable release or build artifacts. These surfaces were outside the ref check.

If redistribution rights cannot be established, coordinate any history rewrite across all affected branches with collaborators. Plan for pull-request refs and indexed copies with the Git host, and inspect release artifacts separately. Retain the source recordings only in authorized private storage. Rewriting and force-pushing change shared history and require a separate release decision.
