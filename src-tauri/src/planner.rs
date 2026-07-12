use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

use chrono::Utc;
use uuid::Uuid;

use crate::{
    error::Result,
    model::{CleanupPlan, FileCategory, PlannedMove, ScanResult, SuggestionKind},
    scanner::hash_file,
};

pub fn build_plan(scan: &ScanResult) -> Result<CleanupPlan> {
    let duplicate_sources = scan
        .duplicate_groups
        .iter()
        .flat_map(|group| group.files.iter().skip(1).cloned())
        .collect::<HashSet<_>>();
    let mut reserved_destinations = HashSet::new();
    let mut actions = Vec::new();

    for file in &scan.files {
        if is_inside_filenest_folder(&file.relative_path) {
            continue;
        }

        let suggestion = if duplicate_sources.contains(&file.path) {
            Some((
                SuggestionKind::ReviewDuplicate,
                "Duplicates",
                "Exact duplicate verified by full-file BLAKE3 hash",
            ))
        } else if file.is_stale
            && matches!(
                file.category,
                FileCategory::Installer | FileCategory::Archive
            )
        {
            Some((
                SuggestionKind::ReviewStale,
                "Stale installers and archives",
                "Installer or archive untouched beyond the stale-file threshold",
            ))
        } else if file.relative_path.components().count() == 1
            && !matches!(file.category, FileCategory::Other)
        {
            Some((
                SuggestionKind::Organize,
                category_folder(file.category),
                "Loose file can be grouped by type without renaming",
            ))
        } else {
            None
        };

        let Some((kind, folder, reason)) = suggestion else {
            continue;
        };
        let destination_directory = file.root.join("FileNest Review").join(folder);
        let destination = unique_destination(
            &destination_directory,
            &file.name,
            &mut reserved_destinations,
        );
        let expected_hash = match &file.hash {
            Some(hash) => hash.clone(),
            None => hash_file(&file.path)?,
        };
        actions.push(PlannedMove {
            id: Uuid::new_v4().to_string(),
            kind,
            source: file.path.clone(),
            destination,
            authorized_root: file.root.clone(),
            expected_hash,
            bytes: file.size,
            reason: reason.to_string(),
        });
    }

    actions.sort_by(|left, right| {
        suggestion_rank(left.kind)
            .cmp(&suggestion_rank(right.kind))
            .then_with(|| right.bytes.cmp(&left.bytes))
            .then_with(|| left.source.cmp(&right.source))
    });
    let total_bytes = actions.iter().map(|action| action.bytes).sum();
    Ok(CleanupPlan {
        id: Uuid::new_v4().to_string(),
        scan_id: scan.id.clone(),
        created_at: Utc::now(),
        actions,
        total_bytes,
    })
}

fn suggestion_rank(kind: SuggestionKind) -> u8 {
    match kind {
        SuggestionKind::ReviewDuplicate => 0,
        SuggestionKind::ReviewStale => 1,
        SuggestionKind::Organize => 2,
    }
}

fn category_folder(category: FileCategory) -> &'static str {
    match category {
        FileCategory::Document => "Documents",
        FileCategory::Image => "Images",
        FileCategory::Video => "Videos",
        FileCategory::Audio => "Audio",
        FileCategory::Archive => "Archives",
        FileCategory::Installer => "Installers",
        FileCategory::Code => "Code",
        FileCategory::Other => "Other",
    }
}

fn is_inside_filenest_folder(relative_path: &Path) -> bool {
    relative_path.components().next().is_some_and(|component| {
        component
            .as_os_str()
            .to_string_lossy()
            .eq_ignore_ascii_case("FileNest Review")
    })
}

fn unique_destination(
    directory: &Path,
    file_name: &str,
    reserved: &mut HashSet<PathBuf>,
) -> PathBuf {
    let original = directory.join(file_name);
    if !original.exists() && reserved.insert(original.clone()) {
        return original;
    }

    let path = Path::new(file_name);
    let stem = path
        .file_stem()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_else(|| "file".to_string());
    let extension = path.extension().map(|value| value.to_string_lossy());
    for number in 2..=10_000 {
        let candidate_name = match &extension {
            Some(extension) => format!("{stem} ({number}).{extension}"),
            None => format!("{stem} ({number})"),
        };
        let candidate = directory.join(candidate_name);
        if !candidate.exists() && reserved.insert(candidate.clone()) {
            return candidate;
        }
    }
    directory.join(format!("{stem}-{}", Uuid::new_v4()))
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::tempdir;

    use super::*;
    use crate::{model::ScanRequest, scanner};

    #[test]
    fn recognizes_review_folder_case_insensitively() {
        assert!(is_inside_filenest_folder(Path::new(
            "FILENEST REVIEW/Duplicates/copy.pdf"
        )));
    }

    #[test]
    fn plan_contains_moves_only_and_prioritizes_duplicate_copies() {
        let directory = tempdir().unwrap();
        fs::write(directory.path().join("report.pdf"), b"same").unwrap();
        fs::write(directory.path().join("report-copy.pdf"), b"same").unwrap();
        fs::write(directory.path().join("image.png"), b"unique").unwrap();
        let scan = scanner::scan(ScanRequest {
            roots: vec![directory.path().to_path_buf()],
            include_hidden: false,
            stale_days: 180,
            large_file_threshold: 1024,
        })
        .unwrap();

        let plan = build_plan(&scan).unwrap();

        assert_eq!(plan.actions.len(), 3);
        assert_eq!(plan.actions[0].kind, SuggestionKind::ReviewDuplicate);
        let review_root = directory
            .path()
            .canonicalize()
            .unwrap()
            .join("FileNest Review");
        assert!(
            plan.actions
                .iter()
                .all(|action| action.destination.starts_with(&review_root))
        );
        assert!(
            plan.actions
                .iter()
                .all(|action| !action.expected_hash.is_empty())
        );
    }

    #[test]
    fn plan_avoids_destination_collisions() {
        let directory = tempdir().unwrap();
        fs::write(directory.path().join("notes.pdf"), b"notes").unwrap();
        let destination = directory.path().join("FileNest Review").join("Documents");
        fs::create_dir_all(&destination).unwrap();
        fs::write(destination.join("notes.pdf"), b"existing").unwrap();
        let scan = scanner::scan(ScanRequest {
            roots: vec![directory.path().to_path_buf()],
            include_hidden: false,
            stale_days: 180,
            large_file_threshold: 1024,
        })
        .unwrap();

        let plan = build_plan(&scan).unwrap();

        assert!(plan.actions[0].destination.ends_with("notes (2).pdf"));
    }
}
