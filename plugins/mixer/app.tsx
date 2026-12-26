import { definePlugin } from "@get-bb/plugin-sdk/next";
import {
  messageDirective,
  type MessageDirectiveProps,
} from "@get-bb/plugin-sdk/next/app";
import {
  experimental_WideBlock as WideBlock,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import type { VersionLevels } from "./levels";
import { Mixer } from "./mixer";
import { isMixerFileName } from "./mixer-file";
import { playerFor } from "./open-player";
import type { Player } from "./player";
import type { mixerRpcContract } from "./server";

type Opened = { status: "ready"; player: Player } | { status: "failed" } | null;

function MixerLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading the mixer"
      className="my-2 flex flex-col gap-3"
    >
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-28 w-full @3xl:h-36" />
      <Skeleton className="size-11 rounded-full" />
      <Skeleton className="h-44 w-full @3xl:h-56" />
    </div>
  );
}

function MixerDirective({
  attributes,
  source,
  message: { threadId },
}: MessageDirectiveProps) {
  const rpc = useRpc<typeof mixerRpcContract>();
  const file = attributes.file?.trim() ?? "";
  const isValid = isMixerFileName(file);
  const [opened, setOpened] = useState<Opened>(null);

  useEffect(() => {
    if (!isValid || opened !== null) return;
    let live = true;
    const store = {
      read: () => rpc.call("readLevels", { threadId, file }),
      save: (levels: VersionLevels[]) =>
        rpc.call("saveLevels", { threadId, file, levels }),
    };
    playerFor(threadId, file, store).then(
      (player) => {
        if (live) setOpened({ status: "ready", player });
      },
      () => {
        if (live) setOpened({ status: "failed" });
      },
    );
    return () => {
      live = false;
    };
  }, [rpc, threadId, file, isValid, opened]);

  if (!isValid) {
    return (
      <div
        role="alert"
        title={source}
        className="my-2 rounded-md border border-border bg-muted px-3 py-2 text-sm text-muted-foreground"
      >
        The mixer needs a .mixer file from the thread's storage, such as{" "}
        <code>::mixer{'{file="song.mixer"}'}</code>
      </div>
    );
  }
  if (opened?.status === "failed") {
    return (
      <div
        role="alert"
        title={source}
        className="my-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
      >
        Couldn't load {file}.
        <button
          type="button"
          onClick={() => setOpened(null)}
          className="cursor-pointer rounded-sm font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          Try again
        </button>
      </div>
    );
  }
  return (
    <WideBlock fit="fill" className="@container">
      {opened === null ? <MixerLoading /> : <Mixer player={opened.player} />}
    </WideBlock>
  );
}

const entry = definePlugin({
  runtime: "app",
  inject: ["slots"],
  apply(ctx) {
    ctx.slots.register(messageDirective, {
      id: "mixer",
      component: (props) => (
        <MixerDirective
          key={JSON.stringify([
            props.message.threadId,
            props.message.id,
            props.attributes.file ?? "",
          ])}
          {...props}
        />
      ),
    });
  },
});
export default entry;
