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
            needsPairingCode: false,
            readAt: 1_000,
            threads: archivedThreads,
            ...(archived ? {} : threadsByServer[server]),
          };
        },
        setOtherServerThreadArchived: () => ({ error: null }),
        pairOtherServer: () => ({ error: null }),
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

  it("sends the pairing code a signed out server asks for", async () => {
    const { view } = renderSidebar({
      Friend: {
        error: "This server asks for a sign-in",
        needsPairingCode: true,
      },
    });
    const input = await screen.findByLabelText("Pairing code for Friend");
    fireEvent.change(input, { target: { value: "ABCD-2345" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() =>
      expect(
        view.rpcCalls.find(({ method }) => method === "pairOtherServer")?.input,
      ).toEqual({ server: "Friend", code: "ABCD-2345" }),
    );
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
