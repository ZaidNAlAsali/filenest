use std::path::PathBuf;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileCategory {
    Document,
    Image,
    Video,
    Audio,
    Archive,
    Installer,
    Code,
    Other,
}

impl FileCategory {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Document => "document",
            Self::Image => "image",
            Self::Video => "video",
            Self::Audio => "audio",
            Self::Archive => "archive",
            Self::Installer => "installer",
            Self::Code => "code",
            Self::Other => "other",
        }
    }
}

impl TryFrom<&str> for FileCategory {
    type Error = String;

    fn try_from(value: &str) -> std::result::Result<Self, Self::Error> {
        match value {
            "document" => Ok(Self::Document),
            "image" => Ok(Self::Image),
            "video" => Ok(Self::Video),
            "audio" => Ok(Self::Audio),
            "archive" => Ok(Self::Archive),
            "installer" => Ok(Self::Installer),
            "code" => Ok(Self::Code),
            "other" => Ok(Self::Other),
            _ => Err(format!("Unknown file category: {value}")),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanRequest {
    pub roots: Vec<PathBuf>,
    #[serde(default)]
    pub include_hidden: bool,
    #[serde(default = "default_stale_days")]
    pub stale_days: u32,
    #[serde(default = "default_large_file_threshold")]
    pub large_file_threshold: u64,
}

const fn default_stale_days() -> u32 {
    180
}

const fn default_large_file_threshold() -> u64 {
    500 * 1024 * 1024
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileRecord {
    pub root: PathBuf,
    pub path: PathBuf,
    pub relative_path: PathBuf,
    pub name: String,
    pub extension: Option<String>,
    pub size: u64,
    pub modified_at: Option<DateTime<Utc>>,
    pub category: FileCategory,
    pub hash: Option<String>,
    pub is_hidden: bool,
    pub is_stale: bool,
    pub is_large: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub hash: String,
    pub size: u64,
    pub files: Vec<PathBuf>,
    pub reclaimable_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanIssue {
    pub path: Option<PathBuf>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryTotal {
    pub category: FileCategory,
    pub file_count: usize,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub id: String,
    pub started_at: DateTime<Utc>,
    pub completed_at: DateTime<Utc>,
    pub roots: Vec<PathBuf>,
    pub files: Vec<FileRecord>,
    pub duplicate_groups: Vec<DuplicateGroup>,
    pub issues: Vec<ScanIssue>,
    pub total_files: usize,
    pub total_bytes: u64,
    pub duplicate_bytes: u64,
    pub stale_files: usize,
    pub large_files: usize,
    pub categories: Vec<CategoryTotal>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownFolder {
    pub id: String,
    pub label: String,
    pub path: PathBuf,
    pub available: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SuggestionKind {
    Organize,
    ReviewStale,
    ReviewDuplicate,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedMove {
    pub id: String,
    pub kind: SuggestionKind,
    pub source: PathBuf,
    pub destination: PathBuf,
    pub authorized_root: PathBuf,
    pub expected_hash: String,
    pub bytes: u64,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupPlan {
    pub id: String,
    pub scan_id: String,
    pub created_at: DateTime<Utc>,
    pub actions: Vec<PlannedMove>,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutePlanRequest {
    pub plan_id: String,
    pub action_ids: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OperationStatus {
    Pending,
    Reverting,
    Completed,
    Failed,
    Reverted,
    RevertFailed,
}

impl OperationStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Reverting => "reverting",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Reverted => "reverted",
            Self::RevertFailed => "revert_failed",
        }
    }
}

impl TryFrom<&str> for OperationStatus {
    type Error = String;

    fn try_from(value: &str) -> std::result::Result<Self, Self::Error> {
        match value {
            "pending" => Ok(Self::Pending),
            "reverting" => Ok(Self::Reverting),
            "completed" => Ok(Self::Completed),
            "failed" => Ok(Self::Failed),
            "reverted" => Ok(Self::Reverted),
            "revert_failed" => Ok(Self::RevertFailed),
            _ => Err(format!("Unknown operation status: {value}")),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalEntry {
    pub id: String,
    pub plan_id: String,
    pub action_id: String,
    pub source: PathBuf,
    pub destination: PathBuf,
    pub authorized_root: PathBuf,
    pub expected_hash: String,
    pub bytes: u64,
    pub status: OperationStatus,
    pub created_at: DateTime<Utc>,
    pub completed_at: Option<DateTime<Utc>>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionReport {
    pub plan_id: String,
    pub completed: usize,
    pub failed: usize,
    pub entries: Vec<JournalEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub scan_id: String,
    pub path: PathBuf,
    pub name: String,
    pub size: u64,
    pub category: FileCategory,
    pub modified_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub include_hidden: bool,
    pub stale_days: u32,
    pub large_file_threshold: u64,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            include_hidden: false,
            stale_days: 180,
            large_file_threshold: 500 * 1024 * 1024,
        }
    }
}
