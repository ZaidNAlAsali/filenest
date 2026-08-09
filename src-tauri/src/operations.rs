use std::{collections::HashSet, fs, path::Path};

use crate::{
    error::{FileNestError, Result},
    model::{CleanupPlan, ExecutionReport, JournalEntry, OperationStatus, PlannedMove},
    scanner::hash_file,
    store::Store,
};

pub fn execute_plan(
    store: &Store,
    plan: &CleanupPlan,
    action_ids: &[String],
) -> Result<ExecutionReport> {
    if action_ids.is_empty() {
        return Err(FileNestError::InvalidRequest(
            "Select at least one cleanup action".to_string(),
        ));
    }
    if action_ids.len() > 500 {
        return Err(FileNestError::InvalidRequest(
            "At most 500 actions can be executed together".to_string(),
        ));
    }
    let selected = action_ids.iter().collect::<HashSet<_>>();
    if selected.len() != action_ids.len() {
        return Err(FileNestError::InvalidRequest(
            "A cleanup request cannot contain duplicate action IDs".to_string(),
        ));
    }
    let actions = plan
        .actions
        .iter()
        .filter(|action| selected.contains(&action.id))
        .collect::<Vec<_>>();
    if actions.len() != selected.len() {
        return Err(FileNestError::InvalidRequest(
            "The cleanup plan no longer contains every selected action".to_string(),
        ));
    }

    let mut entries = Vec::with_capacity(actions.len());
    let mut completed = 0;
    let mut failed = 0;
    for action in actions {
        match execute_action(store, &plan.id, action) {
            Ok(entry) => {
                completed += 1;
                entries.push(entry);
            }
            Err(error) => {
                let (entry, _error) = *error;
                failed += 1;
                entries.push(entry);
            }
        }
    }
    Ok(ExecutionReport {
        plan_id: plan.id.clone(),
        completed,
        failed,
        entries,
    })
}

fn execute_action(
    store: &Store,
    plan_id: &str,
    action: &PlannedMove,
) -> std::result::Result<JournalEntry, Box<(JournalEntry, FileNestError)>> {
    let journal = match store.create_journal(plan_id, action) {
        Ok(entry) => entry,
        Err(error) => {
            let fallback = JournalEntry {
                id: String::new(),
                plan_id: plan_id.to_string(),
                action_id: action.id.clone(),
                source: action.source.clone(),
                destination: action.destination.clone(),
                authorized_root: action.authorized_root.clone(),
                expected_hash: action.expected_hash.clone(),
                bytes: action.bytes,
                status: OperationStatus::Failed,
                created_at: chrono::Utc::now(),
                completed_at: Some(chrono::Utc::now()),
                error: Some(error.to_string()),
            };
            return Err(Box::new((fallback, error)));
        }
    };

    let result =
        preflight(action).and_then(|()| move_same_volume(&action.source, &action.destination));
    match result {
        Ok(()) => store
            .update_journal(&journal.id, OperationStatus::Completed, None)
            .map_err(|error| Box::new((journal, error))),
        Err(error) => {
            let message = error.to_string();
            let updated = store
                .update_journal(&journal.id, OperationStatus::Failed, Some(&message))
                .unwrap_or_else(|_| JournalEntry {
                    status: OperationStatus::Failed,
                    completed_at: Some(chrono::Utc::now()),
                    error: Some(message),
                    ..journal
                });
            Err(Box::new((updated, error)))
        }
    }
}

fn preflight(action: &PlannedMove) -> Result<()> {
    let root = action.authorized_root.canonicalize().map_err(|_| {
        FileNestError::Conflict("The approved root folder is no longer available".to_string())
    })?;
    let source = action.source.canonicalize().map_err(|_| {
        FileNestError::Conflict("The source file is no longer available".to_string())
    })?;
    if !source.starts_with(&root) {
        return Err(FileNestError::InvalidRequest(
            "The source is outside its approved scan root".to_string(),
        ));
    }
    if !action.destination.starts_with(&root) {
        return Err(FileNestError::InvalidRequest(
            "The destination is outside its approved scan root".to_string(),
        ));
    }
    validate_destination_ancestor(&root, &action.destination)?;
    if action.destination.exists() {
        return Err(FileNestError::Conflict(
            "The destination is now occupied by another file".to_string(),
        ));
    }
    let metadata = source.metadata()?;
    if !metadata.is_file() || metadata.len() != action.bytes {
        return Err(FileNestError::Conflict(
            "The source file size changed after the scan".to_string(),
        ));
    }
    let current_hash = hash_file(&source)?;
    if current_hash != action.expected_hash {
        return Err(FileNestError::Conflict(
            "The source file contents changed after the scan".to_string(),
        ));
    }
    Ok(())
}

fn validate_destination_ancestor(root: &Path, destination: &Path) -> Result<()> {
    let relative = destination.strip_prefix(root).map_err(|_| {
        FileNestError::InvalidRequest(
            "The destination is outside its approved scan root".to_string(),
        )
    })?;
    if relative
        .components()
        .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err(FileNestError::InvalidRequest(
            "The destination contains an unsafe parent path".to_string(),
        ));
    }

    let mut existing = destination.parent().ok_or_else(|| {
        FileNestError::InvalidRequest("The destination has no parent folder".to_string())
    })?;
    while !existing.exists() {
        existing = existing.parent().ok_or_else(|| {
            FileNestError::InvalidRequest(
                "The destination has no available parent folder".to_string(),
            )
        })?;
    }
    let canonical_ancestor = existing.canonicalize()?;
    if !canonical_ancestor.starts_with(root) {
        return Err(FileNestError::InvalidRequest(
            "The destination resolves outside its approved scan root".to_string(),
        ));
    }
    Ok(())
}

fn move_same_volume(source: &Path, destination: &Path) -> Result<()> {
    #[cfg(not(windows))]
    {
        let _ = (source, destination);
        return Err(FileNestError::InvalidRequest(
            "File mutation is release-supported only on Windows".to_string(),
        ));
    }

    #[cfg(windows)]
    {
        if destination.exists() {
            return Err(FileNestError::Conflict(
                "The destination is occupied".to_string(),
            ));
        }
        let parent = destination.parent().ok_or_else(|| {
            FileNestError::InvalidRequest("The destination has no parent folder".to_string())
        })?;
        fs::create_dir_all(parent)?;
        atomic_move_no_replace(source, destination)
    }
}

#[cfg(windows)]
fn atomic_move_no_replace(source: &Path, destination: &Path) -> Result<()> {
    use std::{iter, os::windows::ffi::OsStrExt};
    use windows_sys::Win32::{
        Foundation::{ERROR_ALREADY_EXISTS, ERROR_FILE_EXISTS, ERROR_NOT_SAME_DEVICE},
        Storage::FileSystem::MoveFileExW,
    };

    fn wide_path(path: &Path) -> Result<Vec<u16>> {
        let mut wide = path.as_os_str().encode_wide().collect::<Vec<_>>();
        if wide.contains(&0) {
            return Err(FileNestError::InvalidRequest(
                "A move path contains an invalid null character".to_string(),
            ));
        }
        wide.extend(iter::once(0));
        Ok(wide)
    }

    let source = wide_path(source)?;
    let destination = wide_path(destination)?;
    // No MOVEFILE_REPLACE_EXISTING or MOVEFILE_COPY_ALLOWED: Windows enforces
    // both the no-overwrite and same-volume invariants in the move itself.
    let moved = unsafe { MoveFileExW(source.as_ptr(), destination.as_ptr(), 0) };
    if moved != 0 {
        return Ok(());
    }

    let error = std::io::Error::last_os_error();
    match error.raw_os_error() {
        Some(code)
            if code == ERROR_ALREADY_EXISTS as i32 || code == ERROR_FILE_EXISTS as i32 =>
        {
            Err(FileNestError::Conflict(
                "The destination is occupied".to_string(),
            ))
        }
        Some(code) if code == ERROR_NOT_SAME_DEVICE as i32 => Err(FileNestError::InvalidRequest(
            "Cross-volume moves are not supported because FileNest will not risk a non-atomic delete"
                .to_string(),
        )),
        _ => Err(FileNestError::Io(error)),
    }
}

pub fn undo_operation(store: &Store, journal_id: &str) -> Result<JournalEntry> {
    let entry = store.journal_entry(journal_id)?.ok_or_else(|| {
        FileNestError::InvalidRequest("The requested operation was not found".to_string())
    })?;
    if !matches!(
        entry.status,
        OperationStatus::Completed | OperationStatus::RevertFailed
    ) {
        return Err(FileNestError::InvalidRequest(
            "Only completed operations can be undone".to_string(),
        ));
    }
    let validation = (|| -> Result<()> {
        validate_recorded_scope(&entry)?;
        if entry.source.exists() {
            return Err(FileNestError::Conflict(
                "The original location is occupied, so undo was stopped".to_string(),
            ));
        }
        if !entry.destination.is_file() {
            return Err(FileNestError::Conflict(
                "The moved file is no longer at its destination".to_string(),
            ));
        }
        if hash_file(&entry.destination)? != entry.expected_hash {
            return Err(FileNestError::Conflict(
                "The moved file changed after cleanup, so undo was stopped".to_string(),
            ));
        }
        Ok(())
    })();
    if let Err(error) = validation {
        let message = error.to_string();
        let _ = store.update_journal(journal_id, OperationStatus::Completed, Some(&message));
        return Err(error);
    }

    store.update_journal(
        journal_id,
        OperationStatus::Reverting,
        Some("Undo is in progress"),
    )?;
    match move_same_volume(&entry.destination, &entry.source) {
        Ok(()) => store.update_journal(journal_id, OperationStatus::Reverted, None),
        Err(error) => {
            let message = error.to_string();
            let _ = store.update_journal(journal_id, OperationStatus::Completed, Some(&message));
            Err(error)
        }
    }
}

pub fn recover_pending(store: &Store) -> Result<Vec<JournalEntry>> {
    let mut recovered = Vec::new();
    for entry in store.reconcilable_journal()? {
        if let Err(error) = validate_recorded_scope(&entry) {
            let status = if entry.status == OperationStatus::Reverting {
                OperationStatus::RevertFailed
            } else {
                OperationStatus::Failed
            };
            recovered.push(store.update_journal(
                &entry.id,
                status,
                Some(&format!(
                    "Recovery rejected an unsafe journal scope: {error}"
                )),
            )?);
            continue;
        }
        let (status, message) = if entry.status == OperationStatus::Reverting {
            match (entry.source.exists(), entry.destination.exists()) {
                (true, false) => match hash_file(&entry.source) {
                    Ok(hash) if hash == entry.expected_hash => (
                        OperationStatus::Reverted,
                        "Recovered a completed undo after interruption",
                    ),
                    _ => (
                        OperationStatus::RevertFailed,
                        "Recovery found an unverifiable restored source",
                    ),
                },
                (false, true) => (
                    OperationStatus::Completed,
                    "Recovered an interrupted undo before the filesystem move",
                ),
                (true, true) => (
                    OperationStatus::Completed,
                    "Recovery found both undo paths occupied; retry remains available",
                ),
                (false, false) => (
                    OperationStatus::RevertFailed,
                    "Recovery could not find either undo path",
                ),
            }
        } else {
            match (entry.source.exists(), entry.destination.exists()) {
                (true, false) => (
                    OperationStatus::Failed,
                    "Recovered after interruption; no filesystem change was detected",
                ),
                (false, true) => match hash_file(&entry.destination) {
                    Ok(hash) if hash == entry.expected_hash => (
                        OperationStatus::Completed,
                        "Recovered a completed move after interruption",
                    ),
                    _ => (
                        OperationStatus::Failed,
                        "Recovery found an unverifiable destination file",
                    ),
                },
                (true, true) => (
                    OperationStatus::Failed,
                    "Recovery found both source and destination; no file was removed",
                ),
                (false, false) => (
                    OperationStatus::Failed,
                    "Recovery could not find either source or destination",
                ),
            }
        };
        recovered.push(store.update_journal(&entry.id, status, Some(message))?);
    }
    Ok(recovered)
}

fn validate_recorded_scope(entry: &JournalEntry) -> Result<()> {
    if entry.authorized_root.as_os_str().is_empty() {
        return Err(FileNestError::InvalidRequest(
            "The operation journal has no approved root".to_string(),
        ));
    }
    let root = entry.authorized_root.canonicalize().map_err(|_| {
        FileNestError::Conflict("The approved root folder is no longer available".to_string())
    })?;
    for path in [&entry.source, &entry.destination] {
        if !path.starts_with(&root) {
            return Err(FileNestError::InvalidRequest(
                "The operation journal contains a path outside its approved root".to_string(),
            ));
        }
        validate_destination_ancestor(&root, path)?;
        if path.exists() && !path.canonicalize()?.starts_with(&root) {
            return Err(FileNestError::InvalidRequest(
                "The operation journal path resolves outside its approved root".to_string(),
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::tempdir;

    use super::*;
    use crate::{model::ScanRequest, planner, scanner};

    fn setup() -> (tempfile::TempDir, Store, CleanupPlan) {
        let directory = tempdir().unwrap();
        fs::write(directory.path().join("notes.pdf"), b"important notes").unwrap();
        let scan = scanner::scan(ScanRequest {
            roots: vec![directory.path().to_path_buf()],
            include_hidden: false,
            stale_days: 180,
            large_file_threshold: 1024,
        })
        .unwrap();
        let store = Store::open(directory.path().join("filenest.db")).unwrap();
        store.save_scan(&scan).unwrap();
        let plan = planner::build_plan(&scan).unwrap();
        store.save_plan(&plan).unwrap();
        (directory, store, plan)
    }

    #[test]
    fn executes_a_verified_move_and_undoes_it() {
        let (_directory, store, plan) = setup();
        let action = &plan.actions[0];

        let report = execute_plan(&store, &plan, std::slice::from_ref(&action.id)).unwrap();

        assert_eq!(report.completed, 1);
        assert!(!action.source.exists());
        assert!(action.destination.exists());
        let reverted = undo_operation(&store, &report.entries[0].id).unwrap();
        assert_eq!(reverted.status, OperationStatus::Reverted);
        assert!(action.source.exists());
        assert!(!action.destination.exists());
    }

    #[test]
    fn refuses_to_undo_a_file_that_changed_after_the_move() {
        let (_directory, store, plan) = setup();
        let action = &plan.actions[0];
        let report = execute_plan(&store, &plan, std::slice::from_ref(&action.id)).unwrap();
        fs::write(&action.destination, b"changed after cleanup").unwrap();

        let error = undo_operation(&store, &report.entries[0].id).unwrap_err();

        assert!(matches!(error, FileNestError::Conflict(_)));
        assert_eq!(
            store
                .journal_entry(&report.entries[0].id)
                .unwrap()
                .unwrap()
                .status,
            OperationStatus::Completed
        );
        assert!(
            store
                .journal_entry(&report.entries[0].id)
                .unwrap()
                .unwrap()
                .error
                .is_some()
        );
        assert!(action.destination.exists());
    }

    #[test]
    fn preflight_stops_changed_sources_without_moving_them() {
        let (_directory, store, plan) = setup();
        let action = &plan.actions[0];
        fs::write(&action.source, b"changed before execution").unwrap();

        let report = execute_plan(&store, &plan, std::slice::from_ref(&action.id)).unwrap();

        assert_eq!(report.failed, 1);
        assert!(action.source.exists());
        assert!(!action.destination.exists());
        assert_eq!(report.entries[0].status, OperationStatus::Failed);
    }

    #[test]
    fn recovery_finishes_an_interrupted_undo() {
        let (_directory, store, plan) = setup();
        let action = &plan.actions[0];
        let report = execute_plan(&store, &plan, std::slice::from_ref(&action.id)).unwrap();
        let journal_id = &report.entries[0].id;
        store
            .update_journal(
                journal_id,
                OperationStatus::Reverting,
                Some("test interruption"),
            )
            .unwrap();
        move_same_volume(&action.destination, &action.source).unwrap();

        let recovered = recover_pending(&store).unwrap();

        assert_eq!(recovered.len(), 1);
        assert_eq!(recovered[0].status, OperationStatus::Reverted);
        assert!(action.source.exists());
        assert!(!action.destination.exists());
    }

    #[cfg(windows)]
    #[test]
    fn native_windows_move_never_replaces_an_occupied_destination() {
        let directory = tempdir().unwrap();
        let source = directory.path().join("source.txt");
        let destination = directory.path().join("destination.txt");
        fs::write(&source, b"source").unwrap();
        fs::write(&destination, b"destination").unwrap();

        let error = atomic_move_no_replace(&source, &destination).unwrap_err();

        assert!(matches!(error, FileNestError::Conflict(_)));
        assert_eq!(fs::read(&source).unwrap(), b"source");
        assert_eq!(fs::read(&destination).unwrap(), b"destination");
    }

    #[test]
    fn refuses_undo_when_journal_scope_was_tampered() {
        let (directory, store, plan) = setup();
        let action = &plan.actions[0];
        let report = execute_plan(&store, &plan, std::slice::from_ref(&action.id)).unwrap();
        let unrelated_root = directory.path().join("unrelated-root");
        fs::create_dir(&unrelated_root).unwrap();
        let connection = rusqlite::Connection::open(directory.path().join("filenest.db")).unwrap();
        connection
            .execute(
                "UPDATE journal SET authorized_root = ?1 WHERE id = ?2",
                rusqlite::params![unrelated_root.to_string_lossy(), report.entries[0].id],
            )
            .unwrap();

        let error = undo_operation(&store, &report.entries[0].id).unwrap_err();

        assert!(matches!(error, FileNestError::InvalidRequest(_)));
        assert!(action.destination.exists());
        assert!(!action.source.exists());
    }

    #[test]
    fn destination_validation_rejects_parent_traversal() {
        let directory = tempdir().unwrap();
        let root = directory.path().canonicalize().unwrap();
        let destination = root
            .join("FileNest Review")
            .join("..")
            .join("..")
            .join("escaped.pdf");

        let error = validate_destination_ancestor(&root, &destination).unwrap_err();

        assert!(matches!(error, FileNestError::InvalidRequest(_)));
    }
}
