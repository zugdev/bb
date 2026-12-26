import {
  cliCommand,
  defineCli,
  defineRpcContract,
  PluginCliError,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import { levelsText, LOUDEST_DB, OFF_DB } from "./levels";
import { isMixerFileName } from "./mixer-file";

const MOST_VERSIONS = 20;
const MOST_FADERS = 500;
const MOST_NAME_LENGTH = 200;

const nameSchema = z.string().max(MOST_NAME_LENGTH);
const levelsSchema = z
  .array(
    z.object({
      version: nameSchema,
      faders: z
        .array(
          z.object({
            key: nameSchema,
            name: nameSchema,
            db: z.number().min(OFF_DB).max(LOUDEST_DB),
            muted: z.boolean(),
            soloed: z.boolean(),
          }),
        )
        .max(MOST_FADERS),
    }),
  )
  .max(MOST_VERSIONS);

const mixerSchema = z.object({
  threadId: z.string().trim().min(1),
  file: z.string().refine(isMixerFileName, "Name a .mixer file."),
});

export const mixerRpcContract = defineRpcContract({
  readLevels: { input: mixerSchema, output: levelsSchema },
  saveLevels: {
    input: mixerSchema.extend({ levels: levelsSchema }),
    output: z.null(),
  },
});

function threadPrefix(threadId: string): string {
  return `levels/${threadId}/`;
}

export default async function plugin(bb: BbPluginApi): Promise<void> {
  const { kv } = bb.storage;

  async function readLevels({ threadId, file }: z.infer<typeof mixerSchema>) {
    const saved = await kv.get<unknown>(threadPrefix(threadId) + file);
    return levelsSchema.catch([]).parse(saved);
  }

  bb.rpc.register(mixerRpcContract, {
    readLevels,
    async saveLevels({ threadId, file, levels }) {
      const key = threadPrefix(threadId) + file;
      if (levels.length === 0) await kv.delete(key);
      else await kv.set(key, levels);
      return null;
    },
  });

  bb.events.on("thread.deleted", async ({ thread }) => {
    const keys = await kv.list(threadPrefix(thread.id));
    await Promise.all(keys.map((key) => kv.delete(key)));
  });

  bb.cli.register(
    defineCli({
      name: "mixer",
      summary: "Read what the user changed in a mixer shown in the chat",
      commands: {
        levels: cliCommand({
          summary: "Print the faders the user moved, muted or soloed",
          positionals: [
            {
              name: "file",
              description: "The .mixer file the directive names",
              required: true,
            },
          ],
          options: {
            thread: {
              type: "string",
              description: "Thread that shows the mixer (default: this one)",
            },
            json: {
              type: "boolean",
              description: "Print machine-readable JSON output",
            },
          },
          async run({ positionals, options }, ctx) {
            const target = mixerSchema.safeParse({
              threadId: options.thread ?? ctx.threadId,
              file: positionals.file,
            });
            if (!target.success) {
              throw new PluginCliError("Name a .mixer file and its thread.", {
                code: "invalid_mixer",
                hint: "bb mixer levels song.mixer --thread thr_abc123",
              });
            }
            const levels = await readLevels(target.data);
            const lines = levels.map(
              ({ version, faders }) => `${version}: ${levelsText(faders)}`,
            );
            return {
              exitCode: 0,
              stdout: options.json
                ? JSON.stringify(levels)
                : lines.join("\n") || "Every fader is where the mix has it.",
            };
          },
        }),
      },
    }),
  );
}
