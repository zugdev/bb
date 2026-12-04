import { cliCommand, defineCli, PluginCliError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { btwHostContract, btwRpcContract, type SideQuestion } from "./contract.js";
import { buildPrompt, parseBtw, SYSTEM_PROMPT, type TimelineRowLike } from "./transcript.js";

const HOST_TIMEOUT_MS = 4 * 60_000;

export const REJECTION_MESSAGE = "Asked as a side question. The answer shows above the composer and stays out of the thread.";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function btwPlugin(bb: BbPluginApi): void {
  const host = bb.hosts.experimental_client({ contract: btwHostContract });
  const questions = new Map<string, SideQuestion>();
  const inFlight = new Map<string, Promise<SideQuestion>>();

  function set(threadId: string, value: SideQuestion | null): void {
    if (value === null) questions.delete(threadId);
    else questions.set(threadId, value);
    bb.rpc.experimental_invalidateAll();
  }

  async function hostIdFor(threadId: string): Promise<string> {
    const thread = await bb.sdk.threads.get({ threadId });
    if (thread.environmentId !== null) {
      const environment = await bb.sdk.environments.get({ environmentId: thread.environmentId });
      return environment.hostId;
    }
    const { primaryHostId } = await bb.sdk.system.config();
    if (primaryHostId === null) throw new Error("No machine is connected to answer the side question");
    return primaryHostId;
  }

  async function answer(threadId: string, question: string): Promise<SideQuestion> {
    set(threadId, { question, answer: null, error: null });
    try {
      const timeline = await bb.sdk.threads.timeline({ threadId, includeNestedRows: "true" });
      const rows: readonly TimelineRowLike[] = timeline.rows;
      const result = await host.call(
        "ask",
        { system: SYSTEM_PROMPT, prompt: buildPrompt(rows, question) },
        { hostId: await hostIdFor(threadId), timeoutMs: HOST_TIMEOUT_MS },
      );
      const done = { question, answer: result.answer, error: null };
      if (questions.get(threadId)?.question === question) set(threadId, done);
      return done;
    } catch (error) {
      const failed = { question, answer: null, error: errorMessage(error) };
      if (questions.get(threadId)?.question === question) set(threadId, failed);
      return failed;
    }
  }

  function ask(threadId: string, question: string): Promise<SideQuestion> {
    const key = `${threadId}\n${question}`;
    const running = inFlight.get(key);
    if (running !== undefined) return running;
    const started = answer(threadId, question).finally(() => inFlight.delete(key));
    inFlight.set(key, started);
    return started;
  }

  bb.experimental_hooks.on("message.dispatch", (context) => {
    const question = parseBtw(context.input.text);
    if (question === null) return { action: "proceed" };
    if (question === "") return { action: "reject", message: "Type a question after /btw." };
    void ask(context.thread.id, question);
    return { action: "reject", message: REJECTION_MESSAGE };
  });

  bb.rpc.register(btwRpcContract, {
    ask: ({ threadId, question }) => ask(threadId, question),
    current: ({ threadId }) => questions.get(threadId) ?? null,
    dismiss: ({ threadId }) => {
      set(threadId, null);
      return {};
    },
  });

  bb.cli.register(
    defineCli({
      name: "btw",
      summary: "Ask a side question about a thread without adding it to the thread",
      description:
        "Answers one question with the thread's conversation as context, using the claude CLI on the thread's machine with no tools. Nothing is added to the thread or the agent's session. In a thread's composer, start a message with /btw to do the same.",
      root: cliCommand({
        summary: "Ask a side question",
        positionals: [{ name: "question", description: "The question to ask", required: true, variadic: true }],
        options: {
          thread: { type: "string", description: "Thread to ask about; defaults to the current thread" },
          json: { type: "boolean", description: "Emit machine-readable JSON" },
        },
        async run(input, ctx) {
          const threadId = input.options.thread ?? ctx.threadId;
          if (threadId === undefined) {
            throw new PluginCliError("No thread to ask about", {
              code: "thread_required",
              hint: "Pass --thread <id>, or run it from inside a bb thread.",
            });
          }
          const result = await ask(threadId, input.positionals.question.join(" "));
          if (result.error !== null) throw new PluginCliError(result.error, { code: "ask_failed" });
          return { exitCode: 0, stdout: input.options.json ? JSON.stringify(result) : (result.answer ?? "") };
        },
      }),
      commands: {},
    }),
  );
}
