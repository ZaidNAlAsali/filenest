# Interview guide

## Thirty-second explanation

FileNest is a Windows-first, privacy-focused desktop organizer. React provides the review workflow, while Rust owns filesystem traversal, exact duplicate hashing, SQLite indexing, cleanup planning, crash-aware journaling, verified moves, and integrity-checked undo. The key design choice is that the app never deletes automatically and revalidates every approved source immediately before mutation.

## Strong discussion areas

### Why Tauri and Rust?

The application needs native filesystem access, bounded streaming I/O, predictable concurrency, installer packaging, and a small desktop shell. Rust makes path and error handling explicit and lets the UI remain isolated behind typed commands. Tauri reuses WebView2 rather than bundling a browser runtime.

### Why BLAKE3?

Exact duplicates require byte identity rather than filename or timestamp similarity. BLAKE3 is fast, incremental, and easy to stream. FileNest first groups by file size so obviously different files are never hashed against each other.

### Why not delete duplicates?

A duplicate can still have contextual value because of its location. FileNest stages copies for review and preserves an operation trail. Safety and trust matter more than maximizing an impressive reclaimed-space number.

### How does undo work?

Each planned move records source, destination, expected size, and expected BLAKE3. A pending journal row is written before mutation. Undo is permitted only for completed entries, when the original path is free and the destination still matches its hash. Otherwise FileNest stops.

### What happens across volumes?

Rename is attempted first. If it fails, FileNest copies into a unique partial path, flushes and synchronizes it, verifies its full BLAKE3, renames it into place, then removes the source. If source removal fails, the destination is removed where possible so the original remains authoritative.

### How are crashes handled?

Startup reconciles pending journal entries. A missing source plus a matching destination is considered complete. Ambiguous states are marked failed without deleting either copy.

### Why SQLite and FTS5?

A local utility does not need an account, daemon, or network database. SQLite provides transactional snapshots and journals in one deployable file. FTS5 gives fast Unicode filename and path search without introducing a search service.

### What is the most important security limitation?

The app prevents accidental path escapes and stale-plan overwrites, but it is not a sandbox against malicious software running as the same Windows user. There is still a narrow validation-to-mutation race, and installers are unsigned until a certificate is configured.

## Evidence to quote accurately

- Rust tests cover scanning, Unicode/Arabic filenames, duplicate detection, path validation, settings, SQLite search, planning, verified execution, changed-source rejection, changed-destination undo rejection, and successful rollback.
- Frontend tests cover dashboard navigation, scan return behavior, explicit plan creation, and approved execution flow.
- The checked-in synthetic benchmark measured 10,000 generated files at a median 5,042.35 files/second on its recorded Windows x86-64 environment.
- CI builds an NSIS installer on Windows.

Do not describe the benchmark as production throughput or the journal as immune to a privileged local administrator.

## Natural next improvements

- Code-signing and update-channel verification
- Native Windows integration tests for reparse points and OneDrive placeholders
- Content extraction and OCR behind explicit opt-in
- Per-action confirmation for sensitive folders
- macOS/Linux path-policy adapters after dedicated verification
