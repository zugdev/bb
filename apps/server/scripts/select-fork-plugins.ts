import { readFile } from "node:fs/promises";
import path from "node:path";
import { derivePluginId } from "@bb/domain";
import { z } from "zod";
import type { BundledForkPlugin } from "../src/services/plugins/builtin-registry.js";

const forkPluginsSchema = z.object({
  bundled: z.record(z.string(), z.boolean()),
});

const packageSchema = z.object({ name: z.string() });

export async function selectForkPlugins(
  repositoryRoot: string,
): Promise<BundledForkPlugin[]> {
  const readJson = async (file: string): Promise<unknown> =>
    JSON.parse(await readFile(path.join(repositoryRoot, file), "utf8"));
  const { bundled } = forkPluginsSchema.parse(
    await readJson("scripts/fork-plugins.json"),
  );
  return Promise.all(
    Object.entries(bundled).map(async ([name, defaultEnabled]) => {
      const manifest = packageSchema.parse(
        await readJson(`plugins/${name}/package.json`),
      );
      return { name, pluginId: derivePluginId(manifest.name), defaultEnabled };
    }),
  );
}
