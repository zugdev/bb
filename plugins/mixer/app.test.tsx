// @vitest-environment jsdom
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VersionLevels } from "./levels";
import { playIntoTestAudio } from "./test-audio";
import { FILE, mixerFile, serve, THREAD_ID } from "./test-mix";

let app: Awaited<ReturnType<typeof loadPluginApp>>;

beforeEach(async () => {
  vi.resetModules();
  app = await loadPluginApp(() => import("./app"));
  playIntoTestAudio();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function show(file = FILE, saved: VersionLevels[] = []) {
  const saveLevels = vi.fn((_input: unknown) => null);
  const slot = renderSlot(
    app.messageDirectives[0],
    {
      attributes: { file },
      source: `::mixer{file="${file}"}`,
      message: {
        id: "msg_1",
        threadId: THREAD_ID,
        turnId: "turn_1",
        projectId: "proj_1",
      },
      openWorkspaceFile: null,
    },
    { rpc: { readLevels: () => saved, saveLevels } },
  );
  return { slot, saveLevels };
}

function rowNames(slot: ReturnType<typeof show>["slot"]): string[] {
  return slot
    .getAllByRole("slider")
    .map((slider) => slider.getAttribute("aria-label") ?? "")
    .filter((label) => label.endsWith(" level"))
    .map((label) => label.replace(" level", ""));
}

describe("the mixer", () => {
  it("starts with the last version, and shows the strips of the chosen one", async () => {
    serve(mixerFile());
    const { slot } = show();
    await slot.findByRole("region", { name: "Mixer: Test song" });
    expect(rowNames(slot)).toEqual(["Drums", "Kick", "Snare", "guitar"]);
    fireEvent.click(slot.getByRole("radio", { name: "As it is" }));
    expect(rowNames(slot)).toEqual(["Kick", "guitar"]);
  });

  it("plays only the drums, and the whole track again", async () => {
    serve(mixerFile());
    const { slot } = show();
    fireEvent.click(await slot.findByRole("radio", { name: "Only drums" }));
    expect(rowNames(slot)).toEqual(["Drums", "Kick", "Snare"]);
    fireEvent.click(slot.getByRole("radio", { name: "Whole track" }));
    expect(rowNames(slot)).toContain("guitar");
  });

  it("saves the levels, writes them into the message and goes back to the mix", async () => {
    serve(mixerFile());
    const { slot, saveLevels } = show();
    const kick = await slot.findByRole("slider", { name: "Kick level" });
    fireEvent.keyDown(kick, { key: "ArrowUp" });
    fireEvent.keyDown(kick, { key: "PageUp" });
    fireEvent.click(slot.getByRole("button", { name: "Mute guitar" }));
    expect(kick.getAttribute("aria-valuetext")).toBe("+3.5 dB");
    await waitFor(() => expect(saveLevels).toHaveBeenCalledTimes(1));
    expect(saveLevels.mock.calls[0][0]).toEqual({
      threadId: THREAD_ID,
      file: FILE,
      levels: [
        {
          version: "New mix",
          faders: [
            { key: "20", name: "Kick", db: 3.5, muted: false, soloed: false },
            { key: "6", name: "guitar", db: 0, muted: true, soloed: false },
          ],
        },
      ],
    });
    fireEvent.click(slot.getByText("Add my levels to the message"));
    expect(slot.composer.text).toBe(
      "My levels in New mix: Kick +3.5 dB, guitar muted",
    );
    fireEvent.click(slot.getByText("Back to the mix"));
    expect(kick.getAttribute("aria-valuetext")).toBe("0 dB");
    expect(slot.queryByText("Back to the mix")).toBeNull();
  });

  it("opens with the levels that were saved", async () => {
    serve(mixerFile());
    const { slot } = show(FILE, [
      {
        version: "New mix",
        faders: [
          { key: "6", name: "guitar", db: -6, muted: false, soloed: false },
        ],
      },
    ]);
    const guitar = await slot.findByRole("slider", { name: "guitar level" });
    expect(guitar.getAttribute("aria-valuetext")).toBe("−6.0 dB");
  });

  it("starts a bar before the place that a note is about", async () => {
    serve(mixerFile({ points: [{ bar: 9, text: "Softer from here" }] }));
    const { slot } = show();
    fireEvent.click(await slot.findByText("Softer from here"));
    await waitFor(() => slot.getByRole("button", { name: "Pause" }));
    const place = slot.getByRole("slider", { name: "Place in the song" });
    expect(place.getAttribute("aria-valuetext")).toBe("Bar 8, 0:14");
    fireEvent.click(slot.getByRole("button", { name: "Pause" }));
  });

  it("moves through the song with the keyboard", async () => {
    serve(mixerFile());
    const { slot } = show();
    const place = await slot.findByRole("slider", {
      name: "Place in the song",
    });
    fireEvent.keyDown(place, { key: "ArrowRight" });
    fireEvent.keyDown(place, { key: "ArrowRight" });
    fireEvent.keyDown(place, { key: "ArrowLeft" });
    expect(place.getAttribute("aria-valuetext")).toBe("Bar 2, 0:02");
  });
});

describe("a mixer that can't be shown", () => {
  it("can be tried again", async () => {
    vi.stubGlobal("fetch", async () => new Response("no", { status: 404 }));
    const { slot } = show();
    await slot.findByRole("alert");
    serve(mixerFile());
    fireEvent.click(slot.getByRole("button", { name: "Try again" }));
    await slot.findByRole("region", { name: "Mixer: Test song" });
  });

  it("says which files it takes", async () => {
    const { slot } = show("../secret.mixer");
    expect(slot.getByRole("alert").textContent).toContain(".mixer file");
    await act(async () => {});
    expect(slot.rpcCalls).toEqual([]);
  });
});
