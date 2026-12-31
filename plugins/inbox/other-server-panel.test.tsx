// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  OtherServerExecution,
  OtherServerTimeline,
  OtherServerTimelineItem,
} from "./other-servers-contract";

const app = await loadPluginApp(() => import("./app"));
const panel = app.navPanels.find(({ path }) => path === "other-server")!;

const message = (
  id: string,
  role: "user" | "assistant",
): Extract<OtherServerTimelineItem, { kind: "message" }> => ({
  kind: "message",
  id,
  role,
  text: `Text ${id}`,
  images: [],
  fileCount: 0,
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
  isArchived: false,
  queuedMessageCount: 0,
  hasEarlierItems: false,
  items: [],
  ...overrides,
});

const levels = (...ids: string[]) => ids.map((id) => ({ id, label: id }));

const execution: OtherServerExecution = {
  providers: [
    { id: "one", name: "Provider one" },
    { id: "two", name: "Provider two" },
  ],
  providerId: "one",
  model: "small",
  reasoningLevel: "high",
  models: [
    {
      id: "small",
      name: "Small",
      reasoningLevels: levels("low", "high"),
      defaultReasoningLevel: "low",
    },
    {
      id: "large",
      name: "Large",
      reasoningLevels: levels("low", "max"),
      defaultReasoningLevel: "max",
    },
    {
      id: "plain",
      name: "Plain",
      reasoningLevels: [],
      defaultReasoningLevel: null,
    },
  ],
  modelError: null,
};

async function pick(picker: string, option: string) {
  fireEvent.keyDown(await screen.findByRole("button", { name: picker }), {
    key: "Enter",
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: option }));
}

async function submit(text: string, button: RegExp) {
  const box = await screen.findByRole("textbox");
  fireEvent.change(box, { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: button }));
  return box;
}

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
        otherServerPreview: () => ({
          error: null,
          preview: { kind: "html", content: "<p>Report</p>" },
        }),
        sendToOtherServerThread: () => ({ error: sendError }),
        markOtherServerThreadRead: () => ({ error: null }),
        otherServerExecution: () => ({ error: null, execution }),
        setOtherServerThreadArchived: () => ({ error: null }),
      },
    },
  );
}

function renderNewThread(
  readExecution: (providerId: string | null) => OtherServerExecution,
) {
  return renderSlot(
    panel,
    { subPath: "new/Work" },
    {
      pluginId: "inbox",
      rpc: {
        otherServerProjects: () => ({
          error: null,
          projects: [
            { id: "p1", name: "First" },
            { id: "p2", name: "Second" },
          ],
        }),
        otherServerExecution: (input) => ({
          error: null,
          execution: readExecution(
            (input as { target: { providerId: string | null } }).target
              .providerId,
          ),
        }),
        createOtherServerThread: () => ({ error: null, threadId: "thr_9" }),
      },
    },
  );
}

const callsTo = (view: ReturnType<typeof renderThread>, method: string) =>
  view.rpcCalls.filter((call) => call.method === method);

beforeEach(() => localStorage.clear());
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

  it("shows attached images and the pages a reply links", async () => {
    const view = renderThread(() =>
      timeline({
        items: [
          { ...message("ask", "user"), images: ["image-1.png"], fileCount: 2 },
          {
            ...message("reply", "assistant"),
            text: '::inline-vis{source="thread-storage" file="reports/a.html"}',
          },
        ],
      }),
    );
    const image = await screen.findByRole("img", { name: "Attachment 1" });
    expect(image.getAttribute("src")).toBe(
      "/api/v1/plugins/inbox/http/other-server-image?threadId=thr_1&server=My+work&path=image-1.png",
    );
    screen.getByText("2 files");
    await screen.findByText(/<p>Report<\/p>/);
    expect(callsTo(view, "otherServerPreview")[0]?.input).toEqual({
      server: "My work",
      threadId: "thr_1",
      source: "thread-storage",
      file: "reports/a.html",
    });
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
    const box = await submit("Ship it", /^Send to My work/);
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

  it("sends the model picked for the reply", async () => {
    const view = renderThread(() => timeline({}));
    await pick("Model", "Large");
    expect(
      screen.getByRole("button", { name: "Reasoning" }).textContent,
    ).toContain("max");
    await submit("Ship it", /^Send to My work/);
    await waitFor(() =>
      expect(callsTo(view, "sendToOtherServerThread")[0]?.input).toMatchObject({
        model: "large",
        reasoningLevel: "max",
      }),
    );
  });

  it("offers to unarchive before replying", async () => {
    const view = renderThread(() => timeline({ isArchived: true }));
    const unarchive = await screen.findByRole("button", {
      name: "Unarchive to reply",
    });
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(unarchive);
    await waitFor(() =>
      expect(callsTo(view, "setOtherServerThreadArchived")[0]?.input).toEqual({
        server: "My work",
        threadId: "thr_1",
        archived: false,
      }),
    );
  });
});

describe("new thread on another server", () => {
  it("starts with that project's model and opens the thread", async () => {
    const view = renderNewThread(() => execution);
    await pick("Project", "Second");
    await screen.findByRole("button", { name: "Model" });
    await submit("Fix login", /^Start on Work/);
    await waitFor(() =>
      expect(view.navigateCalls).toMatchObject([
        { path: "other-server", options: { subPath: "thr_9/Work" } },
      ]),
    );
    expect(callsTo(view, "createOtherServerThread")[0]?.input).toEqual({
      server: "Work",
      projectId: "p2",
      providerId: "one",
      model: "small",
      reasoningLevel: "high",
      text: "Fix login",
    });
    cleanup();

    renderNewThread(() => execution);
    const project = await screen.findByRole("button", { name: "Project" });
    expect(project.textContent).toContain("Second");
  });

  it("asks for a model when the provider has no default", async () => {
    const view = renderNewThread((providerId) =>
      providerId === "two"
        ? { ...execution, providerId, model: null, reasoningLevel: null }
        : execution,
    );
    await pick("Provider", "Provider two");
    await screen.findByText("Choose a model");
    const box = await submit("Fix login", /^Start on Work/);
    await waitFor(() => expect(box).toHaveProperty("value", "Fix login"));
    expect(callsTo(view, "createOtherServerThread")).toHaveLength(0);
    await pick("Model", "Plain");
    fireEvent.click(screen.getByRole("button", { name: /^Start on Work/ }));
    await waitFor(() =>
      expect(callsTo(view, "createOtherServerThread")[0]?.input).toEqual({
        server: "Work",
        projectId: "p1",
        providerId: "two",
        model: "plain",
        text: "Fix login",
      }),
    );
  });
});
