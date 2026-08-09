import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";

import { demoFolders, demoScan } from "./demo";
import {
  demoJournal,
  demoPlan,
  demoSearchHits,
  demoSettings,
} from "./demoOperational";
import type {
  AppSettings,
  CleanupPlan,
  ExecutionReport,
  JournalEntry,
  KnownFolder,
  ScanResult,
  SearchHit,
} from "./types";

export const isDesktopRuntime = () => "__TAURI_INTERNALS__" in window;

export async function getKnownFolders(): Promise<KnownFolder[]> {
  if (!isDesktopRuntime()) return demoFolders;
  return invoke<KnownFolder[]>("get_known_folders");
}

export async function chooseFolders(): Promise<string[]> {
  if (!isDesktopRuntime()) return demoScan.roots;
  const selected = await open({
    directory: true,
    multiple: true,
    title: "Choose folders to scan locally",
  });
  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export async function runScan(
  roots: string[],
  settings: AppSettings = demoSettings,
): Promise<ScanResult> {
  if (!isDesktopRuntime()) {
    await new Promise((resolve) => window.setTimeout(resolve, 650));
    return demoScan;
  }
  return invoke<ScanResult>("scan_folders", {
    request: {
      roots,
      includeHidden: settings.includeHidden,
      staleDays: settings.staleDays,
      largeFileThreshold: settings.largeFileThreshold,
    },
  });
}

export async function getLatestScan(): Promise<ScanResult | null> {
  if (!isDesktopRuntime()) return demoScan;
  return invoke<ScanResult | null>("get_latest_scan");
}

export async function createCleanupPlan(): Promise<CleanupPlan> {
  if (!isDesktopRuntime()) return demoPlan;
  return invoke<CleanupPlan>("create_cleanup_plan");
}

export async function executeCleanupPlan(
  planId: string,
  actionIds: string[],
): Promise<ExecutionReport> {
  if (!isDesktopRuntime()) {
    const entries = demoPlan.actions
      .filter((action) => actionIds.includes(action.id))
      .map<JournalEntry>((action) => ({
        id: `demo-journal-${action.id}`,
        planId,
        actionId: action.id,
        source: action.source,
        destination: action.destination,
        authorizedRoot: action.authorizedRoot,
        expectedHash: action.expectedHash,
        bytes: action.bytes,
        status: "completed",
        createdAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        error: null,
      }));
    return { planId, completed: entries.length, failed: 0, entries };
  }
  return invoke<ExecutionReport>("execute_cleanup_plan", {
    request: { planId, actionIds },
  });
}

export async function searchFiles(query: string): Promise<SearchHit[]> {
  if (!isDesktopRuntime()) {
    const normalized = query.toLowerCase();
    return demoSearchHits.filter((hit) =>
      `${hit.name} ${hit.path}`.toLowerCase().includes(normalized),
    );
  }
  return invoke<SearchHit[]>("search_files", { query, limit: 100 });
}

export async function listActivity(): Promise<JournalEntry[]> {
  if (!isDesktopRuntime()) return demoJournal;
  return invoke<JournalEntry[]>("list_activity", { limit: 100 });
}

export async function undoOperation(journalId: string): Promise<JournalEntry> {
  if (!isDesktopRuntime()) {
    const entry = demoJournal.find((item) => item.id === journalId) ?? demoJournal[0];
    return { ...entry, status: "reverted", completedAt: new Date().toISOString() };
  }
  return invoke<JournalEntry>("undo_cleanup_operation", { journalId });
}

export async function getSettings(): Promise<AppSettings> {
  if (!isDesktopRuntime()) return demoSettings;
  return invoke<AppSettings>("get_settings");
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  if (!isDesktopRuntime()) return;
  return invoke<void>("save_settings", { settings });
}

export async function clearLocalScanData(): Promise<void> {
  if (!isDesktopRuntime()) return;
  return invoke<void>("clear_local_scan_data");
}
