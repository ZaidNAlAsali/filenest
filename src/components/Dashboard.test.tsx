import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { demoFolders, demoScan } from "../lib/demo";
import { demoJournal, demoPlan, demoSearchHits, demoSettings } from "../lib/demoOperational";
import { saveSettings } from "../lib/bridge";
import { Dashboard } from "./Dashboard";

vi.mock("../lib/bridge", () => ({
  chooseFolders: vi.fn(async () => demoScan.roots),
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
  listActivity: vi.fn(async () => demoJournal),
  runScan: vi.fn(async () => demoScan),
  saveSettings: vi.fn(async () => undefined),
  searchFiles: vi.fn(async () => demoSearchHits),
  undoOperation: vi.fn(async () => ({ ...demoJournal[0], status: "reverted" })),
}));

describe("Dashboard", () => {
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

  it("offers integrity-checked undo from the activity journal", async () => {
    const user = userEvent.setup();
    render(<Dashboard />);

    await user.click(screen.getByRole("button", { name: /activity & undo/i }));
    await user.click(screen.getAllByRole("button", { name: /^undo$/i })[0]);

    expect((await screen.findAllByText("Move successfully undone")).length).toBe(2);
  });
});
