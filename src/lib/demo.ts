import type { FileCategory, ScanResult } from "./types";

const now = new Date().toISOString();
const mb = 1024 * 1024;

const category = (name: FileCategory, fileCount: number, totalBytes: number) => ({
  category: name,
  fileCount,
  totalBytes,
});

export const demoScan: ScanResult = {
  id: "demo-scan",
  startedAt: now,
  completedAt: now,
  roots: ["C:\\Users\\Demo\\Downloads", "C:\\Users\\Demo\\Desktop"],
  totalFiles: 1284,
  totalBytes: 6.8 * 1024 * mb,
  duplicateBytes: 1.4 * 1024 * mb,
  staleFiles: 46,
  largeFiles: 8,
  issues: [],
  categories: [
    category("video", 38, 2.4 * 1024 * mb),
    category("archive", 94, 1.5 * 1024 * mb),
    category("document", 486, 1.1 * 1024 * mb),
    category("image", 412, 980 * mb),
    category("installer", 73, 620 * mb),
    category("other", 181, 228 * mb),
  ],
  duplicateGroups: [
    {
      hash: "b3-demo-product-photos",
      size: 186 * mb,
      reclaimableBytes: 558 * mb,
      files: [
        "Downloads\\product-shoot-final.zip",
        "Desktop\\product-shoot-final (1).zip",
        "Downloads\\Archive\\product-shoot-final.zip",
        "Desktop\\Old\\product-shoot-final.zip",
      ],
    },
    {
      hash: "b3-demo-course-recording",
      size: 284 * mb,
      reclaimableBytes: 284 * mb,
      files: ["Downloads\\course-recording.mp4", "Desktop\\course-recording-copy.mp4"],
    },
    {
      hash: "b3-demo-invoices",
      size: 18 * mb,
      reclaimableBytes: 54 * mb,
      files: [
        "Downloads\\Invoices-2025.pdf",
        "Desktop\\Invoices-2025.pdf",
        "Downloads\\Invoices-2025 (2).pdf",
        "Documents\\Archive\\Invoices-2025.pdf",
      ],
    },
  ],
  files: [
    {
      root: "C:\\Users\\Demo\\Downloads",
      path: "C:\\Users\\Demo\\Downloads\\DesignAssets.zip",
      relativePath: "DesignAssets.zip",
      name: "DesignAssets.zip",
      extension: "zip",
      size: 412 * mb,
      modifiedAt: now,
      category: "archive",
      hash: "demo-1",
      isHidden: false,
      isStale: true,
      isLarge: false,
    },
    {
      root: "C:\\Users\\Demo\\Downloads",
      path: "C:\\Users\\Demo\\Downloads\\setup-old.exe",
      relativePath: "setup-old.exe",
      name: "setup-old.exe",
      extension: "exe",
      size: 198 * mb,
      modifiedAt: now,
      category: "installer",
      hash: null,
      isHidden: false,
      isStale: true,
      isLarge: false,
    },
    {
      root: "C:\\Users\\Demo\\Desktop",
      path: "C:\\Users\\Demo\\Desktop\\screen-recording.mp4",
      relativePath: "screen-recording.mp4",
      name: "screen-recording.mp4",
      extension: "mp4",
      size: 1.2 * 1024 * mb,
      modifiedAt: now,
      category: "video",
      hash: null,
      isHidden: false,
      isStale: false,
      isLarge: true,
    },
  ],
};

export const demoFolders = [
  { id: "downloads", label: "Downloads", path: "C:\\Users\\Demo\\Downloads", available: true },
  { id: "desktop", label: "Desktop", path: "C:\\Users\\Demo\\Desktop", available: true },
  { id: "documents", label: "Documents", path: "C:\\Users\\Demo\\Documents", available: true },
];
