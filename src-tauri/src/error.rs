use thiserror::Error;

#[derive(Debug, Error)]
pub enum FileNestError {
    #[error("The request is not valid: {0}")]
    InvalidRequest(String),
    #[error("A file changed before the operation could finish: {0}")]
    Conflict(String),
    #[error("File integrity verification failed: {0}")]
    Integrity(String),
    #[error("The local database could not complete the operation")]
    Database(#[from] rusqlite::Error),
    #[error("Stored FileNest data could not be decoded")]
    Json(#[from] serde_json::Error),
    #[error("The filesystem could not complete the operation: {0}")]
    Io(#[from] std::io::Error),
}

pub type Result<T> = std::result::Result<T, FileNestError>;
