export type FileCategory =
  | "document"
  | "image"
  | "video"
  | "audio"
  | "archive"
  | "installer"
  | "code"
  | "other";

export interface KnownFolder {
  id: string;
  label: string;
  path: string;
  available: boolean;
}

export interface FileRecord {
  root: string;
  path: string;
  relativePath: string;
  name: string;
  extension: string | null;
  size: number;
  modifiedAt: string | null;
  category: FileCategory;
  hash: string | null;
  isHidden: boolean;
  isStale: boolean;
  isLarge: boolean;
}

export interface DuplicateGroup {
  hash: string;
  size: number;
  files: string[];
  reclaimableBytes: number;
}

export interface ScanIssue {
  path: string | null;
  message: string;
}

export interface CategoryTotal {
  category: FileCategory;
  fileCount: number;
  totalBytes: number;
}

export interface ScanResult {
  id: string;
  startedAt: string;
  completedAt: string;
  roots: string[];
  files: FileRecord[];
  duplicateGroups: DuplicateGroup[];
  issues: ScanIssue[];
  totalFiles: number;
  totalBytes: number;
  duplicateBytes: number;
  staleFiles: number;
  largeFiles: number;
  categories: CategoryTotal[];
}

export type SuggestionKind = "organize" | "review_stale" | "review_duplicate";

export interface PlannedMove {
  id: string;
  kind: SuggestionKind;
  source: string;
  destination: string;
  authorizedRoot: string;
  expectedHash: string;
  bytes: number;
  reason: string;
}

export interface CleanupPlan {
  id: string;
  scanId: string;
  createdAt: string;
  actions: PlannedMove[];
  totalBytes: number;
}

export type OperationStatus = "pending" | "reverting" | "completed" | "failed" | "reverted" | "revert_failed";

export interface JournalEntry {
  id: string;
  planId: string;
  actionId: string;
  source: string;
  destination: string;
  authorizedRoot: string;
  expectedHash: string;
  bytes: number;
  status: OperationStatus;
  createdAt: string;
  completedAt: string | null;
  error: string | null;
}

export interface ExecutionReport {
  planId: string;
  completed: number;
  failed: number;
  entries: JournalEntry[];
}

export interface SearchHit {
  scanId: string;
  path: string;
  name: string;
  size: number;
  category: FileCategory;
  modifiedAt: string | null;
}

export interface AppSettings {
  includeHidden: boolean;
  staleDays: number;
  largeFileThreshold: number;
}
