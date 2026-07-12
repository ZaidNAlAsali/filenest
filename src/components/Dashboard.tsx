import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  Archive,
  ArrowRight,
  Check,
  ChevronRight,
  CircleAlert,
  Clock3,
  Copy,
  FileArchive,
  FileText,
  Folder,
  FolderOpen,
  HardDrive,
  Image,
  LayoutDashboard,
  LockKeyhole,
  Menu,
  Monitor,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Search,
  ShieldCheck,
  Sparkles,
  Video,
  X,
  Zap,
} from "lucide-react";
import clsx from "clsx";

import {
  chooseFolders,
  clearLocalHistory,
  createCleanupPlan,
  executeCleanupPlan,
  getKnownFolders,
  getLatestScan,
  getSettings,
  isDesktopRuntime,
  listActivity,
  runScan,
  saveSettings,
  searchFiles,
  undoOperation,
} from "../lib/bridge";
import { demoFolders, demoScan } from "../lib/demo";
import { demoSettings } from "../lib/demoOperational";
import type {
  AppSettings,
  CleanupPlan,
  ExecutionReport,
  FileCategory,
  JournalEntry,
  KnownFolder,
  ScanResult,
  SearchHit,
} from "../lib/types";
import {
  ActivityWorkspace,
  CleanupWorkspace,
  SearchWorkspace,
  SettingsWorkspace,
} from "./OperationalViews";

type View = "overview" | "duplicates" | "cleanup" | "activity" | "search" | "settings";

const categoryMeta: Record<FileCategory, { label: string; color: string; icon: typeof FileText }> = {
  document: { label: "Documents", color: "#6582e8", icon: FileText },
  image: { label: "Images", color: "#e793c2", icon: Image },
  video: { label: "Videos", color: "#8b71d9", icon: Video },
  audio: { label: "Audio", color: "#e9a35d", icon: Activity },
  archive: { label: "Archives", color: "#e6b84f", icon: FileArchive },
  installer: { label: "Installers", color: "#e27768", icon: Archive },
  code: { label: "Code", color: "#42a88d", icon: Zap },
  other: { label: "Other", color: "#9aa6b7", icon: MoreHorizontal },
};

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

function Sidebar({
  view,
  onView,
  scan,
  plan,
}: {
  view: View;
  onView: (view: View) => void;
  scan: ScanResult | null;
  plan: CleanupPlan | null;
}) {
  const items = [
    { id: "overview" as const, label: "Overview", icon: LayoutDashboard },
    { id: "duplicates" as const, label: "Duplicates", icon: Copy, badge: scan?.duplicateGroups.length ? String(scan.duplicateGroups.length) : undefined },
    { id: "cleanup" as const, label: "Cleanup plan", icon: Sparkles, badge: plan?.actions.length ? String(plan.actions.length) : undefined },
    { id: "activity" as const, label: "Activity & undo", icon: RotateCcw },
  ];
  return (
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark"><FolderOpen size={21} /></span><div><strong>FileNest</strong><small>LOCAL FILE CARE</small></div></div>
      <nav aria-label="Main navigation">
        <span className="nav-label">WORKSPACE</span>
        {items.map((item) => {
          const Icon = item.icon;
          return <button className={clsx("nav-item", view === item.id && "active")} key={item.id} onClick={() => onView(item.id)} type="button"><Icon size={18} /><span>{item.label}</span>{item.badge && <em>{item.badge}</em>}</button>;
        })}
        <span className="nav-label system-label">SYSTEM</span>
        <button className={clsx("nav-item", view === "search" && "active")} onClick={() => onView("search")} type="button"><Search size={18} /><span>Search files</span></button>
        <button className={clsx("nav-item", view === "settings" && "active")} onClick={() => onView("settings")} type="button"><ShieldCheck size={18} /><span>Safety settings</span></button>
      </nav>
      <div className="privacy-card"><LockKeyhole size={19} /><div><strong>Private by design</strong><span>FileNest has no upload or telemetry client.</span></div></div>
      <div className="sidebar-footer"><span className="status-dot" /><div><strong>Local engine ready</strong><small>Protected mode enabled</small></div><ChevronRight size={17} /></div>
    </aside>
  );
}

function StatCard({ icon: Icon, label, value, note, tone }: { icon: typeof HardDrive; label: string; value: string; note: string; tone: string }) {
  return <article className="stat-card"><span className="stat-icon" style={{ background: `${tone}18`, color: tone }}><Icon size={21} /></span><div><span>{label}</span><strong>{value}</strong><small>{note}</small></div></article>;
}

function FolderCard({ folder, scan }: { folder: KnownFolder; scan: ScanResult }) {
  const related = scan.files.filter((file) => file.root.toLowerCase().includes(folder.label.toLowerCase()));
  const demoCount = folder.id === "downloads" ? 742 : folder.id === "desktop" ? 318 : 224;
  const demoSize = (folder.id === "downloads" ? 4.2 : folder.id === "desktop" ? 1.7 : 0.9) * 1024 ** 3;
  const count = scan.id === "demo-scan" ? demoCount : related.length;
  const size = scan.id === "demo-scan" ? demoSize : related.reduce((sum, file) => sum + file.size, 0);
  const reviewCandidates = related.filter((file) => file.isStale).length;
  const reviewLabel = scan.id === "demo-scan"
    ? folder.id === "downloads" ? "19 suggestions" : folder.id === "desktop" ? "8 suggestions" : "Looks tidy"
    : reviewCandidates > 0 ? `${reviewCandidates} review candidates` : "Looks tidy";
  return <article className="folder-card"><span className="folder-icon"><Folder size={23} fill="currentColor" /></span><div className="folder-copy"><div><strong>{folder.label}</strong><span>{count.toLocaleString()} files</span></div><small>{folder.path}</small></div><div className="folder-size"><strong>{formatBytes(size)}</strong><span>{reviewLabel}</span></div><button aria-label={`More options for ${folder.label}`} type="button"><MoreHorizontal size={19} /></button></article>;
}

function Overview({ scan, folders, onScan, onReview }: { scan: ScanResult | null; folders: KnownFolder[]; onScan: () => void; onReview: () => void }) {
  if (!scan) {
    return <section className="panel view-panel empty-workspace"><span><ScanLine size={26} /></span><h2>Choose folders to begin</h2><p>FileNest has not scanned any files. Select only the folders you want reviewed; nothing changes during a scan.</p><button className="primary-button" onClick={onScan} type="button">Select folders</button></section>;
  }
  const maxCategory = Math.max(...scan.categories.map((item) => item.totalBytes), 1);
  const stalePackages = scan.files.filter((file) => file.isStale && (file.category === "installer" || file.category === "archive")).length;
  const looseDocuments = scan.files.filter((file) => file.category === "document" && file.relativePath.split(/[\\/]/).filter(Boolean).length === 1).length;
  const isDemo = scan.id === "demo-scan";
  return <>
    <section className="stats-grid">
      <StatCard icon={HardDrive} label="SPACE REVIEWED" value={formatBytes(scan.totalBytes)} note={`${scan.totalFiles.toLocaleString()} files indexed locally`} tone="#5576db" />
      <StatCard icon={Copy} label="DUPLICATE SPACE" value={formatBytes(scan.duplicateBytes)} note={`${scan.duplicateGroups.length} exact duplicate groups`} tone="#e59a48" />
      <StatCard icon={Clock3} label="STALE FILES" value={scan.staleFiles.toString()} note="Untouched for at least 180 days" tone="#b86bca" />
      <StatCard icon={ShieldCheck} label="SAFETY STATUS" value="Protected" note="Preview and undo are required" tone="#319a78" />
    </section>

    <section className="content-grid">
      <div className="panel folders-panel">
        <div className="panel-heading"><div><span className="eyebrow">SCAN LOCATIONS</span><h2>Your everyday folders</h2></div><button className="text-button" type="button">Manage folders <ArrowRight size={15} /></button></div>
        <div className="folder-list">{folders.map((folder) => <FolderCard folder={folder} scan={scan} key={folder.id} />)}</div>
      </div>

      <div className="panel storage-panel">
        <div className="panel-heading"><div><span className="eyebrow">STORAGE MIX</span><h2>What is using space</h2></div><button className="icon-button" aria-label="Storage options" type="button"><MoreHorizontal size={18} /></button></div>
        <div className="storage-total"><strong>{formatBytes(scan.totalBytes)}</strong><span>across selected folders</span></div>
        <div className="stacked-bar" aria-label="Storage composition">{scan.categories.map((item) => <span key={item.category} style={{ background: categoryMeta[item.category].color, width: `${Math.max((item.totalBytes / scan.totalBytes) * 100, 2)}%` }} />)}</div>
        <div className="category-list">{scan.categories.slice(0, 5).map((item) => { const meta = categoryMeta[item.category]; const Icon = meta.icon; return <div className="category-row" key={item.category}><span className="category-icon" style={{ color: meta.color, background: `${meta.color}15` }}><Icon size={16} /></span><div><strong>{meta.label}</strong><small>{item.fileCount.toLocaleString()} files</small></div><span className="mini-bar"><i style={{ background: meta.color, width: `${(item.totalBytes / maxCategory) * 100}%` }} /></span><b>{formatBytes(item.totalBytes)}</b></div>; })}</div>
      </div>
    </section>

    <section className="panel opportunity-panel">
      <div className="opportunity-callout"><span><Sparkles size={21} /></span><div><strong>Build a safe cleanup plan</strong><p>Review duplicate copies, old installers, archives, and loose files before any move. Nothing will be deleted.</p></div><button className="primary-button" onClick={onReview} type="button">{isDemo ? "Review 12 suggestions" : "Build cleanup plan"} <ArrowRight size={16} /></button></div>
      <div className="opportunity-items">
        <div><span className="op-icon amber"><Copy size={18} /></span><p><strong>{formatBytes(scan.duplicateBytes)} in exact duplicates</strong><small>Content verified with BLAKE3, not filenames</small></p><ChevronRight size={18} /></div>
        <div><span className="op-icon purple"><Archive size={18} /></span><p><strong>{isDemo ? 21 : stalePackages} old installers and archives</strong><small>Move to a dated review folder</small></p><ChevronRight size={18} /></div>
        <div><span className="op-icon blue"><FileText size={18} /></span><p><strong>{isDemo ? 46 : looseDocuments} loose documents</strong><small>Group by type without renaming</small></p><ChevronRight size={18} /></div>
      </div>
    </section>
  </>;
}

function Duplicates({ scan }: { scan: ScanResult | null }) {
  if (!scan) {
    return <section className="panel view-panel empty-workspace"><span><Copy size={26} /></span><h2>No scan available</h2><p>Run a selected-folder scan before reviewing exact duplicate groups.</p></section>;
  }
  return <section className="panel view-panel"><div className="panel-heading"><div><span className="eyebrow">CONTENT VERIFIED</span><h2>Exact duplicate groups</h2><p>Files are grouped only when their full BLAKE3 content hash matches.</p></div><span className="safe-pill"><ShieldCheck size={15} /> No automatic deletion</span></div><div className="duplicate-list">{scan.duplicateGroups.map((group, index) => <article className="duplicate-card" key={group.hash}><div className="duplicate-number">{index + 1}</div><div className="duplicate-main"><div><strong>{leaf(group.files[0])}</strong><span>{group.files.length} identical copies · {formatBytes(group.size)} each</span></div><div className="duplicate-paths">{group.files.slice(0, 3).map((file) => <span key={file}><Check size={14} />{file}</span>)}</div></div><div className="reclaim"><span>Potentially recoverable</span><strong>{formatBytes(group.reclaimableBytes)}</strong><button type="button">Review copies <ChevronRight size={16} /></button></div></article>)}</div></section>;
}

export function Dashboard() {
  const [view, setView] = useState<View>("overview");
  const [scan, setScan] = useState<ScanResult | null>(() => isDesktopRuntime() ? null : demoScan);
  const [folders, setFolders] = useState<KnownFolder[]>(() => isDesktopRuntime() ? [] : demoFolders);
  const [settings, setSettings] = useState<AppSettings>(demoSettings);
  const [plan, setPlan] = useState<CleanupPlan | null>(null);
  const [report, setReport] = useState<ExecutionReport | null>(null);
  const [activity, setActivity] = useState<JournalEntry[]>([]);
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [scanning, setScanning] = useState(false);
  const [working, setWorking] = useState(false);
  const [undoing, setUndoing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void Promise.all([
      getKnownFolders(),
      getLatestScan(),
      getSettings(),
      listActivity(),
    ]).then(([known, latest, savedSettings, entries]) => {
      if (known.length) setFolders(known);
      if (latest) setScan(latest);
      setSettings(savedSettings);
      setActivity(entries);
    }).catch(() => undefined);
  }, []);

  const lastScan = useMemo(() => scan ? new Date(scan.completedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "Not scanned", [scan]);
  const title: Record<View, string> = {
    overview: "Your files, finally under control",
    duplicates: "Duplicate review",
    cleanup: "Cleanup plan",
    activity: "Activity and undo",
    search: "Search your local index",
    settings: "Safety settings",
  };

  const startScan = async () => {
    setError(null);
    const roots = await chooseFolders();
    if (!roots.length) return;
    setScanning(true);
    try {
      setScan(await runScan(roots, settings));
      setPlan(null);
      setReport(null);
      setView("overview");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setScanning(false);
    }
  };

  const buildPlan = async () => {
    setError(null);
    setWorking(true);
    try {
      setPlan(await createCleanupPlan());
      setReport(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setWorking(false);
    }
  };

  const executePlan = async (actionIds: string[]) => {
    if (!plan) return;
    setError(null);
    setWorking(true);
    try {
      const result = await executeCleanupPlan(plan.id, actionIds);
      setReport(result);
      setActivity((current) => [...result.entries, ...current]);
      if (result.completed > 0) {
        setPlan(null);
        setView("activity");
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setWorking(false);
    }
  };

  const runSearch = async (query: string) => {
    setError(null);
    setWorking(true);
    try {
      setSearchHits(await searchFiles(query));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setWorking(false);
    }
  };

  const undo = async (journalId: string) => {
    setError(null);
    setUndoing(journalId);
    try {
      const updated = await undoOperation(journalId);
      setActivity((current) => current.map((entry) => entry.id === updated.id ? updated : entry));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setUndoing(null);
    }
  };

  const persistSettings = async (updated: AppSettings) => {
    setError(null);
    setWorking(true);
    try {
      await saveSettings(updated);
      setSettings(updated);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setWorking(false);
    }
  };

  const clearHistory = async () => {
    if (!window.confirm("Clear FileNest's local scan, search, plan, and operation history? Personal files will not be changed.")) return;
    setError(null);
    setWorking(true);
    try {
      await clearLocalHistory();
      setScan(null);
      setPlan(null);
      setReport(null);
      setActivity([]);
      setSearchHits([]);
      setView("overview");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setWorking(false);
    }
  };

  return <div className="app-shell">
    <Sidebar view={view} onView={setView} scan={scan} plan={plan} />
    <main className="workspace">
      <header className="topbar"><button className="menu-button" aria-label="Open navigation" type="button"><Menu size={20} /></button><div><span className="eyebrow">PRIVATE FILE WORKSPACE</span><h1>{title[view]}</h1></div><div className="topbar-actions"><span className="local-pill"><span /> Local only</span><span className="last-scan"><RefreshCw size={14} /> Last scan {lastScan}</span><button className="scan-button" disabled={scanning} onClick={() => void startScan()} type="button">{scanning ? <RefreshCw className="spin" size={17} /> : <ScanLine size={17} />}{scanning ? "Scanning safely..." : "Scan folders"}</button></div></header>
      {error && <div className="error-banner"><CircleAlert size={18} /><span>{error}</span><button onClick={() => setError(null)} aria-label="Dismiss error" type="button"><X size={16} /></button></div>}
      <div className="page-content">
        {view === "overview" && <Overview scan={scan} folders={folders} onScan={() => void startScan()} onReview={() => setView("cleanup")} />}
        {view === "duplicates" && <Duplicates scan={scan} />}
        {view === "cleanup" && <CleanupWorkspace key={plan?.id ?? "empty-plan"} plan={plan} busy={working} report={report} onBuild={buildPlan} onExecute={executePlan} />}
        {view === "activity" && <ActivityWorkspace entries={activity} busyId={undoing} onUndo={undo} />}
        {view === "search" && <SearchWorkspace busy={working} hits={searchHits} onSearch={runSearch} />}
        {view === "settings" && <SettingsWorkspace key={`${settings.staleDays}-${settings.largeFileThreshold}-${settings.includeHidden}`} initial={settings} busy={working} onSave={persistSettings} onClearHistory={clearHistory} />}
      </div>
      <footer><span><Monitor size={14} /> All analysis happens on this computer</span><span>FileNest 0.1.0 · Protected mode</span></footer>
    </main>
  </div>;
}
