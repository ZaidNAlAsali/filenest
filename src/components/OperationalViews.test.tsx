import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { demoJournal, demoPlan } from "../lib/demoOperational";
import type { CleanupPlan, JournalEntry } from "../lib/types";
import { ActivityWorkspace, CleanupWorkspace } from "./OperationalViews";

const noReport = null;

describe("CleanupWorkspace approvals", () => {
  it("starts a new cleanup plan with zero approved actions", () => {
    render(
      <CleanupWorkspace
        plan={demoPlan}
        busy={false}
        report={noReport}
        onBuild={vi.fn(async () => undefined)}
        onExecute={vi.fn(async () => undefined)}
      />,
    );

    expect(screen.getByRole("button", { name: "Execute 0 approved moves" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Select all 3" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Deselect all" })).toBeDisabled();
  });

  it("executes only the action explicitly selected by the user", async () => {
    const user = userEvent.setup();
    const onExecute = vi.fn(async () => undefined);
    render(
      <CleanupWorkspace
        plan={demoPlan}
        busy={false}
        report={noReport}
        onBuild={vi.fn(async () => undefined)}
        onExecute={onExecute}
      />,
    );

    await user.click(screen.getByRole("button", { name: /setup-old\.exe/i }));
    await user.click(screen.getByRole("button", { name: "Execute 1 approved move" }));

    expect(onExecute).toHaveBeenCalledWith([demoPlan.actions[0].id]);
  });

  it("caps approval at 500 when a plan contains more actions", async () => {
    const user = userEvent.setup();
    const onExecute = vi.fn(async () => undefined);
    const largePlan: CleanupPlan = {
      ...demoPlan,
      id: "large-plan",
      actions: Array.from({ length: 501 }, (_, index) => ({
        ...demoPlan.actions[0],
        id: `action-${index + 1}`,
        source: `C:\\Selected\\action-${index + 1}.txt`,
        destination: `C:\\Selected\\FileNest Review\\action-${index + 1}.txt`,
      })),
    };
    render(
      <CleanupWorkspace
        plan={largePlan}
        busy={false}
        report={noReport}
        onBuild={vi.fn(async () => undefined)}
        onExecute={onExecute}
      />,
    );

    expect(screen.getByText("At most 500 moves can be approved in one execution.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Select first 500" }));
    const action1 = screen.getByRole("button", { name: /action-1\.txt/i });
    const action501 = screen.getByRole("button", { name: /action-501\.txt/i });
    expect(action501).toHaveAttribute("aria-pressed", "false");

    await user.click(action1);
    await user.click(action501);
    expect(screen.getByRole("button", { name: "Execute 500 approved moves" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Select first 500" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Select first 500" }));
    expect(action1).toHaveAttribute("aria-pressed", "true");
    expect(action501).toHaveAttribute("aria-pressed", "false");
    await user.click(screen.getByRole("button", { name: "Execute 500 approved moves" }));

    expect(onExecute).toHaveBeenCalledWith(largePlan.actions.slice(0, 500).map((action) => action.id));
  }, 15_000);
});

describe("ActivityWorkspace status truth", () => {
  it("labels nonterminal and failed states without claiming an unverified hash", () => {
    const entries: JournalEntry[] = [
      { ...demoJournal[0], id: "pending", status: "pending", error: null },
      { ...demoJournal[0], id: "reverting", status: "reverting", error: "Undo is in progress" },
      { ...demoJournal[0], id: "failed", status: "failed", error: "Move stopped" },
      { ...demoJournal[0], id: "completed", status: "completed", error: null },
    ];

    render(
      <ActivityWorkspace
        entries={entries}
        busyId={null}
        onUndo={vi.fn(async () => undefined)}
      />,
    );

    expect(screen.getByText("Move pending")).toBeInTheDocument();
    expect(screen.getByText("Undo in progress")).toBeInTheDocument();
    expect(screen.getByText("Move failed")).toBeInTheDocument();
    expect(screen.getByText("Move completed")).toBeInTheDocument();
    expect(screen.getAllByText("hash verified")).toHaveLength(2);
  });
});
