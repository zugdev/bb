// @vitest-environment jsdom

import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { ThreadDetail, UsageReport } from "./contract.js";

const app = await loadPluginApp(() => import("./app"));

afterEach(cleanup);

const amounts = {
  input: 0,
  cacheRead: 6,
  cacheWrite5m: 2,
  cacheWrite1h: 1,
  output: 3,
};

const report: UsageReport = {
  collecting: false,
  from: "2026-12-24",
  to: "2026-12-26",
  total: { cost: 12, tokens: 5000, responses: 4 },
  previousCost: 8,
  subagentCost: 3,
  tokens: amounts,
  costs: amounts,
  days: [
    { day: "2026-12-24", projectId: "proj_app", cost: 4 },
    { day: "2026-12-26", projectId: "folder:jet", cost: 8 },
  ],
  providers: [
    {
      id: "claude-code",
      name: "Claude Code",
      cost: 10,
      tokens: 4000,
      responses: 3,
    },
    {
      id: "acp-antigravity",
      name: "Antigravity",
      cost: 2,
      tokens: 1000,
      responses: 1,
    },
  ],
  projects: [
    {
      id: "folder:jet",
      name: "jet",
      outside: true,
      colorSlot: null,
      cost: 8,
      tokens: 3000,
      responses: 2,
    },
    {
      id: "proj_app",
      name: "app",
      outside: false,
      colorSlot: 0,
      cost: 4,
      tokens: 2000,
      responses: 2,
    },
  ],
  threads: [
    {
      id: "thr_1",
      threadId: "thr_1",
      title: "Fix the parser",
      projectName: "app",
      subagentCost: 3,
      lastAt: 0,
      cost: 4,
      tokens: 2000,
      responses: 2,
    },
  ],
  models: [
    { model: "mystery", priced: false, cost: 0, tokens: 10, responses: 1 },
  ],
  agentTypes: [
    { type: "Explore", agents: 2, cost: 3, tokens: 900, responses: 1 },
  ],
};

const detail: ThreadDetail = {
  costs: amounts,
  models: [],
  agents: [
    {
      id: "a1",
      type: "Explore",
      description: "Find the parser",
      cost: 3,
      tokens: 900,
      responses: 1,
    },
  ],
};

it("filters by project, provider and date, expands a thread and shows quiet days", async () => {
  const loadReport = vi.fn(() => report);
  const slot = renderSlot(
    app.navPanels[0]!,
    { subPath: "" },
    { rpc: { "usage.report": loadReport, "usage.thread": () => detail } },
  );

  await slot.findByText("$8.00 the 3 days before");
  slot.getByRole("button", { name: "Dec 25: $0.00" });
  slot.getByText("no known price");

  fireEvent.click(slot.getByRole("button", { name: /Fix the parser/u }));
  await slot.findByText("Find the parser");
  slot.getByRole("button", { name: "Open thread" });

  fireEvent.click(slot.getByTitle("Show only app"));
  await waitFor(() =>
    expect(loadReport).toHaveBeenCalledWith({
      period: { days: 30 },
      projectId: "proj_app",
      provider: null,
    }),
  );
  await slot.findByRole("button", { name: "Stop showing only app" });

  fireEvent.click(await slot.findByRole("button", { name: "Antigravity" }));
  await waitFor(() =>
    expect(loadReport).toHaveBeenCalledWith({
      period: { days: 30 },
      projectId: "proj_app",
      provider: "acp-antigravity",
    }),
  );
  await slot.findByText("$12.00");
  fireEvent.change(slot.getByLabelText("First day"), {
    target: { value: "2026-12-25" },
  });
  await waitFor(() =>
    expect(loadReport).toHaveBeenCalledWith({
      period: { from: "2026-12-25", to: "2026-12-26" },
      projectId: "proj_app",
      provider: "acp-antigravity",
    }),
  );
});
