use std::{env, fs, path::PathBuf, time::Instant};

use filenest_lib::{model, scanner};
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct BenchmarkResult {
    benchmark: &'static str,
    version: &'static str,
    platform: String,
    architecture: String,
    processor: String,
    generated_at: String,
    synthetic_files: usize,
    synthetic_bytes: u64,
    repeats: usize,
    duplicate_groups: usize,
    duplicate_bytes: u64,
    durations_ms: Vec<f64>,
    median_ms: f64,
    p95_ms: f64,
    median_files_per_second: f64,
    scope: &'static str,
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let (file_count, repeats, output) = parse_arguments()?;
    let corpus = tempfile::tempdir()?;
    create_corpus(corpus.path(), file_count)?;
    let synthetic_bytes = directory_bytes(corpus.path())?;

    let mut durations = Vec::with_capacity(repeats);
    let mut latest = None;
    for _ in 0..repeats {
        let started = Instant::now();
        let result = scanner::scan(model::ScanRequest {
            roots: vec![corpus.path().to_path_buf()],
            include_hidden: false,
            stale_days: 180,
            large_file_threshold: 500 * 1024 * 1024,
        })?;
        durations.push(started.elapsed().as_secs_f64() * 1_000.0);
        latest = Some(result);
    }
    durations.sort_by(f64::total_cmp);
    let scan = latest.expect("at least one benchmark repeat");
    let median_ms = percentile(&durations, 0.50);
    let result = BenchmarkResult {
        benchmark: "synthetic local scan and duplicate detection",
        version: env!("CARGO_PKG_VERSION"),
        platform: env::consts::OS.to_string(),
        architecture: env::consts::ARCH.to_string(),
        processor: env::var("PROCESSOR_IDENTIFIER").unwrap_or_else(|_| "unknown".to_string()),
        generated_at: chrono::Utc::now().to_rfc3339(),
        synthetic_files: file_count,
        synthetic_bytes,
        repeats,
        duplicate_groups: scan.duplicate_groups.len(),
        duplicate_bytes: scan.duplicate_bytes,
        durations_ms: durations.clone(),
        median_ms,
        p95_ms: percentile(&durations, 0.95),
        median_files_per_second: file_count as f64 / (median_ms / 1_000.0),
        scope: "In-process Rust scan of a generated local corpus. Excludes UI, SQLite persistence, installer startup, and real-user disk distributions.",
    };
    let json = serde_json::to_string_pretty(&result)?;
    if let Some(path) = output {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&path, format!("{json}\n"))?;
        println!("wrote {}", path.display());
    }
    println!("{json}");
    Ok(())
}

fn parse_arguments() -> Result<(usize, usize, Option<PathBuf>), Box<dyn std::error::Error>> {
    let mut file_count = 10_000;
    let mut repeats = 5;
    let mut output = None;
    let mut arguments = env::args().skip(1);
    while let Some(argument) = arguments.next() {
        match argument.as_str() {
            "--files" => file_count = arguments.next().ok_or("--files needs a value")?.parse()?,
            "--repeats" => repeats = arguments.next().ok_or("--repeats needs a value")?.parse()?,
            "--output" => {
                output = Some(PathBuf::from(
                    arguments.next().ok_or("--output needs a path")?,
                ))
            }
            _ => return Err(format!("unknown argument: {argument}").into()),
        }
    }
    if !(100..=250_000).contains(&file_count) {
        return Err("--files must be between 100 and 250000".into());
    }
    if !(1..=20).contains(&repeats) {
        return Err("--repeats must be between 1 and 20".into());
    }
    Ok((file_count, repeats, output))
}

fn create_corpus(root: &std::path::Path, file_count: usize) -> std::io::Result<()> {
    for index in 0..file_count {
        let directory = root.join(format!("batch-{:02}", index % 32));
        fs::create_dir_all(&directory)?;
        let content_seed = if index > 0 && index % 20 == 0 {
            index - 1
        } else {
            index
        };
        let size = 1_024 + (content_seed % 127) * 16;
        let mut bytes = vec![0_u8; size];
        for (offset, byte) in bytes.iter_mut().enumerate() {
            *byte = ((content_seed.wrapping_mul(31) + offset) % 251) as u8;
        }
        let extension = match index % 8 {
            0 => "pdf",
            1 => "png",
            2 => "zip",
            3 => "mp4",
            4 => "txt",
            5 => "exe",
            6 => "json",
            _ => "bin",
        };
        fs::write(
            directory.join(format!("synthetic-{index:06}.{extension}")),
            bytes,
        )?;
    }
    Ok(())
}

fn directory_bytes(root: &std::path::Path) -> std::io::Result<u64> {
    let mut total = 0_u64;
    for entry in walkdir::WalkDir::new(root)
        .into_iter()
        .filter_map(std::result::Result::ok)
        .filter(|entry| entry.file_type().is_file())
    {
        total += entry.metadata().map_err(std::io::Error::other)?.len();
    }
    Ok(total)
}

fn percentile(sorted: &[f64], fraction: f64) -> f64 {
    let index = ((sorted.len() - 1) as f64 * fraction).round() as usize;
    sorted[index]
}
