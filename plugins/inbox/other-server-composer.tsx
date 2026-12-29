import type { ReactNode } from "react";
import { toast } from "sonner";
import {
  experimental_FollowUpComposer as FollowUpComposer,
  experimental_useRpcQuery,
  type FollowUpRequest,
} from "@get-bb/plugin-sdk/app";
import { OptionPicker } from "@/components/ui/option-picker";
import {
  OTHER_SERVER_PANEL_PATH,
  otherServerSubPath,
  type RemoteThread,
} from "./other-server-route";
import {
  otherServersContract,
  type OtherServerExecution,
  type OtherServerExecutionTarget,
} from "./other-servers-contract";

export interface ModelChoice {
  model: string;
  reasoningLevel: string | null;
}

export const modelChoiceInput = (choice: ModelChoice | null) => ({
  ...(choice === null ? {} : { model: choice.model }),
  ...(choice?.reasoningLevel ? { reasoningLevel: choice.reasoningLevel } : {}),
});

export function useOtherServerExecution(
  server: string,
  target: OtherServerExecutionTarget,
) {
  const { data, error } = experimental_useRpcQuery({
    contract: otherServersContract,
    method: "otherServerExecution",
    input: { server, target },
  });
  const execution = data?.execution ?? null;
  return {
    execution,
    failure: data?.error ?? execution?.modelError ?? error?.message ?? null,
  };
}

function chooseModel(
  models: OtherServerExecution["models"],
  model: string,
  reasoningLevel: string | null,
): ModelChoice {
  const chosen = models.find(({ id }) => id === model);
  const keepsLevel = chosen?.reasoningLevels.some(
    ({ id }) => id === reasoningLevel,
  );
  return {
    model,
    reasoningLevel: keepsLevel
      ? reasoningLevel
      : (chosen?.defaultReasoningLevel ?? null),
  };
}

export function ModelPickers({
  execution,
  choice,
  onChange,
}: {
  execution: OtherServerExecution;
  choice: ModelChoice | null;
  onChange: (choice: ModelChoice) => void;
}) {
  const { models } = execution;
  const { model, reasoningLevel } = choice ?? execution;
  const reasoningLevels =
    models.find(({ id }) => id === model)?.reasoningLevels ?? [];
  return (
    <>
      <OptionPicker
        muted
        label="Model"
        value={model ?? ""}
        options={models.map(({ id, name }) => ({ value: id, label: name }))}
        disabled={models.length === 0}
        displayOverride={
          model === null
            ? { label: models.length === 0 ? "No models" : "Choose a model" }
            : undefined
        }
        onChange={(next) => onChange(chooseModel(models, next, reasoningLevel))}
      />
      {model === null || reasoningLevels.length === 0 ? null : (
        <OptionPicker
          muted
          label="Reasoning"
          value={reasoningLevel ?? ""}
          options={reasoningLevels.map(({ id, label }) => ({
            value: id,
            label,
          }))}
          displayOverride={
            reasoningLevel === null ? { label: "Default reasoning" } : undefined
          }
          onChange={(next) => onChange({ model, reasoningLevel: next })}
        />
      )}
    </>
  );
}

export interface OtherServerDraft {
  text: string;
  mode: FollowUpRequest["mode"];
  schedule: { sendAt?: number };
}

export function OtherServerComposer({
  thread,
  onSend,
  ...props
}: {
  thread: RemoteThread;
  placeholder: string;
  submitLabel: string;
  steerable: boolean;
  destination?: ReactNode;
  executionControls: ReactNode;
  onSend: (draft: OtherServerDraft) => Promise<string | null>;
}) {
  const send = async (request: FollowUpRequest) => {
    try {
      if (request.pluginSubmission !== undefined) {
        throw new Error(`Only a plain message can go to ${thread.server}`);
      }
      const failure = await onSend({
        text: request.input
          .flatMap((part) => (part.type === "text" ? [part.text] : []))
          .join("\n\n"),
        mode: request.mode,
        schedule:
          request.sendAt === undefined ? {} : { sendAt: request.sendAt },
      });
      if (failure !== null) throw new Error(failure);
    } catch (error) {
      toast.error(`Couldn't send to ${thread.server}`, {
        description: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  };
  return (
    <FollowUpComposer
      {...props}
      threadIds={[thread.threadId]}
      projectId={null}
      environmentId={null}
      providerId={null}
      draftKey={`${OTHER_SERVER_PANEL_PATH}/${otherServerSubPath(thread)}`}
      onSubmit={send}
    />
  );
}
