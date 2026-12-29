// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, describe, expect, it } from "vitest";
import type {
  OtherServerTimeline,
  OtherServerTimelineItem,
} from "./other-servers-contract";

const app = await loadPluginApp(() => import("./app"));
const panel = app.navPanels.find(({ path }) => path === "other-server")!;

const message = (
  id: string,
  role: "user" | "assistant",
): OtherServerTimelineItem => ({
  kind: "message",
  id,
  role,
  text: `Text ${id}`,
  attachmentCount: 0,
});

const step = (id: string, state: "running" | "done" = "done") => ({
  id,
  label: "Ran",
  detail: id,
  state,
});

const timeline = (
  overrides: Partial<OtherServerTimeline>,
): OtherServerTimeline => ({
  title: "Fix login",
  url: "https://work.example/projects/p/threads/thr_1",
  isRunning: false,
  isUnread: false,
  isWaitingForAnswer: false,
  queuedMessageCount: 0,
  hasEarlierItems: false,
  items: [],
  ...overrides,
});

function renderThread(
  read: (pageCount: number) => OtherServerTimeline,
  sendError: string | null = null,
) {
  return renderSlot(
    panel,
    { subPath: "thr_1/My%20work" },
    {
      pluginId: "inbox",
      rpc: {
        otherServerTimeline: (input) => ({
          error: null,
          timeline: read((input as { pageCount: number }).pageCount),
        }),
        otherServerTurnItems: () => ({
          error: null,
          items: [
            message("inner", "assistant"),
            { kind: "steps", id: "s", steps: [step("one"), step("two")] },
          ],
        }),
        sendToOtherServerThread: () => ({ error: sendError }),
        markOtherServerThreadRead: () => ({ error: null }),
      },
    },
  );
}

const callsTo = (view: ReturnType<typeof renderThread>, method: string) =>
  view.rpcCalls.filter((call) => call.method === method);

afterEach(cleanup);

describe("other server thread", () => {
  it("shows messages and opens the work between them", async () => {
    renderThread(() =>
      timeline({
        items: [
          message("ask", "user"),
          { kind: "steps", id: "s", steps: [step("ls"), step("cat")] },
          message("reply", "assistant"),
          {
            kind: "turn",
            id: "t",
            stepCount: 5,
            turn: { turnId: "t1", sourceSeqStart: 1, sourceSeqEnd: 2 },
          },
        ],
      }),
    );
    await screen.findByText("Text ask");
    screen.getByText("Text reply");
    expect(screen.queryByText("ls")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "2 steps" }));
    screen.getByText("ls");
    fireEvent.click(screen.getByRole("button", { name: "5 steps" }));
    await screen.findByText("Text inner");
    screen.getByText("two");
  });

  it("names the step that is running", async () => {
    renderThread(() =>
      timeline({
        isRunning: true,
        items: [
          {
            kind: "steps",
            id: "s",
            steps: [step("ls"), step("build", "running")],
          },
        ],
      }),
    );
    await screen.findByRole("button", { name: "Ran build" });
    screen.getByRole("status");
  });

  it("keeps the messages on screen while earlier ones load", async () => {
    const view = renderThread((pageCount) =>
      timeline({
        hasEarlierItems: pageCount === 1,
        items: [
          ...(pageCount === 1 ? [] : [message("old", "user")]),
          message("new", "assistant"),
        ],
      }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Show earlier messages" }),
    );
    screen.getByText("Text new");
    await screen.findByText("Text old");
    expect(
      screen.queryByRole("button", { name: "Show earlier messages" }),
    ).toBeNull();
    expect(callsTo(view, "otherServerTimeline").at(-1)?.input).toEqual({
      server: "My work",
      threadId: "thr_1",
      pageCount: 2,
    });
  });

  it("marks an unread thread read once", async () => {
    const unread = renderThread(() => timeline({ isUnread: true }));
    await waitFor(() =>
      expect(callsTo(unread, "markOtherServerThreadRead")).toHaveLength(1),
    );
    cleanup();
    const read = renderThread(() =>
      timeline({ items: [message("a", "user")] }),
    );
    await screen.findByText("Text a");
    expect(callsTo(read, "markOtherServerThreadRead")).toHaveLength(0);
  });

  it("sends a reply and gives the text back when it fails", async () => {
    const view = renderThread(() => timeline({}), "This server answered 502");
    const box = await screen.findByRole("textbox");
    fireEvent.change(box, { target: { value: "Ship it" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send to My work/ }));
    await waitFor(() =>
      expect(callsTo(view, "sendToOtherServerThread")[0]?.input).toEqual({
        server: "My work",
        threadId: "thr_1",
        text: "Ship it",
        mode: "queue-if-active",
      }),
    );
    await waitFor(() => expect(box).toHaveProperty("value", "Ship it"));
  });
});
