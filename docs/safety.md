# Safety model

## Safety invariants

FileNest maintains these invariants:

- A scan is read-only.
- No cleanup plan contains a delete action.
- No destination is overwritten.
- Every operation is journaled before filesystem mutation.
- A planned source must still match its recorded size and BLAKE3 hash.
- A source and destination must remain inside the approved scan root.
- The nearest existing destination ancestor must resolve inside that root.
- Verified copy/remove fallback removes the source only after the copied bytes are flushed, synchronized, and hashed.
- Undo never overwrites an occupied original path.
- Undo refuses a destination whose content changed.

## Data handling

File contents are read locally for categorization metadata and exact hashing. FileNest has:

- no analytics SDK
- no telemetry endpoint
- no account system
- no cloud storage
- no external AI provider
- no network API

The local SQLite database contains absolute paths and filenames. It resides in the platform application-data directory and is excluded from Git.

## Path and traversal controls

- Selected roots are canonicalized.
- Scanner link following is disabled.
- Traversal stays on the selected filesystem.
- Hidden and Windows system attributes are excluded by default.
- Source paths are canonicalized again at execution time.
- Parent-directory components are rejected in planned destinations.
- Existing destination ancestors are canonicalized to detect links or junctions that escape the approved root.
- The operation engine checks for a destination conflict immediately before moving.

These checks reduce accidental and crafted path escapes. They do not eliminate every time-of-check/time-of-use race against a malicious process with the same user permissions.

## Failure handling

### Source changed

Execution stops before mutation and records a failed journal entry.

### Destination occupied

Execution stops without overwriting the destination.

### Rename fails

FileNest attempts a verified copy through a unique partial path. If verification fails, the partial file is removed and the source remains.

### Source removal fails after copy

The new destination is removed where possible and the original source remains. The operation is reported as failed.

### Crash or power loss

Pending journal entries are reconciled at next startup:

- source present, destination absent: failed, no move detected
- source absent, verified destination present: completed
- both present: failed, neither is deleted
- neither present: failed and surfaced for review

### Undo conflict

Undo stops if the original path is occupied, the moved file is missing, or its hash changed.

## Known limitations

1. **Same-user adversary:** FileNest is a safety-oriented utility, not a sandbox against malicious software running as the same Windows user.
2. **TOCTOU races:** validation and mutation are adjacent but not one indivisible operating-system transaction.
3. **Code signing:** local and CI installers are unsigned until a trusted signing certificate is configured.
4. **Storage reclamation:** FileNest moves potential duplicates into review folders. It does not delete them or promise immediate disk-space recovery.
5. **Exact duplicates only:** visually similar photos, transcoded videos, and semantically equivalent documents are not grouped.
6. **Local metadata database:** anyone with access to the Windows user profile may be able to inspect local indexed paths.
7. **Windows-first verification:** macOS and Linux bundles have not been release-verified.
8. **No OCR or content search:** FTS5 currently indexes filenames and paths, not document contents.
9. **Cloud placeholders:** OneDrive placeholders are handled through ordinary filesystem behavior; provider-specific hydration policies are not controlled by FileNest.

## Security reporting

For a private vulnerability report, open a GitHub security advisory rather than posting sensitive paths or personal files in a public issue.
