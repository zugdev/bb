// @vitest-environment jsdom

import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { experimental_makeActionContext as makeActionContext } from "@get-bb/plugin-sdk/testing";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { ConversationAudio } from "./audio.js";

const audio = vi.hoisted(() => ({
  unlock: vi.fn(),
  listen: vi.fn(),
  speak: vi.fn(),
  chime: vi.fn(),
  close: vi.fn(),
}));
const unsupported = vi.hoisted(() => vi.fn<() => string | null>(() => null));

vi.mock("./audio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./audio.js")>()),
  openConversationAudio: () => audio,
  talkUnsupportedReason: unsupported,
}));

const app = await loadPluginApp(() => import("./app"));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function openTalk() {
  audio.speak.mockResolvedValue("spoken");
  audio.chime.mockResolvedValue(undefined);
  audio.listen.mockImplementation(
    ((options) =>
      new Promise((resolve) => {
        options.signal.addEventListener("abort", () => resolve(null));
      })) satisfies ConversationAudio["listen"],
  );
  const callRpc = vi.fn(async () => ({ threadId: "thr_assistant" }));
  const context = makeActionContext({
    sdk: { plugins: { callRpc } } as never,
  });
  const slot = renderSlot(
    app.appOverlays[0]!,
    {},
    { settings: { pauseSeconds: 2, speechRate: 1 } },
  );
  const run = () =>
    act(async () =>
      app.commands[0]!.run({ ...context, threadId: null, projectId: null }),
    );
  return { slot, run, callRpc, calls: context.calls };
}

it("starts a conversation with the Assistant and ends it", async () => {
  const { slot, run, callRpc, calls } = openTalk();
  await run();
  expect(audio.unlock).toHaveBeenCalled();
  expect(callRpc).toHaveBeenCalledWith(
    expect.objectContaining({
      pluginId: "assistant",
      method: "assistant.thread",
    }),
  );
  expect(calls).toContainEqual(
    expect.objectContaining({
      member: "navigate.toThread",
      args: ["thr_assistant"],
    }),
  );
  await waitFor(() =>
    expect(slot.getByRole("status").textContent).toBe("Listening"),
  );
  expect(audio.listen).toHaveBeenCalledWith(
    expect.objectContaining({ pauseMs: 2_000, giveUpAfterMs: null }),
  );
  fireEvent.click(slot.getByRole("button", { name: "End" }));
  await waitFor(() => expect(slot.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(audio.close).toHaveBeenCalledOnce());
});

it("says why it can't start in an unsupported browser", async () => {
  unsupported.mockReturnValueOnce("This browser can't speak replies.");
  const { slot, run } = openTalk();
  await run();
  expect(slot.getByRole("status").textContent).toBe(
    "This browser can't speak replies.",
  );
  expect(audio.unlock).not.toHaveBeenCalled();
  fireEvent.click(slot.getByRole("button", { name: "End" }));
});
