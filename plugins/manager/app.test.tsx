// @vitest-environment jsdom

import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { experimental_makeActionContext as makeActionContext } from "@get-bb/plugin-sdk/testing";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";

const app = await loadPluginApp(() => import("./app"));

afterEach(cleanup);

it("opens from its command with no sidebar row, sends the request and closes", async () => {
  const callRpc = vi.fn(async () => ({ threadId: "thr_dispatch" }));
  const [talk] = app.commands;
  const [overlay] = app.appOverlays;
  expect(talk).toMatchObject({ defaultShortcut: { key: "`", mod: true } });
  expect(talk).not.toHaveProperty("experimental_navigation");
  const slot = renderSlot(
    overlay!,
    {},
    { sdk: { plugins: { callRpc: callRpc as never } } },
  );
  expect(slot.queryByRole("dialog")).toBeNull();

  await act(async () =>
    talk!.run({ ...makeActionContext(), threadId: null, projectId: null }),
  );
  const field = await slot.findByRole("textbox", {
    name: "Request for Manager",
  });
  fireEvent.change(field, { target: { value: "Remind me to pay rent" } });
  fireEvent.keyDown(field, { key: "Enter" });

  await waitFor(() => expect(slot.queryByRole("dialog")).toBeNull());
  expect(callRpc).toHaveBeenCalledWith(
    expect.objectContaining({
      pluginId: "orchestrator",
      method: "orchestrator.start",
      input: { kind: "everything", request: "Remind me to pay rent" },
    }),
  );
});
