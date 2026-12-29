import { cliCommand, defineCli, type BbPluginApi } from "@get-bb/plugin-sdk";
import { otherServersContract } from "./other-servers-contract";
import { parseOtherServers, readOtherServerThreads } from "./other-servers";

export default function inbox(bb: BbPluginApi) {
  const settings = bb.settings.define({
    otherServers: {
      type: "string",
      label: "Other bb servers",
      description:
        "Show the open threads of other bb servers in the Inbox sidebar. Write one server per line as Name | https://address. Add | field=value to show only the threads whose field contains that value, such as | projectId=proj_abc.",
      experimental_multiline: true,
      default: "",
    },
  });
  const otherServers = async () =>
    parseOtherServers((await settings.get()).otherServers);

  settings.onChange(() => bb.rpc.experimental_invalidateAll());

  bb.rpc.register(otherServersContract, {
    otherServerNames: async () =>
      (await otherServers()).map((server) => server.name),
    otherServerThreads: async ({ server: name }) => {
      const server = (await otherServers()).find(
        (candidate) => candidate.name === name,
      );
      return readOtherServerThreads(
        server ?? { name, error: "This server is no longer in the settings" },
      );
    },
  });

  bb.cli.register(
    defineCli({
      name: "inbox",
      summary: "Read the threads the Inbox sidebar shows",
      commands: {
        "other-servers": cliCommand({
          summary: "List the open threads of the other bb servers",
          description:
            "Reads every server in the Inbox plugin's otherServers setting. Each line has the server, status, title and URL of a thread, separated by tabs.",
          options: {
            json: {
              type: "boolean",
              description: "Emit machine-readable JSON",
            },
          },
          async run(input) {
            const results = await Promise.all(
              (await otherServers()).map(async (server) => ({
                server: server.name,
                ...(await readOtherServerThreads(server)),
              })),
            );
            const failures = results.filter((result) => result.error !== null);
            return {
              exitCode: failures.length === 0 ? 0 : 1,
              stdout: input.options.json
                ? JSON.stringify(results)
                : results
                    .flatMap(({ server, threads }) =>
                      threads.map(({ dot, title, url }) =>
                        [server, dot ?? "read", title, url].join("\t"),
                      ),
                    )
                    .join("\n"),
              stderr: failures
                .map(({ server, error }) => `${server}: ${error}`)
                .join("\n"),
            };
          },
        }),
      },
    }),
  );
}
