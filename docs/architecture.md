# Architecture

## Design goals

FileNest is designed around three properties:

1. **Locality:** file contents remain on the computer.
2. **Explicit control:** scanning is read-only and mutations require selected plan actions.
3. **Recoverability:** approved operations are journaled and undo is integrity-checked.

## Components

### React control plane

The React and TypeScript interface owns presentation and transient interaction state. It displays scan summaries, duplicate groups, cleanup plans, search results, settings, and operation history. Browser mode uses fictional fixtures strictly for UI testing and screenshots.

The webview does not receive a general filesystem capability. Its only native plugin permission opens the operating-system folder chooser.

### Tauri command boundary

Commands expose narrow data operations:

- Discover known folders
- Scan selected roots
- Read the latest scan
- Create and execute a cleanup plan
- Search the latest index
- List and undo operations
- Read and save scan settings

Blocking traversal, hashing, and file operations run through Tauri's blocking task runtime rather than the UI thread.

### Scanner

The scanner canonicalizes each selected root and traverses with:

- link following disabled
- same-filesystem boundaries
- hidden/system filtering by default
- issue collection instead of whole-scan failure

Metadata is collected first. Files are grouped by size, and only groups with at least two members are streamed through BLAKE3. Hashing is parallelized through Rayon while each file is read with a bounded 1 MiB buffer.

### Planner

The planner emits `PlannedMove` values only. It prioritizes:

1. Verified duplicate copies
2. Stale installers and archives
3. Loose categorized files

Destinations remain beneath the source's approved root under `FileNest Review`. Existing and reserved names receive deterministic suffixes rather than being overwritten. Files already beneath a case-insensitive `FileNest Review` path are excluded from future plans.

### Operation engine

Execution is deliberately pessimistic:

1. Write a pending journal row.
2. Canonicalize and validate the approved root and source.
3. Validate destination containment, parent traversal, and nearest existing ancestor.
4. Reject occupied destinations.
5. Recheck source size and BLAKE3.
6. Rename atomically when possible.
7. Otherwise copy to a unique partial file, flush and sync, verify BLAKE3, rename into place, and remove the source.
8. Mark the journal row complete or failed.

Undo performs the same destination-occupancy and integrity checks in reverse. It refuses to overwrite the original path or restore bytes that changed after cleanup.

At startup, pending rows are reconciled conservatively. A verified destination with no source is marked complete; ambiguous states are marked failed without deleting either copy.

### SQLite and FTS5

SQLite stores:

- The latest 20 serialized scan snapshots
- Indexed filename/path metadata
- Unicode FTS5 search rows
- Cleanup plans
- Operation journal entries
- Scan settings

Connections enable foreign keys, WAL mode, and a five-second busy timeout. Absolute paths stay in the local application database and are not written to repository fixtures or remote telemetry.

## Trust boundaries

```text
User choice
   │
   ▼
Native folder picker ──► Typed command payload
                            │
                            ▼
                    Rust validation boundary
                       │              │
                       ▼              ▼
                  Selected roots   Local SQLite
```

The operating-system account remains the ultimate authority. FileNest is not intended to isolate files from another malicious process running under the same account.

## Important trade-offs

- **Exact duplicates over perceptual duplicates:** fewer false positives and defensible byte identity.
- **Moves over deletion:** storage is not reclaimed until the user makes a separate decision outside FileNest, but recovery is safer.
- **Snapshot plans:** deterministic and reviewable, with strict preflight checks for drift.
- **SQLite over a service:** no daemon, network database, account, or cloud trust boundary.
- **Windows-first:** deeper Windows behavior and installer verification instead of superficial cross-platform claims.
