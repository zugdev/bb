// @vitest-environment jsdom

import { cleanup, fireEvent, screen } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OtherServerThreads } from "./other-servers-contract";

const app = await loadPluginApp(() => import("./app"));

function renderSidebar(
  threadsByServer: Record<string, Partial<OtherServerThreads>>,
) {
  const onNavigate = vi.fn();
  const view = renderSlot(
    app.threadLists[0]!,
    {
      activeThreadId: null,
      activeProjectId: null,
      isCompactViewport: false,
      onNavigate,
      experimental_scrollElement: document.createElement("div"),
    },
    {
      pluginId: "inbox",
      rpc: {
        otherServerNames: () => Object.keys(threadsByServer),
        otherServerThreads: (input) => ({
          error: null,
          readAt: 1_000,
          threads: [],
          ...threadsByServer[(input as { server: string }).server],
        }),
      },
    },
  );
  return { view, onNavigate };
}

const otherThread = (id: string) => ({
  id,
  title: `Title ${id}`,
  url: `https://work.example/projects/p/threads/${id}`,
  arrivedAt: 0,
  dot: null,
});

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("other server sections", () => {
  it("opens a thread inside bb", async () => {
    const { view, onNavigate } = renderSidebar({
      Work: { threads: [{ ...otherThread("a"), dot: "waiting" }] },
    });
    const row = await screen.findByRole("button", {
      name: /Waiting for you.*Title a/,
    });
    fireEvent.click(row);
    expect(view.navigateCalls).toEqual([
      {
        method: "toPluginPanel",
        path: "other-server",
        options: { subPath: "a/Work" },
      },
    ]);
    expect(onNavigate).toHaveBeenCalledOnce();
  });

  it("shows ten threads at a time", async () => {
    renderSidebar({
      Work: {
        threads: Array.from({ length: 12 }, (_, index) =>
          otherThread(String(index)),
        ),
      },
    });
    await screen.findByText("Title 9");
    expect(screen.queryByText("Title 10")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    screen.getByText("Title 11");
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("keeps one server's failure apart from the others", async () => {
    renderSidebar({
      Work: { threads: [otherThread("a")] },
      Friend: { error: "This server asks for a sign-in" },
    });
    await screen.findByText("Title a");
    await screen.findByText("This server asks for a sign-in");
  });

  it("stays closed after a reload and stops reading that server", async () => {
    const servers = { Work: { threads: [otherThread("a")] } };
    renderSidebar(servers);
    await screen.findByText("Title a");
    fireEvent.click(screen.getByRole("button", { name: /^Work/ }));
    expect(screen.queryByText("Title a")).toBeNull();
    cleanup();

    const { view } = renderSidebar(servers);
    const header = await screen.findByRole("button", { name: /^Work/ });
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(view.rpcCalls.map((call) => call.method)).toEqual([
      "otherServerNames",
    ]);
  });
});
