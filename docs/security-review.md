# Security and dependency review

Date: 2026-07-12

## Scope

This review covered the tracked React/Tauri application, native capability configuration, filesystem boundary, operation journal, benchmark fixtures, generated screenshot, dependency locks, and unsigned NSIS installer.

## Verified controls

### Native capability surface

`src-tauri/capabilities/default.json` grants the main window Tauri core defaults and `dialog:allow-open`. FileNest does not grant a frontend filesystem scope, shell execution, process launch, global shortcut, clipboard, HTTP, or opener capability.

The content security policy permits local application resources, Tauri IPC, and inline application styling. It contains no external script, image, font, analytics, or API origin.

### Filesystem mutation boundary

The Rust operation engine verifies:

- selected-root availability and canonical containment
- canonical source containment
- destination lexical containment
- parent-traversal absence
- nearest existing destination-ancestor containment
- destination vacancy
- source type, size, and BLAKE3 identity
- copied-byte identity before source removal
- unchanged destination identity before undo
- original-path vacancy before undo

A pending SQLite journal row is written before mutation. Recovery leaves ambiguous duplicate states in place rather than choosing one destructively.

### Data minimization

No telemetry, account, cloud storage, remote AI, HTTP client, or network API is configured. The public demo and screenshot use fictional `C:\Users\Demo` paths. Repository scans found no API keys, private-key blocks, personal absolute paths, or credential-like assignments.

Local filenames and absolute paths are sensitive metadata. They remain in the per-user application-data SQLite database and are excluded from source control.

## Dependency results

### npm

`npm audit --audit-level=high` completed with zero vulnerabilities across 263 audited packages.

### Rust

`cargo audit` completed without a vulnerability failure. It reported 17 allowed warnings:

- Twelve unmaintained or unsound GTK/procedural-macro entries are not present in `cargo tree --target x86_64-pc-windows-msvc`; they come from non-Windows lockfile branches.
- Five unmaintained `unic-*` crates remain transitive through Tauri 2.11.5 → `tauri-utils` → `urlpattern`.

The remaining warnings cannot be removed without replacing or patching upstream Tauri dependencies. They are maintenance warnings rather than a known exploitable advisory in FileNest's own code. They should be rechecked whenever Tauri is updated.

## Installer review

The NSIS installer was produced successfully and installed into an isolated temporary directory. The installed application launched with a responsive window titled `FileNest`; silent uninstall removed the test installation.

Artifact evidence for the locally built 0.1.0 installer:

- Size: 2,939,404 bytes
- SHA-256: `34c25518b348c9d0c959e0a2757ea43a1ede02624f3d840a6b24ae3e0830db1e`
- Authenticode: not signed

The hash is specific to that local build and is not claimed for later CI or release artifacts.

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
