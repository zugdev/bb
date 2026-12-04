import { useEffect, useRef } from "react";
import {
  definePluginApp,
  experimental_useRpcMutation,
  experimental_useRpcQuery,
  Markdown,
  useComposer,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { btwRpcContract, type SideQuestion } from "./contract.js";
import { parseBtw } from "./transcript.js";

function useClearAskedDraft(current: SideQuestion | null | undefined): void {
  const composer = useComposer();
  const cleared = useRef<string | null>(null);
  const text = composer.text;
  useEffect(() => {
    if (current == null || cleared.current === current.question) return;
    if (parseBtw(text) !== current.question) return;
    cleared.current = current.question;
    composer.replace({ text: "", mentions: [] });
  }, [composer, current, text]);
}

export function SideQuestionCard({ threadId }: { threadId: string }) {
  const { data } = experimental_useRpcQuery({
    contract: btwRpcContract,
    method: "current",
    input: { threadId },
  });
  const dismiss = experimental_useRpcMutation({ contract: btwRpcContract, method: "dismiss" });
  useClearAskedDraft(data);
  if (data == null) return null;
  return (
    <div className="mx-2 mb-2 flex flex-col gap-1.5 rounded-lg border border-border bg-muted/40 p-3 text-sm" data-testid="btw-card">
      <div className="flex items-start gap-2">
        <span className="shrink-0 font-medium text-muted-foreground">btw</span>
        <span className="min-w-0 flex-1 font-medium">{data.question}</span>
        <Button size="sm" variant="ghost" onClick={() => void dismiss.mutate({ threadId }).catch(() => undefined)}>
          Dismiss
        </Button>
      </div>
      {data.error !== null ? (
        <pre className="max-h-32 overflow-auto whitespace-pre-wrap text-xs text-destructive">{data.error}</pre>
      ) : data.answer === null ? (
        <span className="text-muted-foreground">Thinking…</span>
      ) : (
        <div className="max-h-80 overflow-auto">
          <Markdown content={data.answer} />
        </div>
      )}
    </div>
  );
}

function Banner() {
  const { scope } = useComposer();
  return scope.kind === "thread" ? <SideQuestionCard threadId={scope.threadId} /> : null;
}

export default definePluginApp((app) => {
  app.composer.customize({
    id: "btw",
    scopes: ["thread"],
    banners: [{ id: "answer", chrome: "bare", component: Banner }],
  });
});
