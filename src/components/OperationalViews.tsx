import { useState } from "react";
import {
  Archive,
  Check,
  ChevronRight,
  CircleAlert,
  Copy,
  FileText,
  FolderSearch,
  HardDrive,
  LockKeyhole,
  Play,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import clsx from "clsx";

import type {
  AppSettings,
  CleanupPlan,
  ExecutionReport,
  JournalEntry,
  PlannedMove,
  SearchHit,
} from "../lib/types";

const formatBytes = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** unit;
  return `${value >= 10 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
};

const leaf = (path: string) => {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
};

const actionIcon = (action: PlannedMove) => {
  if (action.kind === "review_duplicate") return Copy;
  if (action.kind === "review_stale") return Archive;
  return FileText;
};

const MAX_APPROVED_ACTIONS = 500;

const journalPresentation = (entry: JournalEntry) => {
  switch (entry.status) {
    case "pending":
      return { title: "Move pending", label: "Pending", hashVerified: false, failed: false };
    case "reverting":
      return { title: "Undo in progress", label: "Reverting", hashVerified: true, failed: false };
    case "completed":
      return { title: "Move completed", label: "Completed", hashVerified: true, failed: false };
    case "failed":
      return { title: "Move failed", label: "Failed", hashVerified: false, failed: true };
    case "reverted":
      return { title: "Move successfully undone", label: "Reverted", hashVerified: true, failed: false };
    case "revert_failed":
      return { title: "Undo failed", label: "Undo failed", hashVerified: false, failed: true };
  }
};

export function CleanupWorkspace({
  plan,
  busy,
  report,
  onBuild,
  onExecute,
}: {
  plan: CleanupPlan | null;
  busy: boolean;
  report: ExecutionReport | null;
  onBuild: () => Promise<void>;
  onExecute: (actionIds: string[]) => Promise<void>;
}) {
  const [selected, setSelected] = useState<string[]>([]);

  if (!plan) {
    return <section className="panel view-panel empty-workspace"><span><SlidersHorizontal size={25} /></span><h2>Build a cleanup plan from your latest scan</h2><p>FileNest will calculate safe move suggestions. Nothing changes until you review and approve individual actions.</p><button className="primary-button" disabled={busy} onClick={() => void onBuild()} type="button">Create cleanup plan</button><div className="empty-steps" aria-label="Cleanup plan process"><span><b>1</b><strong>FileNest suggests</strong><small>Moves only, never deletes</small></span><span><b>2</b><strong>You choose</strong><small>Approve individual actions</small></span><span><b>3</b><strong>Every move is journaled</strong><small>Eligible changes can be undone</small></span></div></section>;
  }

  const toggle = (id: string) => setSelected((current) => {
    if (current.includes(id)) return current.filter((item) => item !== id);
    if (current.length >= MAX_APPROVED_ACTIONS) return current;
    return [...current, id];
  });
  const selectableIds = plan.actions
    .slice(0, MAX_APPROVED_ACTIONS)
    .map((action) => action.id);
  const intendedBulkSelectionIsActive =
    selected.length === selectableIds.length
    && selectableIds.every((id) => selected.includes(id));
  const selectAllLabel = plan.actions.length > MAX_APPROVED_ACTIONS
    ? `Select first ${MAX_APPROVED_ACTIONS}`
    : `Select all ${plan.actions.length}`;
  const executionLabel = `Execute ${selected.length} approved ${selected.length === 1 ? "move" : "moves"}`;

  return <section className="panel view-panel">
    <div className="panel-heading"><div><span className="eyebrow">PREVIEW BEFORE ACTION</span><h2>Cleanup plan</h2><p>Select only the moves you want. Every completed action is recorded for verified undo.</p></div><span className="safe-pill"><LockKeyhole size={15} /> 0 files will be deleted</span></div>
    {report && <div className={clsx("result-banner", report.failed > 0 && "warning")}><ShieldCheck size={18} /><span><strong>{report.completed} moves completed</strong>{report.failed > 0 ? ` · ${report.failed} stopped safely` : " · every result was verified"}</span></div>}
    <div className="plan-approval-bar"><div><strong>{selected.length} of {plan.actions.length} approved</strong><small>At most 500 moves can be approved in one execution.</small></div><div><button className="quiet-button" disabled={busy || selectableIds.length === 0 || intendedBulkSelectionIsActive} onClick={() => setSelected(selectableIds)} type="button">{selectAllLabel}</button><button className="quiet-button" disabled={busy || selected.length === 0} onClick={() => setSelected([])} type="button">Deselect all</button></div></div>
    <div className="plan-list">{plan.actions.map((action) => { const Icon = actionIcon(action); const active = selected.includes(action.id); return <button aria-pressed={active} className={clsx("plan-row", active && "selected")} key={action.id} onClick={() => toggle(action.id)} type="button"><span className="check-box">{active && <Check size={14} />}</span><span className="plan-icon"><Icon size={19} /></span><span><strong>{leaf(action.source)}</strong><small>{action.reason}</small><em>{action.source} → {action.destination}</em></span><b>{formatBytes(action.bytes)}</b><ChevronRight size={18} /></button>; })}</div>
    <div className="plan-footer"><div><ShieldCheck size={20} /><p><strong>Protected execution</strong><span>Source hash, approved root, destination conflicts, and file size are checked again immediately before every move.</span></p></div><button className="primary-button" disabled={busy || selected.length === 0} onClick={() => void onExecute(selected)} type="button"><Play size={16} /> {busy ? "Verifying..." : executionLabel}</button></div>
  </section>;
}

export function SearchWorkspace({
  busy,
  hits,
  onSearch,
}: {
  busy: boolean;
  hits: SearchHit[];
  onSearch: (query: string) => Promise<void>;
}) {
  const [query, setQuery] = useState("Invoices");
  return <section className="panel view-panel">
    <div className="panel-heading"><div><span className="eyebrow">LOCAL INDEX</span><h2>Search indexed files</h2><p>Search filenames and paths from the most recent scan. FileNest does not transmit indexed content.</p></div><span className="safe-pill"><HardDrive size={15} /> SQLite FTS5</span></div>
    <form className="search-form" onSubmit={(event) => { event.preventDefault(); void onSearch(query); }}><Search size={19} /><input aria-label="Search filenames and paths" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search filenames and paths" /><button className="primary-button" disabled={busy || !query.trim()} type="submit">{busy ? "Searching..." : "Search"}</button></form>
    <div className="search-results">{hits.length === 0 ? <div className="empty-inline"><FolderSearch size={24} /><strong>No matching indexed files</strong><span>Run a scan or try a different filename.</span></div> : hits.map((hit) => <article key={hit.path}><span className="result-file-icon"><FileText size={18} /></span><div><strong>{hit.name}</strong><small>{hit.path}</small></div><span className="result-category">{hit.category}</span><b>{formatBytes(hit.size)}</b></article>)}</div>
  </section>;
}

export function ActivityWorkspace({
  entries,
  busyId,
  onUndo,
}: {
  entries: JournalEntry[];
  busyId: string | null;
  onUndo: (id: string) => Promise<void>;
}) {
  return <section className="panel view-panel"><div className="panel-heading"><div><span className="eyebrow">REVERSIBLE HISTORY</span><h2>Activity and undo</h2><p>Every approved filesystem change is journaled before it begins.</p></div><span className="safe-pill"><ShieldCheck size={15} /> Crash recovery enabled</span></div><div className="timeline">{entries.length === 0 ? <div className="empty-inline"><RotateCcw size={24} /><strong>No filesystem changes yet</strong><span>Scans are read-only and do not appear in this operation journal.</span></div> : entries.map((entry) => { const presentation = journalPresentation(entry); const canUndo = entry.status === "completed" || entry.status === "revert_failed"; return <div className="timeline-item" key={entry.id}><span className={clsx("timeline-dot", (entry.status === "completed" || entry.status === "reverted") && "complete", presentation.failed && "failed")} >{presentation.failed ? <CircleAlert size={14} /> : entry.status === "pending" || entry.status === "reverting" ? <RotateCcw size={14} /> : <Check size={14} />}</span><div><strong>{presentation.title}</strong><p>{entry.source} → {entry.destination}</p><small><span>{new Date(entry.createdAt).toLocaleString()}</span> · <span>{formatBytes(entry.bytes)}</span>{presentation.hashVerified && <> · <span>hash verified</span></>}</small>{entry.error && <em>{entry.error}</em>}</div><div className="journal-actions"><span className={clsx("journal-status", (entry.status === "reverted" || entry.status === "pending" || entry.status === "reverting") && "neutral", presentation.failed && "failed")}>{presentation.label}</span>{canUndo && <button className="secondary-button" disabled={busyId === entry.id} onClick={() => void onUndo(entry.id)} type="button"><RotateCcw size={14} /> {busyId === entry.id ? "Undoing..." : "Undo"}</button>}</div></div>; })}</div></section>;
}

export function SettingsWorkspace({
  initial,
  busy,
  onSave,
  onClearScanData,
}: {
  initial: AppSettings;
  busy: boolean;
  onSave: (settings: AppSettings) => Promise<void>;
  onClearScanData: () => Promise<void>;
}) {
  const [settings, setSettings] = useState(initial);
  const largeMb = Math.round(settings.largeFileThreshold / 1024 / 1024);
  return <section className="panel view-panel settings-workspace"><div className="panel-heading"><div><span className="eyebrow">SAFETY SETTINGS</span><h2>Scanning boundaries</h2><p>These settings affect future scans only. FileNest never scans a folder you did not select.</p></div><span className="safe-pill"><LockKeyhole size={15} /> Local configuration</span></div><div className="settings-list"><label className="setting-row"><span><strong>Include hidden files</strong><small>System files remain excluded. Enable this only when hidden user files should be indexed.</small></span><input type="checkbox" checked={settings.includeHidden} onChange={(event) => setSettings((current) => ({ ...current, includeHidden: event.target.checked }))} /></label><label className="setting-row"><span><strong>Stale-file threshold</strong><small>Files older than this are highlighted for review, never automatically moved.</small></span><div className="number-field"><input aria-label="Stale file days" min="1" max="3650" type="number" value={settings.staleDays} onChange={(event) => setSettings((current) => ({ ...current, staleDays: Number(event.target.value) }))} /><em>days</em></div></label><label className="setting-row"><span><strong>Large-file threshold</strong><small>Files at or above this size receive a storage insight marker.</small></span><div className="number-field"><input aria-label="Large file megabytes" min="1" max="1048576" type="number" value={largeMb} onChange={(event) => setSettings((current) => ({ ...current, largeFileThreshold: Number(event.target.value) * 1024 * 1024 }))} /><em>MB</em></div></label></div><div className="settings-footer"><div><ShieldCheck size={19} /><span><strong>Safe defaults</strong><small>Hidden files off · 180 stale days · 500 MB large-file threshold</small></span></div><button className="primary-button" disabled={busy} onClick={() => void onSave(settings)} type="button">{busy ? "Saving..." : "Save settings"}</button></div><div className="settings-footer"><div><RotateCcw size={19} /><span><strong>Clear scan data</strong><small>Removes scan snapshots, search index, and cleanup plans. Activity and undo records are kept; files are not touched.</small></span></div><button className="secondary-button" disabled={busy} onClick={() => void onClearScanData()} type="button">Clear scan data</button></div></section>;
}
