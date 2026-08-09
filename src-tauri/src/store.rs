use std::time::Duration;

use chrono::{DateTime, Utc};
use rusqlite::{Connection, OptionalExtension, params};

use crate::{
    error::{FileNestError, Result},
    model::{
        AppSettings, CleanupPlan, FileCategory, JournalEntry, OperationStatus, PlannedMove,
        ScanResult, SearchHit,
    },
};

#[derive(Debug, Clone)]
pub struct Store {
    path: std::path::PathBuf,
}

impl Store {
    pub fn open(path: impl Into<std::path::PathBuf>) -> Result<Self> {
        let store = Self { path: path.into() };
        if let Some(parent) = store.path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        store.migrate()?;
        Ok(store)
    }

    fn connection(&self) -> Result<Connection> {
        let connection = Connection::open(&self.path)?;
        connection.busy_timeout(Duration::from_secs(5))?;
        connection.pragma_update(None, "foreign_keys", "ON")?;
        connection.pragma_update(None, "journal_mode", "WAL")?;
        Ok(connection)
    }

    fn migrate(&self) -> Result<()> {
        let connection = self.connection()?;
        connection.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS scans (
                id TEXT PRIMARY KEY,
                started_at TEXT NOT NULL,
                completed_at TEXT NOT NULL,
                snapshot_json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS files (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
                path TEXT NOT NULL,
                name TEXT NOT NULL,
                size INTEGER NOT NULL CHECK(size >= 0),
                category TEXT NOT NULL,
                modified_at TEXT
            );
            CREATE INDEX IF NOT EXISTS files_scan_id_idx ON files(scan_id);
            CREATE VIRTUAL TABLE IF NOT EXISTS file_search USING fts5(
                name,
                path,
                scan_id UNINDEXED,
                file_id UNINDEXED,
                tokenize = 'unicode61 remove_diacritics 2'
            );
            CREATE TABLE IF NOT EXISTS plans (
                id TEXT PRIMARY KEY,
                scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL,
                plan_json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS journal (
                id TEXT PRIMARY KEY,
                plan_id TEXT NOT NULL,
                action_id TEXT NOT NULL,
                source TEXT NOT NULL,
                destination TEXT NOT NULL,
                authorized_root TEXT NOT NULL,
                expected_hash TEXT NOT NULL,
                bytes INTEGER NOT NULL CHECK(bytes >= 0),
                status TEXT NOT NULL,
                created_at TEXT NOT NULL,
                completed_at TEXT,
                error TEXT
            );
            CREATE INDEX IF NOT EXISTS journal_created_idx ON journal(created_at DESC);
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL
            );
            ",
        )?;
        let has_authorized_root = connection
            .prepare("PRAGMA table_info(journal)")?
            .query_map([], |row| row.get::<_, String>(1))?
            .collect::<std::result::Result<Vec<_>, _>>()?
            .iter()
            .any(|column| column == "authorized_root");
        if !has_authorized_root {
            connection.execute(
                "ALTER TABLE journal ADD COLUMN authorized_root TEXT NOT NULL DEFAULT ''",
                [],
            )?;
            let mut statement = connection.prepare(
                "SELECT j.id, j.action_id, p.plan_json
                 FROM journal j LEFT JOIN plans p ON p.id = j.plan_id
                 WHERE j.authorized_root = ''",
            )?;
            let legacy = statement
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, Option<String>>(2)?,
                    ))
                })?
                .collect::<std::result::Result<Vec<_>, _>>()?;
            drop(statement);
            for (journal_id, action_id, plan_json) in legacy {
                let Some(root) = plan_json
                    .as_deref()
                    .and_then(|json| serde_json::from_str::<CleanupPlan>(json).ok())
                    .and_then(|plan| {
                        plan.actions
                            .into_iter()
                            .find(|action| action.id == action_id)
                            .map(|action| action.authorized_root)
                    })
                else {
                    continue;
                };
                connection.execute(
                    "UPDATE journal SET authorized_root = ?2 WHERE id = ?1",
                    params![journal_id, root.to_string_lossy()],
                )?;
            }
        }
        connection.pragma_update(None, "user_version", 2)?;
        Ok(())
    }

    pub fn save_scan(&self, scan: &ScanResult) -> Result<()> {
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let snapshot = serde_json::to_string(scan)?;
        transaction.execute(
            "INSERT OR REPLACE INTO scans(id, started_at, completed_at, snapshot_json)
             VALUES (?1, ?2, ?3, ?4)",
            params![
                scan.id,
                scan.started_at.to_rfc3339(),
                scan.completed_at.to_rfc3339(),
                snapshot
            ],
        )?;
        transaction.execute("DELETE FROM file_search WHERE scan_id = ?1", [&scan.id])?;
        transaction.execute("DELETE FROM files WHERE scan_id = ?1", [&scan.id])?;

        for file in &scan.files {
            let size = i64::try_from(file.size).map_err(|_| {
                FileNestError::InvalidRequest("A file is too large to index safely".to_string())
            })?;
            transaction.execute(
                "INSERT INTO files(scan_id, path, name, size, category, modified_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    scan.id,
                    file.path.to_string_lossy(),
                    file.name,
                    size,
                    file.category.as_str(),
                    file.modified_at.map(|value| value.to_rfc3339())
                ],
            )?;
            let file_id = transaction.last_insert_rowid();
            transaction.execute(
                "INSERT INTO file_search(name, path, scan_id, file_id) VALUES (?1, ?2, ?3, ?4)",
                params![file.name, file.path.to_string_lossy(), scan.id, file_id],
            )?;
        }

        let mut expired = transaction
            .prepare("SELECT id FROM scans ORDER BY completed_at DESC LIMIT -1 OFFSET 20")?;
        let expired_ids = expired
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        drop(expired);
        for id in expired_ids {
            transaction.execute("DELETE FROM file_search WHERE scan_id = ?1", [&id])?;
            transaction.execute("DELETE FROM scans WHERE id = ?1", [&id])?;
        }
        transaction.commit()?;
        Ok(())
    }

    pub fn latest_scan(&self) -> Result<Option<ScanResult>> {
        let connection = self.connection()?;
        let snapshot = connection
            .query_row(
                "SELECT snapshot_json FROM scans ORDER BY completed_at DESC LIMIT 1",
                [],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        snapshot
            .map(|value| serde_json::from_str(&value).map_err(FileNestError::from))
            .transpose()
    }

    pub fn save_plan(&self, plan: &CleanupPlan) -> Result<()> {
        let connection = self.connection()?;
        connection.execute(
            "INSERT OR REPLACE INTO plans(id, scan_id, created_at, plan_json)
             VALUES (?1, ?2, ?3, ?4)",
            params![
                plan.id,
                plan.scan_id,
                plan.created_at.to_rfc3339(),
                serde_json::to_string(plan)?
            ],
        )?;
        Ok(())
    }

    pub fn load_plan(&self, id: &str) -> Result<Option<CleanupPlan>> {
        let connection = self.connection()?;
        let plan = connection
            .query_row("SELECT plan_json FROM plans WHERE id = ?1", [id], |row| {
                row.get::<_, String>(0)
            })
            .optional()?;
        plan.map(|value| serde_json::from_str(&value).map_err(FileNestError::from))
            .transpose()
    }

    pub fn create_journal(&self, plan_id: &str, action: &PlannedMove) -> Result<JournalEntry> {
        let entry = JournalEntry {
            id: uuid::Uuid::new_v4().to_string(),
            plan_id: plan_id.to_string(),
            action_id: action.id.clone(),
            source: action.source.clone(),
            destination: action.destination.clone(),
            authorized_root: action.authorized_root.clone(),
            expected_hash: action.expected_hash.clone(),
            bytes: action.bytes,
            status: OperationStatus::Pending,
            created_at: Utc::now(),
            completed_at: None,
            error: None,
        };
        let bytes = i64::try_from(entry.bytes).map_err(|_| {
            FileNestError::InvalidRequest("A file is too large to journal safely".to_string())
        })?;
        let connection = self.connection()?;
        connection.execute(
            "INSERT INTO journal(
                id, plan_id, action_id, source, destination, authorized_root, expected_hash,
                bytes, status, created_at, completed_at, error
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL, NULL)",
            params![
                entry.id,
                entry.plan_id,
                entry.action_id,
                entry.source.to_string_lossy(),
                entry.destination.to_string_lossy(),
                entry.authorized_root.to_string_lossy(),
                entry.expected_hash,
                bytes,
                entry.status.as_str(),
                entry.created_at.to_rfc3339()
            ],
        )?;
        Ok(entry)
    }

    pub fn update_journal(
        &self,
        id: &str,
        status: OperationStatus,
        error: Option<&str>,
    ) -> Result<JournalEntry> {
        let connection = self.connection()?;
        let completed_at = if matches!(
            status,
            OperationStatus::Pending | OperationStatus::Reverting
        ) {
            None
        } else {
            Some(Utc::now().to_rfc3339())
        };
        connection.execute(
            "UPDATE journal SET status = ?2, completed_at = ?3, error = ?4 WHERE id = ?1",
            params![id, status.as_str(), completed_at, error],
        )?;
        self.journal_entry(id)?.ok_or_else(|| {
            FileNestError::InvalidRequest("The operation journal entry was not found".to_string())
        })
    }

    pub fn journal_entry(&self, id: &str) -> Result<Option<JournalEntry>> {
        let connection = self.connection()?;
        connection
            .query_row(
                "SELECT id, plan_id, action_id, source, destination, authorized_root,
                        expected_hash, bytes, status, created_at, completed_at, error
                 FROM journal WHERE id = ?1",
                [id],
                journal_from_row,
            )
            .optional()
            .map_err(FileNestError::from)
    }

    pub fn list_journal(&self, limit: usize) -> Result<Vec<JournalEntry>> {
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT id, plan_id, action_id, source, destination, authorized_root,
                    expected_hash, bytes, status, created_at, completed_at, error
             FROM journal ORDER BY created_at DESC LIMIT ?1",
        )?;
        let rows = statement.query_map(
            [i64::try_from(limit.min(500)).unwrap_or(500)],
            journal_from_row,
        )?;
        rows.collect::<std::result::Result<Vec<_>, _>>()
            .map_err(FileNestError::from)
    }

    pub fn reconcilable_journal(&self) -> Result<Vec<JournalEntry>> {
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT id, plan_id, action_id, source, destination, authorized_root,
                    expected_hash, bytes, status, created_at, completed_at, error
             FROM journal WHERE status IN ('pending', 'reverting') ORDER BY created_at",
        )?;
        let rows = statement.query_map([], journal_from_row)?;
        rows.collect::<std::result::Result<Vec<_>, _>>()
            .map_err(FileNestError::from)
    }

    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>> {
        let tokens = query
            .split_whitespace()
            .filter(|token| !token.is_empty())
            .take(8)
            .map(|token| format!("\"{}\"*", token.replace('"', "\"\"")))
            .collect::<Vec<_>>();
        if tokens.is_empty() {
            return Ok(Vec::new());
        }
        let match_query = tokens.join(" AND ");
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT f.scan_id, f.path, f.name, f.size, f.category, f.modified_at
             FROM file_search s
             JOIN files f ON f.id = CAST(s.file_id AS INTEGER)
             WHERE file_search MATCH ?1
               AND f.scan_id = (SELECT id FROM scans ORDER BY completed_at DESC LIMIT 1)
             ORDER BY bm25(file_search)
             LIMIT ?2",
        )?;
        let rows = statement.query_map(
            params![match_query, i64::try_from(limit.min(200)).unwrap_or(200)],
            |row| {
                let category = row.get::<_, String>(4)?;
                let modified = row.get::<_, Option<String>>(5)?;
                Ok(SearchHit {
                    scan_id: row.get(0)?,
                    path: std::path::PathBuf::from(row.get::<_, String>(1)?),
                    name: row.get(2)?,
                    size: row.get::<_, i64>(3)?.max(0) as u64,
                    category: FileCategory::try_from(category.as_str())
                        .unwrap_or(FileCategory::Other),
                    modified_at: modified.as_deref().and_then(parse_datetime),
                })
            },
        )?;
        rows.collect::<std::result::Result<Vec<_>, _>>()
            .map_err(FileNestError::from)
    }

    pub fn get_settings(&self) -> Result<AppSettings> {
        let connection = self.connection()?;
        let value = connection
            .query_row(
                "SELECT value_json FROM settings WHERE key = 'app'",
                [],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        value
            .map(|json| serde_json::from_str(&json).map_err(FileNestError::from))
            .transpose()
            .map(|settings| settings.unwrap_or_default())
    }

    pub fn clear_scan_data(&self) -> Result<()> {
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        transaction.execute("DELETE FROM plans", [])?;
        transaction.execute("DELETE FROM file_search", [])?;
        transaction.execute("DELETE FROM scans", [])?;
        transaction.commit()?;
        Ok(())
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<()> {
        if settings.stale_days == 0 || settings.stale_days > 3_650 {
            return Err(FileNestError::InvalidRequest(
                "The stale-file threshold must be between 1 and 3650 days".to_string(),
            ));
        }
        if settings.large_file_threshold < 1024 * 1024 {
            return Err(FileNestError::InvalidRequest(
                "The large-file threshold must be at least 1 MB".to_string(),
            ));
        }
        let connection = self.connection()?;
        connection.execute(
            "INSERT INTO settings(key, value_json) VALUES ('app', ?1)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
            [serde_json::to_string(settings)?],
        )?;
        Ok(())
    }
}

fn journal_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<JournalEntry> {
    let status = row.get::<_, String>(8)?;
    let created = row.get::<_, String>(9)?;
    let completed = row.get::<_, Option<String>>(10)?;
    Ok(JournalEntry {
        id: row.get(0)?,
        plan_id: row.get(1)?,
        action_id: row.get(2)?,
        source: std::path::PathBuf::from(row.get::<_, String>(3)?),
        destination: std::path::PathBuf::from(row.get::<_, String>(4)?),
        authorized_root: std::path::PathBuf::from(row.get::<_, String>(5)?),
        expected_hash: row.get(6)?,
        bytes: row.get::<_, i64>(7)?.max(0) as u64,
        status: OperationStatus::try_from(status.as_str()).unwrap_or(OperationStatus::Failed),
        created_at: parse_datetime(&created).unwrap_or_else(Utc::now),
        completed_at: completed.as_deref().and_then(parse_datetime),
        error: row.get(11)?,
    })
}

fn parse_datetime(value: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|value| value.with_timezone(&Utc))
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::tempdir;

    use super::*;
    use crate::{
        model::{ScanRequest, SuggestionKind},
        operations, planner, scanner,
    };

    #[test]
    fn persists_latest_scan_and_searches_unicode_names() {
        let directory = tempdir().unwrap();
        let root = directory.path().join("files");
        fs::create_dir(&root).unwrap();
        fs::write(root.join("فاتورة-المنزل.pdf"), b"arabic invoice").unwrap();
        fs::write(root.join("holiday-photo.png"), b"image").unwrap();
        let scan = scanner::scan(ScanRequest {
            roots: vec![root],
            include_hidden: false,
            stale_days: 180,
            large_file_threshold: 1024,
        })
        .unwrap();
        let store = Store::open(directory.path().join("filenest.db")).unwrap();

        store.save_scan(&scan).unwrap();

        assert_eq!(store.latest_scan().unwrap().unwrap().id, scan.id);
        let hits = store.search("فاتورة", 20).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].name, "فاتورة-المنزل.pdf");
    }

    #[test]
    fn persists_validated_settings() {
        let directory = tempdir().unwrap();
        let store = Store::open(directory.path().join("filenest.db")).unwrap();
        assert_eq!(store.get_settings().unwrap().stale_days, 180);
        let settings = AppSettings {
            include_hidden: true,
            stale_days: 365,
            large_file_threshold: 250 * 1024 * 1024,
        };

        store.save_settings(&settings).unwrap();

        let saved = store.get_settings().unwrap();
        assert!(saved.include_hidden);
        assert_eq!(saved.stale_days, 365);
        assert_eq!(saved.large_file_threshold, 250 * 1024 * 1024);
    }

    #[test]
    fn clear_scan_data_preserves_outstanding_undo_records() {
        let directory = tempdir().unwrap();
        let root = directory.path().join("files");
        fs::create_dir(&root).unwrap();
        let personal_file = root.join("notes.pdf");
        fs::write(&personal_file, b"personal notes").unwrap();
        let scan = scanner::scan(ScanRequest {
            roots: vec![root],
            include_hidden: false,
            stale_days: 180,
            large_file_threshold: 1024,
        })
        .unwrap();
        let store = Store::open(directory.path().join("filenest.db")).unwrap();
        store.save_scan(&scan).unwrap();
        let plan = planner::build_plan(&scan).unwrap();
        store.save_plan(&plan).unwrap();
        let action = plan.actions.first().unwrap();
        let report =
            operations::execute_plan(&store, &plan, std::slice::from_ref(&action.id)).unwrap();

        store.clear_scan_data().unwrap();

        assert!(store.latest_scan().unwrap().is_none());
        assert_eq!(store.list_journal(100).unwrap().len(), 1);
        assert!(store.search("notes", 20).unwrap().is_empty());
        assert!(store.load_plan(&plan.id).unwrap().is_none());

        let reverted = operations::undo_operation(&store, &report.entries[0].id).unwrap();
        assert_eq!(reverted.status, OperationStatus::Reverted);
        assert_eq!(fs::read(personal_file).unwrap(), b"personal notes");
    }

    #[test]
    fn restores_legacy_journal_scope_from_its_saved_plan() {
        let directory = tempdir().unwrap();
        let root = directory.path().canonicalize().unwrap();
        let action = PlannedMove {
            id: "action-1".to_string(),
            kind: SuggestionKind::Organize,
            source: root.join("source.txt"),
            destination: root.join("FileNest Review").join("source.txt"),
            authorized_root: root.clone(),
            expected_hash: "hash".to_string(),
            bytes: 4,
            reason: "test".to_string(),
        };
        let plan = CleanupPlan {
            id: "plan-1".to_string(),
            scan_id: "scan-1".to_string(),
            created_at: Utc::now(),
            actions: vec![action.clone()],
            total_bytes: 4,
        };
        let database = directory.path().join("legacy.db");
        let connection = Connection::open(&database).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE plans (
                    id TEXT PRIMARY KEY,
                    scan_id TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    plan_json TEXT NOT NULL
                );
                CREATE TABLE journal (
                    id TEXT PRIMARY KEY,
                    plan_id TEXT NOT NULL,
                    action_id TEXT NOT NULL,
                    source TEXT NOT NULL,
                    destination TEXT NOT NULL,
                    expected_hash TEXT NOT NULL,
                    bytes INTEGER NOT NULL,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    completed_at TEXT,
                    error TEXT
                );
                PRAGMA user_version = 1;",
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO plans(id, scan_id, created_at, plan_json) VALUES (?1, ?2, ?3, ?4)",
                params![
                    plan.id,
                    plan.scan_id,
                    plan.created_at.to_rfc3339(),
                    serde_json::to_string(&plan).unwrap()
                ],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO journal(id, plan_id, action_id, source, destination, expected_hash, bytes, status, created_at)
                 VALUES ('journal-1', ?1, ?2, ?3, ?4, ?5, ?6, 'completed', ?7)",
                params![plan.id, action.id, action.source.to_string_lossy(), action.destination.to_string_lossy(), action.expected_hash, action.bytes as i64, Utc::now().to_rfc3339()],
            )
            .unwrap();
        drop(connection);

        let store = Store::open(&database).unwrap();

        assert_eq!(
            store
                .journal_entry("journal-1")
                .unwrap()
                .unwrap()
                .authorized_root,
            root
        );
    }

    #[test]
    fn migrates_legacy_journal_with_safe_empty_scope() {
        let directory = tempdir().unwrap();
        let database = directory.path().join("filenest.db");
        let connection = Connection::open(&database).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE journal (
                    id TEXT PRIMARY KEY,
                    plan_id TEXT NOT NULL,
                    action_id TEXT NOT NULL,
                    source TEXT NOT NULL,
                    destination TEXT NOT NULL,
                    expected_hash TEXT NOT NULL,
                    bytes INTEGER NOT NULL,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    completed_at TEXT,
                    error TEXT
                );
                PRAGMA user_version = 1;",
            )
            .unwrap();
        drop(connection);

        Store::open(&database).unwrap();

        let connection = Connection::open(database).unwrap();
        let columns = connection
            .prepare("PRAGMA table_info(journal)")
            .unwrap()
            .query_map([], |row| row.get::<_, String>(1))
            .unwrap()
            .collect::<std::result::Result<Vec<_>, _>>()
            .unwrap();
        assert!(columns.iter().any(|column| column == "authorized_root"));
        assert_eq!(
            connection
                .pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
                .unwrap(),
            2
        );
    }
}
