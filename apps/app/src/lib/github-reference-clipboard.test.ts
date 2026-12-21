import { describe, expect, it } from "vitest";
import { buildGithubReferenceClipboardHtml } from "./github-reference-clipboard";

describe("buildGithubReferenceClipboardHtml", () => {
  it("moves each trailing pull request URL onto its number", () => {
    expect(
      buildGithubReferenceClipboardHtml(
        [
          "tracker <fixes> & sorting",
          "1. #12 sort the columns https://github.com/acme/app/pull/12",
          "2. #13 see https://acme.dev/docs. https://github.com/acme/app/issues/13",
          "docs: https://acme.dev/a?b=1&c=2",
        ].join("\n"),
      ),
    ).toBe(
      [
        "tracker &lt;fixes&gt; &amp; sorting",
        '1. <a href="https://github.com/acme/app/pull/12">#12</a> sort the columns',
        '2. <a href="https://github.com/acme/app/issues/13">#13</a> see <a href="https://acme.dev/docs">https://acme.dev/docs</a>.',
        'docs: <a href="https://acme.dev/a?b=1&amp;c=2">https://acme.dev/a?b=1&amp;c=2</a>',
      ].join("<br>"),
    );
  });

  it.each([
    ["no URL", "#12 sort the columns"],
    ["a different number", "#123 sort https://github.com/acme/app/pull/12"],
    ["a URL without a number", "sort https://github.com/acme/app/pull/12"],
    ["a page inside the PR", "#12 https://github.com/acme/app/pull/12/files"],
    ["another site", "#12 sort https://acme.dev/pull/12"],
  ])("leaves text with %s as plain text", (_label, text) => {
    expect(buildGithubReferenceClipboardHtml(text)).toBeUndefined();
  });
});
