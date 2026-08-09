# Security and dependency review

Date: 2026-08-09

## Scope

This review covered the tracked React/Tauri application, native capability configuration, filesystem boundary, operation journal, benchmark fixtures, generated screenshot, dependency locks, and unsigned NSIS installer.

## Verified controls

### Native capability surface

`src-tauri/capabilities/default.json` grants the main window Tauri core defaults and `dialog:allow-open`. FileNest does not grant a frontend filesystem scope, shell execution, process launch, global shortcut, clipboard, HTTP, or opener capability.

The content security policy permits local application resources, Tauri IPC, and inline application styling. It contains no external script, image, font, analytics, or API origin.

### Filesystem mutation boundary

The Rust operation engine verifies:

- selected-root availability and canonical containment
- exact-root deduplication and parent/child root-overlap rejection before traversal
- canonical source containment
- destination lexical containment
- parent-traversal absence
- nearest existing destination-ancestor containment
- destination vacancy, enforced by an atomic Windows no-replace move primitive as well as preflight
- source type, size, and BLAKE3 identity
- Windows same-volume rename enforcement; cross-volume actions are refused without copy/delete fallback
- unchanged destination identity before undo
- original-path vacancy before undo

A pending SQLite journal row is written before mutation. Recovery leaves ambiguous duplicate states in place rather than choosing one destructively.

### Data minimization

No telemetry, account, cloud storage, remote AI, HTTP client, or network API is configured in the FileNest application. The NSIS installer may download Microsoft's WebView2 bootstrapper if the WebView2 Runtime prerequisite is absent. Operations in cloud-synchronized folders can still trigger provider-controlled hydration or synchronization. The public demo and screenshot use fictional `C:\Users\Demo` paths. Repository scans found no API keys, private-key blocks, personal absolute paths, or credential-like assignments.

Local filenames and absolute paths are sensitive metadata. At most 20 scan snapshots are retained; the settings UI can clear scan snapshots, FTS rows, and plans without touching personal files. Operation-journal metadata is retained so completed moves remain undoable. The database remains in the per-user application-data directory and is excluded from source control.

## Dependency results

### npm

On 2026-08-09, safe transitive lock refreshes moved `brace-expansion` to 5.0.9, `nanoid` to 3.3.18, `postcss` to 8.5.26, and `undici` to 7.29.0. `npm ci` and `npm audit --audit-level=high` then completed with zero vulnerabilities in the locked dependency graph.

### Rust

The 2026-07-12 `cargo audit` completed without a vulnerability failure. It reported 17 allowed warnings; that audit was not rerun as part of the 2026-08-09 focused repair:

- Twelve unmaintained or unsound GTK/procedural-macro entries are not present in `cargo tree --target x86_64-pc-windows-msvc`; they come from non-Windows lockfile branches.
- Five unmaintained `unic-*` crates remain transitive through Tauri 2.11.5 → `tauri-utils` → `urlpattern`.

The remaining warnings cannot be removed without replacing or patching upstream Tauri dependencies. They are maintenance warnings rather than a known exploitable advisory in FileNest's own code. They should be rechecked whenever Tauri is updated.

## Installer review

The NSIS installer was produced successfully and installed into an isolated temporary directory. The installed application launched with a responsive window titled `FileNest`; silent uninstall removed the test installation.

Artifact evidence for the locally built 0.1.1 installer:

- Size: 2,939,625 bytes
- SHA-256: `6d2d0b9c69b31ccc9bfff82a766f2b65ce8f737f8fcd591a05c9cc8c1f9d515b`
- Authenticode: not signed

The checksum identifies the locally verified installer attached to the 0.1.1 release. CI artifacts are built independently and may differ byte-for-byte.

## Independent review response

A focused Rust, security/privacy, and recruiter-defensibility review was completed before publication. High-impact findings were addressed by:

- removing the non-atomic cross-volume copy/delete fallback rather than risking deletion races or orphan partial copies
- introducing a persisted `reverting` state so an interrupted undo can be reconciled after restart
- keeping retryable undo conflicts eligible for another safe attempt
- restoring legacy approved roots from saved plans during schema migration where evidence exists
- documenting the current UTF-8 path-storage limitation for non-well-formed Windows UTF-16
- adding user-confirmed scan-data clearing that preserves undo records, and qualifying cloud-synchronization claims

## Residual risks

1. The installer is unsigned and will not have established Windows publisher reputation.
2. A malicious process running as the same user can still race validation and mutation.
3. OneDrive and other cloud placeholder hydration behavior is provider-controlled.
4. Local indexed paths are readable by principals that can access the user's application-data directory.
5. Windows reparse-point behavior has path-level safeguards but still needs dedicated native integration fixtures for broader coverage.
6. Recovery is conservative, but it does not make multiple filesystem operations globally atomic.
7. There is no automatic updater. This avoids an update trust boundary but requires users to obtain future builds manually.

## Release decision

Suitable for public source release and trusted local evaluation with limitations documented. Code signing should be completed before positioning FileNest as a broadly distributed consumer installer.
