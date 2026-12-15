// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { PluginSidebarThreadIndicator } from "@get-bb/plugin-sdk";
import { ThreadStatusGlyph } from "./ThreadStatusGlyph";

afterEach(() => {
  cleanup();
});

describe("ThreadStatusGlyph", () => {
  it.each([
    ["runtime", "Thread working"],
    ["unread-error", "Unread thread failed"],
    ["waiting-for-input", "Thread needs user input"],
  ] satisfies [PluginSidebarThreadIndicator, string][])(
    "keeps %s ahead of a row status",
    (indicator, label) => {
      render(
        <ThreadStatusGlyph
          indicator={indicator}
          rowStatus={{ icon: "AiContentGenerator01", label: "Improving" }}
        />,
      );

      expect(screen.getByLabelText(label)).not.toBeNull();
      expect(screen.queryByLabelText("Improving")).toBeNull();
    },
  );

  it.each([
    ["draft", "default"],
    ["draft", "compact"],
    ["working-draft", "default"],
    ["working-draft", "compact"],
  ] as const)(
    "sizes the %s pencil like a status dot at %s size",
    (indicator, size) => {
      const { container } = render(
        <ThreadStatusGlyph indicator={indicator} size={size} />,
      );

      const draft = container
        .querySelector('[data-icon="Edit"]')
        ?.parentElement?.closest("[data-icon-root]");
      expect(Array.from(draft?.classList ?? [])).toContain("size-2");
    },
  );
});
