import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { toast } from "sonner";
import {
  definePluginApp,
  experimental_VoiceInputTextarea as VoiceInputTextarea,
  useBbNavigate,
  useSdk,
  type PluginBrowserBbSdk,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@bb/shared-ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@bb/shared-ui/dialog";
import { z } from "zod";
import { isNonImeKey } from "@/lib/ime-keyboard";

const USE_UP_LIMIT_REQUEST =
  "I have usage limit left, so put it to work. Include snoozed threads and paused projects, personal ones like solvit and mercado first. Run everything on Opus 5.6 at high effort and get each one as far as possible. Tell every thread to unify complexity: merge duplicate paths into one, delete what nothing needs and leave a single way to do each thing. Skip what's finished or waits on a decision only I can make.";

async function startDispatch(
  sdk: PluginBrowserBbSdk,
  request: string,
): Promise<string> {
  const { threadId } = await sdk.plugins.callRpc({
    pluginId: "orchestrator",
    method: "orchestrator.start",
    input: { kind: "everything", request },
    outputSchema: z.object({ threadId: z.string() }),
  });
  return threadId;
}

function startListening(container: HTMLElement | null) {
  container
    ?.querySelector<HTMLButtonElement>('[aria-label="Start voice input"]')
    ?.click();
}

function RequestForm({ onStarted }: { onStarted: () => void }) {
  const sdk = useSdk();
  const navigate = useBbNavigate();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);

  useEffect(() => startListening(container.current), []);

  const send = async () => {
    if (draft.trim() === "" || sending || isListening) return;
    setSending(true);
    setError(null);
    try {
      const threadId = await startDispatch(sdk, draft);
      toast("Manager is on it", {
        action: { label: "Open", onClick: () => navigate.toThread(threadId) },
      });
      onStarted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setSending(false);
    }
  };

  return (
    <div ref={container} className="flex flex-col gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7 w-fit px-2 text-xs"
        disabled={sending}
        onClick={() => setDraft(USE_UP_LIMIT_REQUEST)}
      >
        Use up my limit
      </Button>
      <VoiceInputTextarea
        ref={textarea}
        rows={1}
        value={draft}
        aria-label="Request for Manager"
        placeholder="Report a bug, set a reminder, start something in a project or steer every thread…"
        disabled={sending}
        className="field-sizing-content max-h-60 min-h-9 w-full resize-none rounded-md border border-input bg-transparent px-3 pt-2 text-sm placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none disabled:opacity-50 max-md:pointer-coarse:text-base"
        onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
          if (!isNonImeKey(event, "Enter") || event.shiftKey) return;
          event.preventDefault();
          void send();
        }}
        onValueChange={setDraft}
        onVoiceInputActiveChange={(active) => {
          setIsListening(active);
          if (isListening && !active) textarea.current?.focus();
        }}
      />
      {error === null ? null : (
        <p className="text-xs text-destructive">{error}</p>
      )}
    </div>
  );
}

const talkListeners = new Set<() => void>();
let isTalkOpen = false;

function setTalkOpen(next: boolean) {
  isTalkOpen = next;
  for (const listener of talkListeners) listener();
}

function subscribeToTalk(listener: () => void) {
  talkListeners.add(listener);
  return () => {
    talkListeners.delete(listener);
  };
}

function TalkDialog() {
  const open = useSyncExternalStore(subscribeToTalk, () => isTalkOpen);
  return (
    <Dialog open={open} onOpenChange={setTalkOpen}>
      <DialogContent className="sm:max-w-xl">
        <DialogTitle>Talk to Manager</DialogTitle>
        <DialogDescription>
          Stop the recording, check the text, then press Enter.
        </DialogDescription>
        <RequestForm onStarted={() => setTalkOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({ id: "talk", component: TalkDialog });
  app.commands.register({
    id: "talk",
    title: "Talk to Manager",
    defaultShortcut: { key: "`", mod: true },
    experimental_navigation: { title: "Manager", icon: "Mic" },
    run: () => setTalkOpen(true),
  });
});
