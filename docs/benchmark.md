# Benchmark methodology

## Purpose

The benchmark provides a reproducible measurement of FileNest's in-process Rust scanner and exact-duplicate pipeline. It is intended to catch regressions and provide scoped engineering evidence, not to predict every user's scan time.

## Corpus

The benchmark generates a temporary tree with 32 subdirectories. Files vary in size from 1,024 to 3,040 bytes and rotate through common extensions. Every twentieth file repeats the previous file's exact bytes, creating known duplicate pairs. Generation is excluded from measured duration.

The temporary corpus is removed automatically when the process exits.

## Measured path

Each repeat includes:

- directory traversal
- metadata collection
- file categorization
- same-size candidate grouping
- bounded streaming BLAKE3
- Rayon duplicate hashing
- duplicate aggregation and summary calculation

It excludes:

- React rendering
- Tauri IPC
- SQLite persistence
- installer and application startup
- interactive folder selection
- real-user filesystems and cloud-provider behavior

## Reproduce

```bash
cd src-tauri
cargo run --release --example benchmark -- \
  --files 10000 \
  --repeats 5 \
  --output ../docs/benchmarks/windows-10000.json
```

Accepted ranges are 100 to 250,000 files and 1 to 20 repeats.

## Checked-in result

The checked-in Windows x86-64 run contains 10,000 files and five measured repeats:

- Median: 1,983.20 ms
- Measured-run p95: 2,083.42 ms
- Median throughput: 5,042.35 files/second
- Exact duplicate groups: 499

The raw machine-readable result is stored at [`docs/benchmarks/windows-10000.json`](benchmarks/windows-10000.json).

The p95 is calculated over only five repeats and should be read as the upper measured run, not as a statistically robust production service-level percentile.
