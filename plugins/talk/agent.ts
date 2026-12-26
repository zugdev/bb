import type { PluginBrowserBbSdk } from "@get-bb/plugin-sdk/app";

const SPOKEN_REPLY_NOTE = `The user is talking to you by voice, probably while driving. They can't look at or touch the screen, and your reply is read aloud by a speech synthesizer.
1. Answer in the language they spoke, in one to three short sentences that sound natural out loud. Use no markdown, lists, code, links, paths or ids; say what the thing is.
2. If they will want details later, put them after a line containing only ---. Nothing after that line is read aloud.
3. Before any step that takes more than a few seconds, say in one short sentence what you are about to do.
4. Ask questions in the reply itself. Never open a question card or a form.
5. The message is a speech transcript, so expect misheard words. Confirm before doing anything that can't be undone.`;

export interface AgentReply {
  id: string;
  text: string;
}

export interface AgentProgress {
  status: "working" | "finished" | "failed";
  needsScreen: boolean;
  reply: AgentReply | null;
}

export interface Agent {
  send(text: string): Promise<number | null>;
  progress(sinceSeq: number | null): Promise<AgentProgress>;
}

type Outline = Awaited<
  ReturnType<PluginBrowserBbSdk["threads"]["conversationOutline"]>
>["items"];

function lastUserSeq(items: Outline): number {
  return items.findLast((item) => item.role === "user")?.messageSeq ?? -1;
}

export function threadAgent(sdk: PluginBrowserBbSdk, threadId: string): Agent {
  let userSeqBeforeSend = -1;
  let failedText: string | null = null;

  const readOutline = async () =>
    (await sdk.threads.conversationOutline({ threadId })).items;

  return {
    async send(text) {
      const items = await readOutline();
      const newest = items.findLast((item) => item.role === "user");
      if (
        failedText === text &&
        newest !== undefined &&
        newest.messageSeq > userSeqBeforeSend
      ) {
        failedText = null;
        return newest.messageSeq;
      }
      if (failedText !== text) userSeqBeforeSend = lastUserSeq(items);
      failedText = text;
      const sent = await sdk.threads.send({
        threadId,
        mode: "steer-if-supported",
        input: [
          { type: "text", text, mentions: [] },
          {
            type: "text",
            text: SPOKEN_REPLY_NOTE,
            mentions: [],
            visibility: "agent-only",
          },
        ],
      });
      failedText = null;
      return sent.delivery === "sent" ? sent.messageSequence : null;
    },

    async progress(sinceSeq) {
      const [thread, items, interactions] = await Promise.all([
        sdk.threads.get({ threadId }),
        readOutline(),
        sdk.threads.interactions.list({ threadId }),
      ]);
      const needsScreen = interactions.some(
        (interaction) => interaction.status === "pending",
      );
      const queuedSeq = lastUserSeq(items);
      const since =
        sinceSeq ?? (queuedSeq > userSeqBeforeSend ? queuedSeq : null);
      if (since === null)
        return { status: "working", needsScreen, reply: null };

      const latest = items.findLast(
        (item) => item.role === "assistant" && item.messageSeq > since,
      );
      const reply =
        latest === undefined
          ? null
          : {
              id: latest.id,
              text: (
                await sdk.threads.message({ threadId, seq: latest.messageSeq })
              ).message.text,
            };
      return {
        status:
          thread.status === "error"
            ? "failed"
            : thread.status === "idle"
              ? "finished"
              : "working",
        needsScreen,
        reply,
      };
    },
  };
}
