import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { selectForkPlugins } from "../../apps/server/scripts/select-fork-plugins.js";
import {
  BUNDLED_PLUGINS,
  FORK_PLUGINS_FILENAME,
} from "../../apps/server/src/services/plugins/builtin-registry.js";
import {
  BUNDLED_MARKETPLACE_FILENAME,
  BUNDLED_MARKETPLACE_GENERATED_DIRECTORY,
} from "../../apps/server/src/services/plugin-catalog/bundled-marketplace-paths.js";

const root = resolve(import.meta.dirname, "../..");
const output = resolve(import.meta.dirname, "dist");
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(
  resolve(
    root,
    "apps/server/src/generated",
    BUNDLED_MARKETPLACE_GENERATED_DIRECTORY,
    BUNDLED_MARKETPLACE_FILENAME,
  ),
  resolve(output, BUNDLED_MARKETPLACE_FILENAME),
);

const forkPlugins =
  process.env.BB_BUNDLE_FORK_PLUGINS === "1"
    ? await selectForkPlugins(root)
    : [];
if (forkPlugins.length > 0) {
  await writeFile(
    resolve(output, FORK_PLUGINS_FILENAME),
    `${JSON.stringify(forkPlugins, null, 2)}\n`,
  );
}
for (const { name } of [...BUNDLED_PLUGINS, ...forkPlugins]) {
  await cp(
    resolve(root, "plugins", name, ".bundled-runtime"),
    resolve(output, name),
    { recursive: true },
  );
}
