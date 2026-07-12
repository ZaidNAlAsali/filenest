import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { demoFolders, demoScan } from "../lib/demo";
import { demoJournal, demoPlan, demoSearchHits, demoSettings } from "../lib/demoOperational";
import { clearLocalHistory, getLatestScan, isDesktopRuntime, saveSettings } from "../lib/bridge";
import { Dashboard } from "./Dashboard";

vi.mock("../lib/bridge", () => ({
  chooseFolders: vi.fn(async () => demoScan.roots),
  clearLocalHistory: vi.fn(async () => undefined),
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

describe("Dashboard", () => {
  afterEach(() => {
    vi.mocked(isDesktopRuntime).mockReturnValue(false);
    vi.mocked(getLatestScan).mockResolvedValue(demoScan);
  });

  it("does not present fictional scan results in the packaged desktop before a first scan", async () => {
    vi.mocked(isDesktopRuntime).mockReturnValue(true);
    vi.mocked(getLatestScan).mockResolvedValueOnce(null);

    await act(async () => {
      render(<Dashboard />);
      await Promise.resolve();
    });

    expect(screen.getByRole("heading", { name: "Choose folders to begin" })).toBeInTheDocument();
    expect(screen.queryByText("6.8 GB")).not.toBeInTheDocument();
  });

  it("shows local-only storage insights and navigates to duplicate review", async () => {
    const user = userEvent.setup();
    render(<Dashboard />);

    expect(screen.getByText("Your files, finally under control")).toBeInTheDocument();
    expect(screen.getByText("Private by design")).toBeInTheDocument();
    expect(screen.getByText("1.4 GB")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /duplicates/i }));

    expect(screen.getByRole("heading", { name: "Exact duplicate groups" })).toBeInTheDocument();
    expect(screen.getByText("No automatic deletion")).toBeInTheDocument();
  });

  it("runs a selected-folder scan and returns to the overview", async () => {
    const user = userEvent.setup();
    render(<Dashboard />);
    await user.click(screen.getByRole("button", { name: /cleanup plan/i }));
    expect(screen.getByRole("heading", { name: /build a cleanup plan/i })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Scan folders" }));

    await waitFor(() => {
      expect(screen.getByText("Your files, finally under control")).toBeInTheDocument();
    });
    expect(screen.queryByText("No automatic deletion")).not.toBeInTheDocument();
  });

  it("builds an explicit plan and executes only approved moves", async () => {
    const user = userEvent.setup();
    render(<Dashboard />);
    await user.click(screen.getByRole("button", { name: /cleanup plan/i }));
    await user.click(screen.getByRole("button", { name: "Create cleanup plan" }));

    expect(await screen.findByText("0 files will be deleted")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /execute 3 approved moves/i }));

    expect(await screen.findByRole("heading", { level: 2, name: "Activity and undo" })).toBeInTheDocument();
  });

  it("searches the local filename index", async () => {
    const user = userEvent.setup();
    render(<Dashboard />);

    await user.click(screen.getByRole("button", { name: /search files/i }));
    await user.click(screen.getByRole("button", { name: /^search$/i }));

    expect((await screen.findAllByText("Invoices-2025.pdf")).length).toBe(2);
    expect(screen.getByText(/search filenames and paths from the most recent scan/i)).toBeInTheDocument();
  });

  it("persists safety settings through the desktop bridge", async () => {
    const user = userEvent.setup();
    render(<Dashboard />);

    await user.click(screen.getByRole("button", { name: /safety settings/i }));
    await user.click(screen.getByRole("button", { name: /save settings/i }));

    await waitFor(() => expect(saveSettings).toHaveBeenCalledWith(demoSettings));
  });

  it("clears local metadata only after confirmation", async () => {
    const user = userEvent.setup();
    const confirmation = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<Dashboard />);

    await user.click(screen.getByRole("button", { name: /safety settings/i }));
    await user.click(screen.getByRole("button", { name: /clear history/i }));

    await waitFor(() => expect(clearLocalHistory).toHaveBeenCalled());
    expect(screen.getByRole("heading", { name: "Choose folders to begin" })).toBeInTheDocument();
    confirmation.mockRestore();
  });

  it("offers integrity-checked undo from the activity journal", async () => {
    const user = userEvent.setup();
    render(<Dashboard />);

    await user.click(screen.getByRole("button", { name: /activity & undo/i }));
    await user.click(screen.getAllByRole("button", { name: /^undo$/i })[0]);

    expect((await screen.findAllByText("Move successfully undone")).length).toBe(2);
  });
});
