import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import plugin from "./server";

const model = (id: string, overrides: Record<string, unknown> = {}) => ({
  model: id,
  displayName: id.toUpperCase(),
  isDefault: false,
  supportedReasoningEfforts: [
    { reasoningEffort: "low" },
    { reasoningEffort: "xhigh" },
  ],
  defaultReasoningEffort: "low",
  ...overrides,
});

const provider = (id: string, available = true) => ({
  id,
  displayName: `Provider ${id}`,
  available,
  reasoningLevels: [{ id: "xhigh", label: "Extra high" }],
});

const catalog = {
  providers: [provider("one"), provider("two"), provider("gone", false)],
  models: [model("small"), model("large", { isDefault: true })],
  selectedOnlyModels: [],
  modelLoadError: null,
};

function serve(answers: Record<string, unknown>) {
  const requests: { url: URL; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (address: string, init: RequestInit = {}) => {
    const url = new URL(address);
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    requests.push({ url, body });
    const path = url.pathname.replace("/api/v1", "");
    return path in answers
      ? Response.json(answers[path])
      : Response.json({ message: `No ${path}` }, { status: 404 });
  });
  return requests;
}

async function loadInbox() {
  const { bb, harness } = createFakePluginHost({
    pluginId: "inbox",
    settings: { otherServers: "Work | https://work.example" },
  });
  await plugin(bb);
  return harness;
}

const readExecution = async (target: Record<string, unknown>) =>
  (await loadInbox()).callRpc("otherServerExecution", {
    server: "Work",
    target,
  });

const projectTarget = (providerId: string | null) => ({
  kind: "project",
  projectId: "p1",
  providerId,
});

afterEach(() => vi.unstubAllGlobals());

describe("other server models", () => {
  it("shows what a thread runs on, from its own machine", async () => {
    const requests = serve({
      "/threads/t1": {
        projectId: "p1",
        providerId: "two",
        environmentId: "e1",
      },
      "/threads/t1/default-execution-options": {
        model: "small",
        reasoningLevel: "xhigh",
      },
      "/system/execution-options": catalog,
    });
    expect(
      await readExecution({ kind: "thread", threadId: "t1" }),
    ).toMatchObject({
      error: null,
      execution: {
        providers: [{ id: "one" }, { id: "two" }],
        providerId: "two",
        model: "small",
        reasoningLevel: "xhigh",
        models: [
          {
            id: "small",
            name: "SMALL",
            reasoningLevels: [
              { id: "low", label: "low" },
              { id: "xhigh", label: "Extra high" },
            ],
          },
          { id: "large" },
        ],
      },
    });
    expect(requests.at(-1)?.url.search).toBe(
      "?environmentId=e1&providerId=two&selectedModel=small",
    );
  });

  it("starts from the project's defaults until another provider is picked", async () => {
    serve({
      "/projects/p1/default-execution-options": {
        providerId: "one",
        model: "small",
        reasoningLevel: "max",
      },
      "/system/execution-options": catalog,
    });
    expect(await readExecution(projectTarget(null))).toMatchObject({
      execution: { providerId: "one", model: "small", reasoningLevel: null },
    });
    expect(await readExecution(projectTarget("two"))).toMatchObject({
      execution: { providerId: "two", model: "large", reasoningLevel: "low" },
    });
  });

  it("keeps the providers when one can't list its models", async () => {
    serve({
      "/projects/p1/default-execution-options": null,
      "/system/execution-options": {
        ...catalog,
        models: [],
        modelLoadError: { code: "missing_executable", detail: "No CLI" },
      },
    });
    expect(await readExecution(projectTarget("two"))).toMatchObject({
      error: null,
      execution: {
        providers: [{ id: "one" }, { id: "two" }],
        model: null,
        modelError: "No CLI",
      },
    });
  });
});

describe("other server new thread", () => {
  it("creates it where that project runs by default", async () => {
    const requests = serve({ "/threads": { id: "t9" } });
    const harness = await loadInbox();
    expect(
      await harness.runCli([
        "other-server-new",
        "Work",
        "p1",
        "Fix login",
        "--provider",
        "two",
        "--model",
        "large",
      ]),
    ).toMatchObject({ exitCode: 0, stdout: "t9" });
    expect(requests).toEqual([
      {
        url: new URL("https://work.example/api/v1/threads"),
        body: {
          projectId: "p1",
          origin: "app",
          environment: { type: "project-default" },
          input: [{ type: "text", text: "Fix login", mentions: [] }],
          providerId: "two",
          model: "large",
        },
      },
    ]);
  });

  it("lists the projects and models to pick from", async () => {
    serve({
      "/projects": [{ id: "p1", name: "Site" }],
      "/projects/p1/default-execution-options": {
        providerId: "one",
        model: "small",
      },
      "/system/execution-options": catalog,
    });
    const harness = await loadInbox();
    expect(
      await harness.runCli(["other-server-projects", "Work"]),
    ).toMatchObject({ stdout: "p1\tSite" });
    expect(
      await harness.runCli(["other-server-models", "Work", "p1"]),
    ).toMatchObject({
      stdout:
        "Providers\n* one\n  two\nModels\n* small\tlow,xhigh\n  large\tlow,xhigh",
    });
  });
});
