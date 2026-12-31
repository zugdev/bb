// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OtherServerThread,
  OtherServerThreads,
} from "./other-servers-contract";
import { makeThread } from "./fixtures";

const app = await loadPluginApp(() => import("./app"));

function renderSidebar(
  threadsByServer: Record<string, Partial<OtherServerThreads>>,
  archivedThreads: OtherServerThread[] = [],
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
        otherServerThreads: (input) => {
          const { server, archived } = input as {
            server: string;
            archived: boolean;
          };
          return {
            error: null,
            readAt: 1_000,
            threads: archivedThreads,
            ...(archived ? {} : threadsByServer[server]),
          };
        },
        setOtherServerThreadArchived: () => ({ error: null }),
      },
    },
  );
  return { view, onNavigate };
}

const otherThread = (id: string): OtherServerThread => ({
  id,
  title: `Title ${id}`,
  url: `https://work.example/projects/p/threads/${id}`,
  timestamp: 0,
  dot: null,
});

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("opening an inbox thread", () => {
  const thread = makeThread({ id: "thr_a", title: "Fix login" });

  function clickThread(options: { isActive: boolean; isCompact: boolean }) {
    vi.stubGlobal("matchMedia", () => ({
      matches: options.isCompact,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const show = vi.fn();
    const view = renderSlot(
      app.threadLists[0]!,
      {
        activeThreadId: null,
        activeProjectId: null,
        isCompactViewport: options.isCompact,
        onNavigate: vi.fn(),
        experimental_scrollElement: document.createElement("div"),
      },
      {
        pluginId: "inbox",
        rpc: { otherServerNames: () => [] },
        sidebarThreads: { threads: [thread] },
        ownTab: () => ({ isActive: options.isActive, focused: null, show }),
      },
    );
    fireEvent.click(screen.getByRole("button", { name: /Fix login/ }));
    return { show, view };
  }

  it("shows the thread in the current tab outside the Inbox tab", () => {
    const { show, view } = clickThread({ isActive: false, isCompact: false });
    expect(view.navigateCalls).toMatchObject([
      { method: "toThread", threadId: "thr_a" },
    ]);
    expect(show).not.toHaveBeenCalled();
  });

  it.each([
    { isActive: true, isCompact: false },
    { isActive: false, isCompact: true },
  ])("keeps the Inbox controls (%o)", (options) => {
    const { show, view } = clickThread(options);
    expect(show).toHaveBeenCalledWith({
      kind: "thread",
      projectId: "proj_web",
      threadId: "thr_a",
    });
    expect(view.navigateCalls).toEqual([]);
  });

  function mountController() {
    const InboxController = app.appOverlays[0]!.component;
    const show = vi.fn();
    let isActive = false;
    const focused = {
      kind: "thread",
      paneId: "pane-1",
      projectId: "proj_web",
      threadId: "thr_a",
    } as const;
    const view = renderSlot(
      app.appOverlays[0]!,
      {},
      {
        pluginId: "inbox",
        sidebarThreads: { threads: [thread] },
        ownTab: () => ({ isActive, focused: isActive ? focused : null, show }),
      },
    );
    const activateInbox = () => {
      isActive = true;
      view.lifecycle.rerender(<InboxController />);
    };
    return { show, activateInbox };
  }

  it("starts the Inbox tab on the composer", () => {
    const { show, activateInbox } = mountController();
    activateInbox();
    expect(show).toHaveBeenCalledWith({ kind: "compose" });
  });

  it("keeps a picked thread when it activates the Inbox tab", () => {
    const { show, activateInbox } = mountController();
    clickThread({ isActive: false, isCompact: true });
    activateInbox();
    expect(show).not.toHaveBeenCalled();
  });
});

describe("draft dot", () => {
  it("marks a read thread with an unsent draft and leaves other dots alone", () => {
    renderSlot(
      app.threadLists[0]!,
      {
        activeThreadId: null,
        activeProjectId: null,
        isCompactViewport: false,
        onNavigate: vi.fn(),
        experimental_scrollElement: document.createElement("div"),
      },
      {
        pluginId: "inbox",
        rpc: { otherServerNames: () => [] },
        sidebarThreads: {
          threads: [
            makeThread({ id: "thr_draft", title: "Drafted" }),
            makeThread({
              id: "thr_waiting",
              title: "Blocked",
              hasPendingInteraction: true,
            }),
            makeThread({ id: "thr_plain", title: "Plain" }),
          ],
        },
        sidebarDraftThreadIds: ["thr_draft", "thr_waiting"],
      },
    );
    screen.getByRole("button", { name: /Unsent draft.*Drafted/ });
    screen.getByRole("button", { name: /Waiting for you.*Blocked/ });
    expect(screen.getAllByRole("img", { name: "Unsent draft" })).toHaveLength(
      1,
    );
  });
});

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
    const header = await screen.findByRole("button", { name: "Work" });
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(view.rpcCalls.map((call) => call.method)).toEqual([
      "otherServerNames",
    ]);
  });

  it("starts a thread on that server", async () => {
    const { view } = renderSidebar({ Work: {} });
    fireEvent.click(
      await screen.findByRole("button", { name: "New thread on Work" }),
    );
    expect(view.navigateCalls).toMatchObject([
      { path: "other-server", options: { subPath: "new/Work" } },
    ]);
  });

  it("reads archived threads only once they are opened", async () => {
    const { view } = renderSidebar({ Work: { threads: [otherThread("a")] } }, [
      otherThread("old"),
    ]);
    const archivedReads = () =>
      view.rpcCalls.filter(
        ({ method, input }) =>
          method === "otherServerThreads" &&
          (input as { archived: boolean }).archived,
      );
    await screen.findByText("Title a");
    expect(archivedReads()).toHaveLength(0);
    const work = within(screen.getByRole("region", { name: "Work" }));
    fireEvent.click(work.getByRole("button", { name: "Archived" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Unarchive Title old" }),
    );
    await waitFor(() =>
      expect(view.rpcCalls.at(-1)).toMatchObject({
        method: "setOtherServerThreadArchived",
        input: { server: "Work", threadId: "old", archived: false },
      }),
    );
  });

  it("takes an archived thread off the list at once", async () => {
    const { view } = renderSidebar({
      Work: { threads: [otherThread("a"), otherThread("b")] },
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Archive Title a" }),
    );
    await waitFor(() => expect(screen.queryByText("Title a")).toBeNull());
    screen.getByText("Title b");
    expect(
      view.rpcCalls.find(
        ({ method }) => method === "setOtherServerThreadArchived",
      )?.input,
    ).toEqual({ server: "Work", threadId: "a", archived: true });
  });
});
