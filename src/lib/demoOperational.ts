import type {
  AppSettings,
  CleanupPlan,
  JournalEntry,
  SearchHit,
} from "./types";

const now = new Date().toISOString();
const mb = 1024 * 1024;

export const demoSettings: AppSettings = {
  includeHidden: false,
  staleDays: 180,
  largeFileThreshold: 500 * mb,
};

export const demoPlan: CleanupPlan = {
  id: "demo-plan",
  scanId: "demo-scan",
  createdAt: now,
  totalBytes: 1.826 * 1024 * mb,
  actions: [
    {
      id: "demo-action-installers",
      kind: "review_stale",
      source: "C:\\Users\\Demo\\Downloads\\setup-old.exe",
      destination: "C:\\Users\\Demo\\Downloads\\FileNest Review\\Stale installers and archives\\setup-old.exe",
      authorizedRoot: "C:\\Users\\Demo\\Downloads",
      expectedHash: "demo-installer-hash",
      bytes: 618 * mb,
      reason: "Installer untouched beyond the stale-file threshold",
    },
    {
      id: "demo-action-documents",
      kind: "organize",
      source: "C:\\Users\\Demo\\Downloads\\Invoices-2025.pdf",
      destination: "C:\\Users\\Demo\\Downloads\\FileNest Review\\Documents\\Invoices-2025.pdf",
      authorizedRoot: "C:\\Users\\Demo\\Downloads",
      expectedHash: "demo-document-hash",
      bytes: 312 * mb,
      reason: "Loose file can be grouped by type without renaming",
    },
    {
      id: "demo-action-duplicates",
      kind: "review_duplicate",
      source: "C:\\Users\\Demo\\Desktop\\product-shoot-final (1).zip",
      destination: "C:\\Users\\Demo\\Desktop\\FileNest Review\\Duplicates\\product-shoot-final (1).zip",
      authorizedRoot: "C:\\Users\\Demo\\Desktop",
      expectedHash: "demo-duplicate-hash",
      bytes: 896 * mb,
      reason: "Exact duplicate verified by full-file BLAKE3 hash",
    },
  ],
};

export const demoJournal: JournalEntry[] = [
  {
    id: "demo-journal-1",
    planId: "previous-plan",
    actionId: "previous-action-1",
    source: "C:\\Users\\Demo\\Downloads\\Project-Brief.pdf",
    destination: "C:\\Users\\Demo\\Downloads\\FileNest Review\\Documents\\Project-Brief.pdf",
    authorizedRoot: "C:\\Users\\Demo\\Downloads",
    expectedHash: "demo-journal-hash-1",
    bytes: 12 * mb,
    status: "completed",
    createdAt: now,
    completedAt: now,
    error: null,
  },
  {
    id: "demo-journal-2",
    planId: "previous-plan",
    actionId: "previous-action-2",
    source: "C:\\Users\\Demo\\Downloads\\old-installer.exe",
    destination: "C:\\Users\\Demo\\Downloads\\FileNest Review\\Stale installers and archives\\old-installer.exe",
    authorizedRoot: "C:\\Users\\Demo\\Downloads",
    expectedHash: "demo-journal-hash-2",
    bytes: 208 * mb,
    status: "reverted",
    createdAt: now,
    completedAt: now,
    error: null,
  },
];

export const demoSearchHits: SearchHit[] = [
  {
    scanId: "demo-scan",
    path: "C:\\Users\\Demo\\Downloads\\Invoices-2025.pdf",
    name: "Invoices-2025.pdf",
    size: 18 * mb,
    category: "document",
    modifiedAt: now,
  },
  {
    scanId: "demo-scan",
    path: "C:\\Users\\Demo\\Desktop\\Invoices-2025.pdf",
    name: "Invoices-2025.pdf",
    size: 18 * mb,
    category: "document",
    modifiedAt: now,
  },
];
