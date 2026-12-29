import { createFakePluginHost, makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import { describe, expect, it } from "vitest";
import plugin from "./server.js";

async function inboxAgent(settings: Record<string, boolean>) {
  const { bb, harness } = createFakePluginHost({ pluginId: "assistant", settings });
  await plugin(bb);
  const { tools, instructions } = await harness.behavior.resolveAgentConfiguration(
    makePluginAgentConfigurationContext({ pluginMetadata: { inbox: true } }),
  );
  return { harness, tools: tools.map((tool) => tool.name), instructions };
}

describe("finances setting", () => {
  it("keeps bank tools and instructions out until it is on", async () => {
    const { harness, tools, instructions } = await inboxAgent({});
    expect(tools).toContain("todo_add");
    expect(tools.filter((name) => /^(finance|fatura)_/.test(name))).toEqual([]);
    expect(instructions).not.toMatch(/fatura_record|finance tools|bank charges/);
    await expect(harness.callRpc("assistant.financeUnlock", { pin: "1234" })).rejects.toThrow("Finances is off");
  });

  it("gives the inbox worker the bank tools when it is on", async () => {
    const { tools, instructions } = await inboxAgent({ finances: true });
    expect(tools).toEqual(expect.arrayContaining(["finance_accounts", "fatura_record"]));
    expect(instructions).toContain("fatura_record");
  });
});
