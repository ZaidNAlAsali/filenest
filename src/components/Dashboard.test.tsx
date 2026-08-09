import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { clearLocalScanData, getLatestScan, isDesktopRuntime, saveSettings } from "../lib/bridge";
import { demoFolders, demoScan } from "../lib/demo";
import { demoJournal, demoPlan, demoSearchHits, demoSettings } from "../lib/demoOperational";
import { Dashboard } from "./Dashboard";

vi.mock("../lib/bridge", () => ({
  chooseFolders: vi.fn(async () => demoScan.roots),
  clearLocalScanData: vi.fn(async () => undefined),
  createCleanupPlan: vi.fn(async () => demoPlan),
  executeCleanupPlan: vi.fn(async (planId: string, actionIds: string[]) => ({
    planId,
    completed: actionIds.length,
    failed: 0,
    entries: demoJournal.map((entry) => ({ ...entry, id: `${entry.id}-executed` })),
  })),
  getKnownFolders: vi.fn(async () => demoFolders),
  getLatestScan: vi.fn(async () => demoScan),
  getSettings: vi.fn(async () => demoSettings),
  isDesktopRuntime: vi.fn(() => false),
  listActivity: vi.fn(async () => demoJournal),
  runScan: vi.fn(async () => demoScan),
  saveSettings: vi.fn(async () => undefined),
  searchFiles: vi.fn(async () => demoSearchHits),
  undoOperation: vi.fn(async () => ({ ...demoJournal[0], status: "reverted" })),
}));

async function renderDashboard() {
  await act(async () => {
    render(<Dashboard />);
    await Promise.resolve();
  });
}

describe("Dashboard", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.mocked(isDesktopRuntime).mockReturnValue(false);
    vi.mocked(getLatestScan).mockResolvedValue(demoScan);
  });

  it("does not present fictional scan results in the packaged desktop before a first scan", async () => {
    vi.mocked(isDesktopRuntime).mockReturnValue(true);
    vi.mocked(getLatestScan).mockResolvedValueOnce(null);

    await renderDashboard();

    expect(screen.getByRole("heading", { name: "Choose folders to begin" })).toBeInTheDocument();
    expect(screen.queryByText("6.8 GB")).not.toBeInTheDocument();
  });

  it("surfaces desktop initialization failures", async () => {
    const user = userEvent.setup();
    vi.mocked(isDesktopRuntime).mockReturnValue(true);
    vi.mocked(getLatestScan).mockRejectedValueOnce(new Error("database unavailable"));

    await renderDashboard();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "FileNest could not initialize local data: database unavailable",
    );
    await user.click(screen.getByRole("button", { name: "History" }));
    expect(screen.getByText("Move completed")).toBeInTheDocument();
  });

  it("shows a distinct local-first home and navigates to duplicate review", async () => {
    const user = userEvent.setup();
    await renderDashboard();

    expect(screen.getByRole("heading", { name: "A calmer home for everything you keep." })).toBeInTheDocument();
    expect(screen.getByText("On-device")).toBeInTheDocument();
    expect(screen.getAllByText("1.4 GB").length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: /duplicates/i }));

    expect(screen.getByRole("heading", { name: "Exact duplicate groups" })).toBeInTheDocument();
    expect(screen.getByText("No automatic deletion")).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: "Show all 4 paths" })[0]);
    expect(screen.getByText("Desktop\\Old\\product-shoot-final.zip")).toBeInTheDocument();
  });

  it("runs a selected-folder scan and returns to the home view", async () => {
    const user = userEvent.setup();
    await renderDashboard();
    await user.click(screen.getByRole("button", { name: "Plan" }));
    expect(screen.getByRole("heading", { name: /build a cleanup plan/i })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "New scan" }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "A calmer home for everything you keep." })).toBeInTheDocument();
    });
    expect(screen.queryByText("No automatic deletion")).not.toBeInTheDocument();
  });

  it("builds an explicit plan and executes only approved moves", async () => {
    const user = userEvent.setup();
    await renderDashboard();
    await user.click(screen.getByRole("button", { name: "Plan" }));
    await user.click(screen.getByRole("button", { name: "Create cleanup plan" }));

    expect(await screen.findByText("0 files will be deleted")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Select all 3" }));
    await user.click(screen.getByRole("button", { name: /execute 3 approved moves/i }));

    expect(await screen.findByRole("heading", { level: 2, name: "Activity and undo" })).toBeInTheDocument();
  });

  it("searches the local filename index", async () => {
    const user = userEvent.setup();
    await renderDashboard();

    await user.click(screen.getByRole("button", { name: "Find" }));
    await user.click(screen.getByRole("button", { name: /^search$/i }));

    expect((await screen.findAllByText("Invoices-2025.pdf")).length).toBe(2);
    expect(screen.getByText(/search filenames and paths from the most recent scan/i)).toBeInTheDocument();
  });

  it("persists safety settings through the desktop bridge", async () => {
    const user = userEvent.setup();
    await renderDashboard();

    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(screen.getByRole("button", { name: /save settings/i }));

    await waitFor(() => expect(saveSettings).toHaveBeenCalledWith(demoSettings));
  });

  it("clears scan metadata only after confirmation and keeps undo history", async () => {
    const user = userEvent.setup();
    const confirmation = vi.spyOn(window, "confirm").mockReturnValue(true);
    await renderDashboard();

    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(screen.getByRole("button", { name: "Clear scan data" }));

    await waitFor(() => expect(clearLocalScanData).toHaveBeenCalled());
    expect(confirmation).toHaveBeenCalledWith(expect.stringContaining("Activity and undo records will be kept"));
    expect(screen.getByRole("heading", { name: "Choose folders to begin" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "History" }));
    expect(screen.getByText("Move completed")).toBeInTheDocument();
    confirmation.mockRestore();
  });

  it("offers integrity-checked undo from the activity journal", async () => {
    const user = userEvent.setup();
    await renderDashboard();

    await user.click(screen.getByRole("button", { name: "History" }));
    await user.click(screen.getAllByRole("button", { name: /^undo$/i })[0]);

    expect((await screen.findAllByText("Move successfully undone")).length).toBe(2);
  });
});
