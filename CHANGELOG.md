# Changelog

All notable changes to FileNest are documented here.

## 0.1.1 - 2026-07-12

### Changed

- Replaced the enterprise-dashboard layout with a distinctive desktop-native file-care workspace
- Added an editorial home composition, visual storage orbit, horizontal command switcher, and asymmetric review surfaces
- Reworked duplicate review with expandable path disclosure and clearer reclaimable-space context
- Added a three-step cleanup-plan explanation while preserving explicit approval and move-only execution
- Improved responsive containment, compact-window navigation, settings density, path readability, and keyboard focus states
- Refreshed the public screenshot and raised verified frontend line coverage to 93.33%

## 0.1.0 - 2026-07-12

### Added

- Windows-first Tauri 2 desktop application with a React and TypeScript interface
- User-selected folder scanning with link traversal disabled
- File categorization, stale and large-file insights, and exact duplicate detection
- Size-prefiltered, bounded streaming BLAKE3 hashing with Rayon parallelism
- Move-only cleanup plans with explicit action selection
- SQLite snapshots, Unicode FTS5 filename/path search, settings, and operation journal
- Journaled execution, conservative move/undo recovery states, and integrity-checked undo
- Approved-root persistence and legacy migration for journal scope validation
- Windows same-volume rename enforcement with fail-closed cross-volume handling
- User-confirmed clearing of local scan, search, plan, and journal metadata
- Fictional browser demo, public screenshot, architecture and safety documentation
- Reproducible synthetic scanner benchmark
- Windows CI and NSIS installer artifact build

### Known limitations

- Installer is not code-signed
- Exact duplicates only; no perceptual matching or document-content search
- Windows is the only release-verified platform
- Same-user malicious race resistance is not a security guarantee
