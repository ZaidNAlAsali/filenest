# Security policy

## Reporting a vulnerability

Please use GitHub's private vulnerability-reporting feature for this repository. Do not include personal filenames, local paths, file contents, or credentials in a public issue.

Include:

- affected FileNest version or commit
- Windows version
- minimal reproduction using synthetic files
- expected and observed safety behavior
- whether any source or destination was modified

## Supported versions

FileNest is currently pre-1.0. Security fixes are applied to the latest release only.

## Scope

High-priority reports include unintended deletion, overwrite, approved-root escape, link/junction traversal, unsafe rollback, operation-journal inconsistency, IPC capability escape, and exposure of local indexed metadata.

Code-signing reputation and attacks by a malicious process already running with the same Windows-user permissions are documented limitations rather than guarantees of the current release.
