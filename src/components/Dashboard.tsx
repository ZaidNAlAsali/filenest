import clsx from "clsx";
import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  Archive,
  ArrowRight,
  ArrowUpRight,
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
  LayoutGrid,
  Leaf,
  ListChecks,
  LockKeyhole,
  Monitor,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Video,
  X,
  Zap,
} from "lucide-react";

import {
  chooseFolders,
  clearLocalScanData,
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

type CategoryMeta = {
  label: string;
  color: string;
  icon: typeof FileText;
};

const categoryMeta: Record<FileCategory, CategoryMeta> = {
  document: { label: "Documents", color: "#4564dc", icon: FileText },
  image: { label: "Images", color: "#ff7657", icon: Image },
  video: { label: "Videos", color: "#7b58c7", icon: Video },
  audio: { label: "Audio", color: "#f0aa3c", icon: Activity },
  archive: { label: "Archives", color: "#de8e36", icon: FileArchive },
  installer: { label: "Installers", color: "#d84f68", icon: Archive },
  code: { label: "Code", color: "#2a9d79", icon: Zap },
  other: { label: "Other", color: "#9ba0aa", icon: MoreHorizontal },
};

const navigation: Array<{ id: View; label: string; icon: typeof LayoutGrid }> = [
  { id: "overview", label: "Home", icon: LayoutGrid },
  { id: "duplicates", label: "Duplicates", icon: Copy },
  { id: "cleanup", label: "Plan", icon: ListChecks },
  { id: "activity", label: "History", icon: RotateCcw },
  { id: "search", label: "Find", icon: Search },
  { id: "settings", label: "Settings", icon: Settings2 },
];

const viewCopy: Record<View, { eyebrow: string; title: string; description: string }> = {
  overview: {
    eyebrow: "YOUR LOCAL FILE SPACE",
    title: "A calmer home for everything you keep.",
    description: "See what is taking space, understand what can be tidied, and approve every change before it happens.",
  },
  duplicates: {
    eyebrow: "EXACT MATCHES ONLY",
    title: "Same bytes. Different places.",
    description: "Compare content-verified duplicate groups without guessing from filenames or deleting anything automatically.",
  },
  cleanup: {
    eyebrow: "YOU STAY IN CONTROL",
    title: "A plan before a single move.",
    description: "Choose individual suggestions, inspect their destination, and approve only the changes that make sense.",
  },
  activity: {
    eyebrow: "A REVERSIBLE PAPER TRAIL",
    title: "Every move has a way back.",
    description: "Review the local operation journal and undo eligible moves after FileNest verifies the destination is unchanged.",
  },
  search: {
    eyebrow: "PRIVATE, FAST, ON-DEVICE",
    title: "Find a file without sending a thing.",
    description: "Search the filename and path index stored in your local SQLite database.",
  },
  settings: {
    eyebrow: "YOUR BOUNDARIES",
    title: "Tune the scan, not your trust.",
    description: "Control future scan thresholds and remove FileNest metadata without touching personal files.",
  },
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

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

function AppChrome({
  view,
  scan,
  plan,
  scanning,
  onView,
  onScan,
}: {
  view: View;
  scan: ScanResult | null;
  plan: CleanupPlan | null;
  scanning: boolean;
  onView: (next: View) => void;
  onScan: () => void;
}) {
  const badge = (id: View) => {
    if (id === "duplicates" && scan?.duplicateGroups.length) return scan.duplicateGroups.length;
    if (id === "cleanup" && plan?.actions.length) return plan.actions.length;
    return null;
  };

  return (
    <header className="app-chrome">
      <button className="wordmark" onClick={() => onView("overview")} type="button" aria-label="FileNest home">
        <BrandMark />
        <span><strong>FileNest</strong><small>file care, on your terms</small></span>
      </button>

      <nav className="view-switcher" aria-label="Main navigation">
        {navigation.map((item) => {
          const Icon = item.icon;
          const count = badge(item.id);
          return (
            <button
              className={clsx(view === item.id && "active")}
              key={item.id}
              onClick={() => onView(item.id)}
              type="button"
            >
              <Icon size={16} />
              <span>{item.label}</span>
              {count !== null && <em>{count}</em>}
            </button>
          );
        })}
      </nav>

      <div className="chrome-actions">
        <span className="privacy-status"><i /> On-device</span>
        <button className="scan-button" disabled={scanning} onClick={onScan} type="button">
          {scanning ? <RefreshCw className="spin" size={17} /> : <ScanLine size={17} />}
          {scanning ? "Scanning safely" : "New scan"}
        </button>
      </div>
    </header>
  );
}

function StorageOrbit({ scan }: { scan: ScanResult }) {
  const segments = scan.categories.reduce<{ end: number; values: string[] }>((result, item) => {
    const start = result.end;
    const end = start + (scan.totalBytes > 0 ? (item.totalBytes / scan.totalBytes) * 100 : 0);
    return {
      end,
      values: [...result.values, `${categoryMeta[item.category].color} ${start}% ${end}%`],
    };
  }, { end: 0, values: [] }).values;
  const ring = segments.length > 0
    ? `conic-gradient(from -35deg, ${segments.join(", ")})`
    : "conic-gradient(#d9d5ca 0 100%)";

  return (
    <div className="storage-orbit" aria-label={`${formatBytes(scan.totalBytes)} reviewed locally`}>
      <div className="orbit-ring" style={{ background: ring }}>
        <div className="orbit-core">
          <span>REVIEWED</span>
          <strong>{formatBytes(scan.totalBytes)}</strong>
          <small>{scan.totalFiles.toLocaleString()} files</small>
        </div>
      </div>
      <span className="orbit-note note-duplicates"><Copy size={14} /> {formatBytes(scan.duplicateBytes)} duplicates</span>
      <span className="orbit-note note-stale"><Clock3 size={14} /> {scan.staleFiles} stale</span>
      <span className="orbit-note note-large"><HardDrive size={14} /> {scan.largeFiles} large</span>
    </div>
  );
}

function FolderCard({ folder, scan }: { folder: KnownFolder; scan: ScanResult }) {
  const related = scan.files.filter((file) => file.root.toLowerCase().includes(folder.label.toLowerCase()));
  const isDemo = scan.id === "demo-scan";
  const demoCount = folder.id === "downloads" ? 742 : folder.id === "desktop" ? 318 : 224;
  const demoSize = (folder.id === "downloads" ? 4.2 : folder.id === "desktop" ? 1.7 : 0.9) * 1024 ** 3;
  const count = isDemo ? demoCount : related.length;
  const size = isDemo ? demoSize : related.reduce((sum, file) => sum + file.size, 0);
  const reviewCandidates = related.filter((file) => file.isStale).length;
  const reviewLabel = isDemo
    ? folder.id === "downloads" ? "19 ideas" : folder.id === "desktop" ? "8 ideas" : "clear"
    : reviewCandidates > 0 ? `${reviewCandidates} ideas` : "clear";

  return (
    <article className="place-card">
      <span className="place-icon"><Folder size={20} fill="currentColor" /></span>
      <div className="place-copy">
        <strong>{folder.label}</strong>
        <small>{folder.path}</small>
      </div>
      <div className="place-count"><strong>{count.toLocaleString()}</strong><small>files</small></div>
      <div className="place-size"><strong>{formatBytes(size)}</strong><small>{reviewLabel}</small></div>
      <ArrowUpRight size={17} />
    </article>
  );
}

function CategoryCabinet({ scan }: { scan: ScanResult }) {
  return (
    <section className="category-cabinet">
      <div className="cabinet-head">
        <span>THE CABINET</span>
        <strong>What lives here</strong>
        <small>Grouped by file type, not opened or uploaded.</small>
      </div>
      <div className="cabinet-list">
        {scan.categories.slice(0, 5).map((item) => {
          const meta = categoryMeta[item.category];
          const Icon = meta.icon;
          return (
            <div className="cabinet-row" key={item.category}>
              <span style={{ color: meta.color }}><Icon size={16} /></span>
              <strong>{meta.label}</strong>
              <i><b style={{ background: meta.color, width: `${Math.max((item.totalBytes / Math.max(scan.totalBytes, 1)) * 100, 4)}%` }} /></i>
              <small>{formatBytes(item.totalBytes)}</small>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function EmptyOverview({ onScan }: { onScan: () => void }) {
  return (
    <section className="empty-workspace empty-overview">
      <div className="empty-illustration" aria-hidden="true">
        <span><FolderOpen size={30} /></span>
        <i />
        <i />
      </div>
      <span className="section-kicker">A CLEAN START</span>
      <h2>Choose folders to begin</h2>
      <p>FileNest has not scanned any files. Select only the places you want reviewed; scanning is read-only and nothing is moved.</p>
      <button className="primary-button" onClick={onScan} type="button"><FolderOpen size={17} /> Select folders</button>
      <small className="empty-promise"><LockKeyhole size={13} /> No account · no upload · no automatic deletion</small>
    </section>
  );
}

function Overview({
  scan,
  folders,
  onScan,
  onReview,
}: {
  scan: ScanResult | null;
  folders: KnownFolder[];
  onScan: () => void;
  onReview: () => void;
}) {
  if (!scan) return <EmptyOverview onScan={onScan} />;

  const isDemo = scan.id === "demo-scan";
  const stalePackages = scan.files.filter((file) => file.isStale && (file.category === "installer" || file.category === "archive")).length;
  const looseDocuments = scan.files.filter((file) => file.category === "document" && file.relativePath.split(/[\\/]/).filter(Boolean).length === 1).length;

  return (
    <div className="overview-layout">
      <section className="overview-hero">
        <div className="hero-copy">
          <span className="chapter-label">01 · YOUR FILE LANDSCAPE</span>
          <h2>Everything in view.<br /><em>Nothing changed.</em></h2>
          <p>FileNest mapped the folders you chose and kept every byte exactly where it was.</p>
          <div className="hero-actions">
            <button className="primary-button" onClick={onReview} type="button">
              <Sparkles size={17} /> Build a tidy-up plan
            </button>
            <button className="quiet-button" onClick={onScan} type="button">
              Scan somewhere else <ArrowRight size={15} />
            </button>
          </div>
          <div className="trust-line">
            <span><ShieldCheck size={15} /> Read-only scan</span>
            <span><Leaf size={15} /> Local metadata</span>
            <span><RotateCcw size={15} /> Verified undo</span>
          </div>
        </div>
        <StorageOrbit scan={scan} />
      </section>

      <section className="insight-ribbon" aria-label="Scan summary">
        <article><span>01</span><div><strong>{formatBytes(scan.duplicateBytes)}</strong><small>repeated bytes worth reviewing</small></div></article>
        <article><span>02</span><div><strong>{scan.staleFiles}</strong><small>files quiet for at least 180 days</small></div></article>
        <article><span>03</span><div><strong>{scan.issues.length || "None"}</strong><small>{scan.issues.length ? "scan notes, without stopping" : "scan issues found"}</small></div></article>
        <article className="protected-note"><ShieldCheck size={20} /><div><strong>Protected</strong><small>approval required for every move</small></div></article>
      </section>

      <section className="home-grid">
        <div className="places-panel">
          <div className="section-heading">
            <div><span className="section-kicker">SELECTED PLACES</span><h3>The folders you invited in</h3></div>
            <button className="round-button" aria-label="Scan another folder" onClick={onScan} type="button"><ArrowUpRight size={18} /></button>
          </div>
          <div className="places-list">
            {folders.map((folder) => <FolderCard folder={folder} scan={scan} key={folder.id} />)}
          </div>
        </div>

        <div className="review-column">
          <section className="review-card">
            <div className="review-card-top"><span><Sparkles size={18} /></span><small>READY WHEN YOU ARE</small></div>
            <strong>A gentler cleanup queue.</strong>
            <p>Suggestions are moves into a review folder, never silent deletion.</p>
            <div className="review-facts">
              <span><Copy size={16} /><b>{formatBytes(scan.duplicateBytes)}</b><small>exact duplicates</small></span>
              <span><Archive size={16} /><b>{isDemo ? 21 : stalePackages}</b><small>old packages</small></span>
              <span><FileText size={16} /><b>{isDemo ? 46 : looseDocuments}</b><small>loose documents</small></span>
            </div>
            <button onClick={onReview} type="button">{isDemo ? "Review 12 ideas" : "Open cleanup plan"}<ArrowRight size={16} /></button>
          </section>
          <CategoryCabinet scan={scan} />
        </div>
      </section>
    </div>
  );
}

function Duplicates({ scan }: { scan: ScanResult | null }) {
  const [expandedHash, setExpandedHash] = useState<string | null>(null);

  if (!scan) {
    return (
      <section className="empty-workspace">
        <span className="empty-icon"><Copy size={27} /></span>
        <span className="section-kicker">NOTHING TO COMPARE YET</span>
        <h2>No scan available</h2>
        <p>Run a selected-folder scan before reviewing exact duplicate groups.</p>
      </section>
    );
  }

  return (
    <section className="tool-surface duplicate-workspace">
      <div className="surface-heading">
        <div><span className="section-kicker">CONTENT VERIFIED</span><h2>Exact duplicate groups</h2><p>Files appear together only when their full BLAKE3 content hash matches.</p></div>
        <span className="safety-chip"><ShieldCheck size={15} /> No automatic deletion</span>
      </div>
      <div className="duplicate-list">
        {scan.duplicateGroups.length === 0 ? (
          <div className="empty-inline"><Check size={25} /><strong>No exact duplicates found</strong><span>The selected folders do not contain repeated file content.</span></div>
        ) : scan.duplicateGroups.map((group, index) => {
          const expanded = expandedHash === group.hash;
          const visiblePaths = expanded ? group.files : group.files.slice(0, 2);
          return (
            <article className="duplicate-card" key={group.hash}>
              <div className="duplicate-index"><span>{String(index + 1).padStart(2, "0")}</span><Copy size={18} /></div>
              <div className="duplicate-main">
                <div><strong>{leaf(group.files[0])}</strong><span>{group.files.length} identical copies · {formatBytes(group.size)} each</span></div>
                <div className="duplicate-paths">{visiblePaths.map((file) => <span key={file}><Check size={14} />{file}</span>)}</div>
              </div>
              <div className="reclaim">
                <span>Reviewable copy space</span>
                <strong>{formatBytes(group.reclaimableBytes)}</strong>
                {group.files.length > 2 && (
                  <button
                    aria-expanded={expanded}
                    onClick={() => setExpandedHash(expanded ? null : group.hash)}
                    type="button"
                  >
                    {expanded ? "Show fewer paths" : `Show all ${group.files.length} paths`} <ChevronRight size={16} />
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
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
    void Promise.allSettled([getKnownFolders(), getLatestScan(), getSettings(), listActivity()])
      .then(([known, latest, savedSettings, entries]) => {
        if (known.status === "fulfilled" && known.value.length) setFolders(known.value);
        if (latest.status === "fulfilled" && latest.value) setScan(latest.value);
        if (savedSettings.status === "fulfilled") setSettings(savedSettings.value);
        if (entries.status === "fulfilled") setActivity(entries.value);

        const failures = [known, latest, savedSettings, entries]
          .filter((result) => result.status === "rejected")
          .map((result) => result.reason instanceof Error ? result.reason.message : String(result.reason));
        if (failures.length > 0) {
          setError(`FileNest could not initialize local data: ${failures.join("; ")}`);
        }
      });
  }, []);

  const lastScan = useMemo(
    () => scan ? new Date(scan.completedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "Not scanned",
    [scan],
  );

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

  const clearScanData = async () => {
    if (!window.confirm("Clear FileNest's local scan snapshots, search index, and cleanup plans? Activity and undo records will be kept. Personal files will not be changed.")) return;
    setError(null);
    setWorking(true);
    try {
      await clearLocalScanData();
      setScan(null);
      setPlan(null);
      setReport(null);
      setSearchHits([]);
      setView("overview");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setWorking(false);
    }
  };

  const page = viewCopy[view];

  return (
    <div className="app-shell">
      <AppChrome
        view={view}
        scan={scan}
        plan={plan}
        scanning={scanning}
        onView={setView}
        onScan={() => void startScan()}
      />

      <main className="workspace">
        <section className="page-intro">
          <div>
            <span className="section-kicker">{page.eyebrow}</span>
            <h1>{page.title}</h1>
            <p>{page.description}</p>
          </div>
          <div className="scan-meta">
            <span><RefreshCw size={14} /> Last scan</span>
            <strong>{lastScan}</strong>
          </div>
        </section>

        {error && (
          <div className="error-banner" role="alert">
            <CircleAlert size={18} />
            <span>{error}</span>
            <button onClick={() => setError(null)} aria-label="Dismiss error" type="button"><X size={16} /></button>
          </div>
        )}

        <div className="page-content">
          {view === "overview" && <Overview scan={scan} folders={folders} onScan={() => void startScan()} onReview={() => setView("cleanup")} />}
          {view === "duplicates" && <Duplicates scan={scan} />}
          {view === "cleanup" && <CleanupWorkspace key={plan?.id ?? "empty-plan"} plan={plan} busy={working} report={report} onBuild={buildPlan} onExecute={executePlan} />}
          {view === "activity" && <ActivityWorkspace entries={activity} busyId={undoing} onUndo={undo} />}
          {view === "search" && <SearchWorkspace busy={working} hits={searchHits} onSearch={runSearch} />}
          {view === "settings" && <SettingsWorkspace key={`${settings.staleDays}-${settings.largeFileThreshold}-${settings.includeHidden}`} initial={settings} busy={working} onSave={persistSettings} onClearScanData={clearScanData} />}
        </div>
      </main>

      <footer className="app-footer">
        <span><Monitor size={13} /> FileNest 0.1.1</span>
        <span><LockKeyhole size={13} /> No upload or telemetry client</span>
        <span>Local engine ready <i /></span>
      </footer>
    </div>
  );
}
