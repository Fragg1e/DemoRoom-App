# DemoRoom development

Follow the [Ponytail workflow](https://github.com/dietrichgebert/ponytail) for implementation and review.

- Trace the user flow through Angular, Express, MongoDB and audio storage as applicable. Read the existing code and tests before choosing a change.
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
```

See the [README](README.md) for setup and the [product direction](docs/superpowers/DemoRoom.md) for the private listening contract.
