import { describe, expect, it } from "vitest";
import {
  parseChannelReference,
  pickWorkspace,
  renderSlackText,
  type Workspace,
} from "./slack";

const workspace = (team: string, url: string): Workspace => ({
  teamId: `T${team.toUpperCase()}`,
  team,
  url,
  user: "gus",
  token: "xoxp-test",
});

describe("parseChannelReference", () => {
  it("reads the channel and workspace from a message link", () => {
    expect(
      parseChannelReference(
        "https://haven.slack.com/archives/C024BE91L/p1700000000000100",
      ),
    ).toEqual({ channel: "C024BE91L", workspaceHost: "haven.slack.com" });
  });

  it("reads the channel from an app.slack.com client link without guessing the workspace", () => {
    expect(
      parseChannelReference("https://app.slack.com/client/T123ABC/C024BE91L"),
    ).toEqual({
      channel: "C024BE91L",
      workspaceHost: null,
    });
  });

  it("strips the hash from a channel name", () => {
    expect(parseChannelReference("#eng")).toEqual({
      channel: "eng",
      workspaceHost: null,
    });
  });
});

describe("pickWorkspace", () => {
  const workspaces = [
    workspace("Haven", "https://haven.slack.com/"),
    workspace("Personal", "https://gus-home.slack.com/"),
  ];

  it("uses the only workspace when none is named", () => {
    expect(pickWorkspace(workspaces.slice(0, 1), undefined, null).team).toBe(
      "Haven",
    );
  });

  it("asks for a workspace when several are added", () => {
    expect(() => pickWorkspace(workspaces, undefined, null)).toThrow(
      /--workspace/,
    );
  });

  it("matches by name, subdomain or a link's host", () => {
    expect(pickWorkspace(workspaces, "personal", null).team).toBe("Personal");
    expect(pickWorkspace(workspaces, "gus-home", null).team).toBe("Personal");
    expect(pickWorkspace(workspaces, undefined, "haven.slack.com").team).toBe(
      "Haven",
    );
  });
});

describe("renderSlackText", () => {
  it("replaces mentions, channel links and URLs with readable text", () => {
    const names: Record<string, string> = { U1: "ana" };
    expect(
      renderSlackText(
        "<@U1> see <#C9|eng> and <https://x.dev|docs> &amp; <!here>",
        (id) => names[id] ?? id,
      ),
    ).toBe("@ana see #eng and docs (https://x.dev) & @here");
  });
});
