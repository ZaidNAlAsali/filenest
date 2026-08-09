use std::{
    collections::HashMap,
    fs::{self, File},
    io::{BufReader, Read},
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

use chrono::{DateTime, Utc};
use rayon::prelude::*;
use uuid::Uuid;
use walkdir::{DirEntry, WalkDir};

use crate::{
    error::{FileNestError, Result},
    model::{
        CategoryTotal, DuplicateGroup, FileCategory, FileRecord, ScanIssue, ScanRequest, ScanResult,
    },
};

const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;

pub fn scan(request: ScanRequest) -> Result<ScanResult> {
    validate_request(&request)?;
    let roots = normalize_roots(&request.roots)?;
    let started_at = Utc::now();
    let stale_cutoff = SystemTime::now()
        .checked_sub(Duration::from_secs(u64::from(request.stale_days) * 86_400))
        .unwrap_or(SystemTime::UNIX_EPOCH);
    let mut files = Vec::new();
    let mut issues = Vec::new();

    for root in &roots {
        let walker = WalkDir::new(root)
            .follow_links(false)
            .same_file_system(true)
            .min_depth(1)
            .into_iter()
            .filter_entry(|entry| entry_is_included(entry, request.include_hidden));

        for entry in walker {
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => {
                    issues.push(ScanIssue {
                        path: error.path().map(Path::to_path_buf),
                        message: "FileNest could not read this location".to_string(),
                    });
                    continue;
                }
            };
            if !entry.file_type().is_file() {
                continue;
            }
            match file_record(
                root,
                entry.path(),
                stale_cutoff,
                request.large_file_threshold,
            ) {
                Ok(record) => files.push(record),
                Err(_) => issues.push(ScanIssue {
                    path: Some(entry.path().to_path_buf()),
                    message: "FileNest could not read this file's metadata".to_string(),
                }),
            }
        }
    }

    let duplicate_groups = find_duplicates(&mut files, &mut issues);
    let total_files = files.len();
    let total_bytes = files.iter().map(|file| file.size).sum();
    let duplicate_bytes = duplicate_groups
        .iter()
        .map(|group| group.reclaimable_bytes)
        .sum();
    let stale_files = files.iter().filter(|file| file.is_stale).count();
    let large_files = files.iter().filter(|file| file.is_large).count();
    let categories = category_totals(&files);

    Ok(ScanResult {
        id: Uuid::new_v4().to_string(),
        started_at,
        completed_at: Utc::now(),
        roots,
        files,
        duplicate_groups,
        issues,
        total_files,
        total_bytes,
        duplicate_bytes,
        stale_files,
        large_files,
        categories,
    })
}

fn validate_request(request: &ScanRequest) -> Result<()> {
    if request.roots.is_empty() {
        return Err(FileNestError::InvalidRequest(
            "Select at least one folder".to_string(),
        ));
    }
    if request.roots.len() > 16 {
        return Err(FileNestError::InvalidRequest(
            "A scan can include at most 16 folders".to_string(),
        ));
    }
    if request.stale_days == 0 {
        return Err(FileNestError::InvalidRequest(
            "The stale-file threshold must be at least one day".to_string(),
        ));
    }
    Ok(())
}

fn normalize_roots(requested_roots: &[PathBuf]) -> Result<Vec<PathBuf>> {
    let mut roots = Vec::with_capacity(requested_roots.len());
    for requested_root in requested_roots {
        let root = requested_root.canonicalize().map_err(|_| {
            FileNestError::InvalidRequest("A selected folder is unavailable".to_string())
        })?;
        if !root.is_dir() {
            return Err(FileNestError::InvalidRequest(
                "Every scan root must be a folder".to_string(),
            ));
        }
        if !roots.contains(&root) {
            roots.push(root);
        }
    }

    for (index, root) in roots.iter().enumerate() {
        if roots
            .iter()
            .skip(index + 1)
            .any(|other| root.starts_with(other) || other.starts_with(root))
        {
            return Err(FileNestError::InvalidRequest(
                "Selected scan roots cannot overlap; choose either a parent folder or its child"
                    .to_string(),
            ));
        }
    }

    Ok(roots)
}

fn file_record(
    root: &Path,
    path: &Path,
    stale_cutoff: SystemTime,
    large_file_threshold: u64,
) -> std::io::Result<FileRecord> {
    let metadata = fs::metadata(path)?;
    let modified = metadata.modified().ok();
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase());
    Ok(FileRecord {
        root: root.to_path_buf(),
        path: path.to_path_buf(),
        relative_path: path.strip_prefix(root).unwrap_or(path).to_path_buf(),
        name: path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default(),
        category: categorize(extension.as_deref()),
        extension,
        size: metadata.len(),
        modified_at: modified.map(DateTime::<Utc>::from),
        hash: None,
        is_hidden: path_is_hidden(path, &metadata),
        is_stale: modified.is_some_and(|time| time < stale_cutoff),
        is_large: metadata.len() >= large_file_threshold,
    })
}

fn find_duplicates(files: &mut [FileRecord], issues: &mut Vec<ScanIssue>) -> Vec<DuplicateGroup> {
    let mut by_size: HashMap<u64, Vec<usize>> = HashMap::new();
    for (index, file) in files.iter().enumerate() {
        by_size.entry(file.size).or_default().push(index);
    }

    let candidates = by_size
        .into_iter()
        .filter(|(_, indices)| indices.len() > 1)
        .flat_map(|(_, indices)| indices)
        .collect::<Vec<_>>();
    let hashes = candidates
        .par_iter()
        .map(|index| (*index, hash_file(&files[*index].path)))
        .collect::<Vec<_>>();

    let mut by_hash: HashMap<(u64, String), Vec<PathBuf>> = HashMap::new();
    for (index, result) in hashes {
        match result {
            Ok(hash) => {
                files[index].hash = Some(hash.clone());
                by_hash
                    .entry((files[index].size, hash))
                    .or_default()
                    .push(files[index].path.clone());
            }
            Err(_) => issues.push(ScanIssue {
                path: Some(files[index].path.clone()),
                message: "FileNest could not verify this possible duplicate".to_string(),
            }),
        }
    }

    let mut groups = by_hash
        .into_iter()
        .filter(|(_, paths)| paths.len() > 1)
        .map(|((size, hash), mut paths)| {
            paths.sort();
            DuplicateGroup {
                hash,
                size,
                reclaimable_bytes: size.saturating_mul(paths.len().saturating_sub(1) as u64),
                files: paths,
            }
        })
        .collect::<Vec<_>>();
    groups.sort_by_key(|group| std::cmp::Reverse(group.reclaimable_bytes));
    groups
}

pub fn hash_file(path: &Path) -> std::io::Result<String> {
    let mut reader = BufReader::new(File::open(path)?);
    let mut hasher = blake3::Hasher::new();
    let mut buffer = vec![0_u8; 1024 * 1024];
    loop {
        let read = reader.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher.finalize().to_hex().to_string())
}

fn category_totals(files: &[FileRecord]) -> Vec<CategoryTotal> {
    let mut totals: HashMap<FileCategory, (usize, u64)> = HashMap::new();
    for file in files {
        let total = totals.entry(file.category).or_default();
        total.0 += 1;
        total.1 += file.size;
    }
    let mut categories = totals
        .into_iter()
        .map(|(category, (file_count, total_bytes))| CategoryTotal {
            category,
            file_count,
            total_bytes,
        })
        .collect::<Vec<_>>();
    categories.sort_by_key(|category| std::cmp::Reverse(category.total_bytes));
    categories
}

pub fn categorize(extension: Option<&str>) -> FileCategory {
    match extension.unwrap_or_default() {
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "md" | "rtf" | "csv" => {
            FileCategory::Document
        }
        "jpg" | "jpeg" | "png" | "gif" | "webp" | "svg" | "heic" | "bmp" => FileCategory::Image,
        "mp4" | "mkv" | "mov" | "avi" | "webm" | "m4v" => FileCategory::Video,
        "mp3" | "wav" | "flac" | "m4a" | "aac" | "ogg" => FileCategory::Audio,
        "zip" | "7z" | "rar" | "tar" | "gz" | "bz2" => FileCategory::Archive,
        "exe" | "msi" | "msix" | "appx" | "dmg" | "pkg" | "deb" | "rpm" => FileCategory::Installer,
        "rs" | "ts" | "tsx" | "js" | "jsx" | "py" | "go" | "java" | "cpp" | "c" | "h" | "json"
        | "yaml" | "yml" | "toml" | "html" | "css" => FileCategory::Code,
        _ => FileCategory::Other,
    }
}

fn entry_is_included(entry: &DirEntry, include_hidden: bool) -> bool {
    let attributes = entry
        .metadata()
        .ok()
        .map(|metadata| file_attributes(&metadata));
    should_include_entry(
        include_hidden,
        has_dot_hidden_name(entry.path()),
        attributes,
    )
}

fn path_is_hidden(path: &Path, metadata: &fs::Metadata) -> bool {
    has_dot_hidden_name(path) || file_attributes(metadata) & FILE_ATTRIBUTE_HIDDEN != 0
}

fn has_dot_hidden_name(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.starts_with('.'))
}

fn should_include_entry(
    include_hidden: bool,
    dot_hidden: bool,
    file_attributes: Option<u32>,
) -> bool {
    let Some(file_attributes) = file_attributes else {
        return true;
    };
    if file_attributes & FILE_ATTRIBUTE_SYSTEM != 0 {
        return false;
    }
    include_hidden || !(dot_hidden || file_attributes & FILE_ATTRIBUTE_HIDDEN != 0)
}

#[cfg(windows)]
fn file_attributes(metadata: &fs::Metadata) -> u32 {
    use std::os::windows::fs::MetadataExt;
    metadata.file_attributes()
}

#[cfg(not(windows))]
fn file_attributes(metadata: &fs::Metadata) -> u32 {
    let _ = metadata;
    0
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::tempdir;

    use super::*;

    fn request(root: &Path) -> ScanRequest {
        ScanRequest {
            roots: vec![root.to_path_buf()],
            include_hidden: false,
            stale_days: 180,
            large_file_threshold: 10,
        }
    }

    #[test]
    fn categorizes_common_extensions_case_insensitively() {
        assert_eq!(categorize(Some("pdf")), FileCategory::Document);
        assert_eq!(
            categorize(Some("PNG".to_ascii_lowercase().as_str())),
            FileCategory::Image
        );
        assert_eq!(categorize(Some("msi")), FileCategory::Installer);
        assert_eq!(categorize(None), FileCategory::Other);
    }

    #[test]
    fn scans_unicode_names_and_finds_exact_duplicates() {
        let directory = tempdir().unwrap();
        fs::write(directory.path().join("invoice.pdf"), b"same bytes").unwrap();
        fs::write(directory.path().join("فاتورة.pdf"), b"same bytes").unwrap();
        fs::write(directory.path().join("photo.png"), b"different image data").unwrap();

        let result = scan(request(directory.path())).unwrap();

        assert_eq!(result.total_files, 3);
        assert_eq!(result.duplicate_groups.len(), 1);
        assert_eq!(result.duplicate_groups[0].files.len(), 2);
        assert!(result.files.iter().any(|file| file.name == "فاتورة.pdf"));
        assert_eq!(result.large_files, 3);
    }

    #[test]
    fn skips_dot_hidden_files_by_default() {
        let directory = tempdir().unwrap();
        fs::write(directory.path().join("visible.txt"), b"visible").unwrap();
        fs::write(directory.path().join(".private.txt"), b"private").unwrap();

        let result = scan(request(directory.path())).unwrap();

        assert_eq!(result.total_files, 1);
        assert_eq!(result.files[0].name, "visible.txt");
    }

    #[test]
    fn attribute_policy_never_admits_windows_system_entries() {
        assert!(!should_include_entry(
            false,
            false,
            Some(FILE_ATTRIBUTE_HIDDEN)
        ));
        assert!(!should_include_entry(
            false,
            false,
            Some(FILE_ATTRIBUTE_SYSTEM)
        ));

        assert!(should_include_entry(
            true,
            false,
            Some(FILE_ATTRIBUTE_HIDDEN)
        ));
        assert!(!should_include_entry(
            true,
            false,
            Some(FILE_ATTRIBUTE_SYSTEM)
        ));
        assert!(!should_include_entry(
            true,
            false,
            Some(FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM)
        ));
    }

    #[test]
    fn metadata_errors_do_not_prune_entries_or_directory_subtrees() {
        assert!(should_include_entry(false, false, None));
        assert!(should_include_entry(true, false, None));
    }

    #[test]
    fn exact_duplicate_roots_are_scanned_once() {
        let directory = tempdir().unwrap();
        fs::write(directory.path().join("only.txt"), b"one physical file").unwrap();
        let mut scan_request = request(directory.path());
        scan_request.roots.push(directory.path().to_path_buf());

        let result = scan(scan_request).unwrap();

        assert_eq!(result.roots.len(), 1);
        assert_eq!(result.total_files, 1);
        assert!(result.duplicate_groups.is_empty());
    }

    #[test]
    fn rejects_parent_then_child_roots() {
        let directory = tempdir().unwrap();
        let child = directory.path().join("child");
        fs::create_dir(&child).unwrap();
        let mut scan_request = request(directory.path());
        scan_request.roots.push(child);

        let error = scan(scan_request).unwrap_err();

        assert!(matches!(error, FileNestError::InvalidRequest(_)));
        assert!(error.to_string().contains("cannot overlap"));
    }

    #[test]
    fn rejects_child_then_parent_roots() {
        let directory = tempdir().unwrap();
        let child = directory.path().join("child");
        fs::create_dir(&child).unwrap();
        let mut scan_request = request(&child);
        scan_request.roots.push(directory.path().to_path_buf());

        let error = scan(scan_request).unwrap_err();

        assert!(matches!(error, FileNestError::InvalidRequest(_)));
        assert!(error.to_string().contains("cannot overlap"));
    }

    #[test]
    fn accepts_disjoint_roots() {
        let directory = tempdir().unwrap();
        let first = directory.path().join("first");
        let second = directory.path().join("second");
        fs::create_dir(&first).unwrap();
        fs::create_dir(&second).unwrap();
        fs::write(first.join("first.txt"), b"first").unwrap();
        fs::write(second.join("second.txt"), b"second").unwrap();
        let mut scan_request = request(&first);
        scan_request.roots.push(second);

        let result = scan(scan_request).unwrap();

        assert_eq!(result.roots.len(), 2);
        assert_eq!(result.total_files, 2);
    }

    #[test]
    fn rejects_empty_root_list() {
        let error = scan(ScanRequest {
            roots: Vec::new(),
            include_hidden: false,
            stale_days: 180,
            large_file_threshold: 10,
        })
        .unwrap_err();
        assert!(matches!(error, FileNestError::InvalidRequest(_)));
    }
}
