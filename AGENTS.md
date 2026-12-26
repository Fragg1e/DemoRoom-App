# DemoRoom development

Use [Graphify](https://github.com/Graphify-Labs/graphify) to map the code, then follow the [Ponytail workflow](https://github.com/dietrichgebert/ponytail) for implementation and review.

## Graphify

- Start codebase questions, changes, reviews and audits with a focused graph lookup. From the repository root, run `.\scripts\graphify.ps1 def DemoVersionService`, `.\scripts\graphify.ps1 callers VersionService.downloadOriginal` or `.\scripts\graphify.ps1 query "DemoVersionService"`, substituting the relevant symbol. Use `outline`, `importers` and `tests` to locate related files.
- On a fresh Windows checkout with Python 3.12, run `.\scripts\graphify.ps1 setup` once. The wrapper installs the pinned CLI in an isolated environment and builds the local graph. For explicit `/graphify` requests, use the [project skill](.codex/skills/graphify/SKILL.md) with this wrapper in place of the bare CLI.
- Run `.\scripts\graphify.ps1 update .` when the graph is missing or stale and after source changes. Keep generated output in the ignored `graphify-out/` directory. Respect `.graphifyignore` and use local code extraction by default.
- Verify findings against the actual code and tests. Check route wiring, templates, Gradle and cross-language calls directly. If Graphify is unavailable or misses a relationship, continue with targeted source searches and note material gaps.

## Ponytail

- Trace the user flow through Angular, Android, Rust, Express, MongoDB and audio storage as applicable. Read the existing code and tests before choosing a change.
- Prefer deleting obsolete code, reusing an existing implementation, or using a native browser or framework feature before adding an abstraction or dependency.
- Keep server-side authorization, input validation, file cleanup, compatibility with existing recordings, and accessibility intact. Cover changed access rules, partial failures and concurrent writes with focused regression tests.
- For a diff review, inspect the affected callers and data paths as well as the diff. Prioritize correctness, security, reliability, coverage, performance and simplification in that order. Give a file reference, concrete impact and a fix for each finding.
- For a repository audit, map the entry points and data flow first. Record assumptions, verification results and any coverage limits.

Run the relevant existing checks from the repository root.

```powershell
npm --prefix backend run typecheck
npm --prefix backend test
npm --prefix frontend test -- --watch=false
npm --prefix frontend run build
cargo test --locked --manifest-path desktop/Cargo.toml
```

See the [README](README.md) for setup and the [product direction](docs/superpowers/DemoRoom.md) for the private listening contract.
