import { useState, type ReactNode } from "react";
import {
  experimental_useRpcMutation,
  experimental_useRpcQuery,
  useBbNavigate,
} from "@get-bb/plugin-sdk/app";
import { OptionPicker } from "@/components/ui/option-picker";
import {
  ModelPickers,
  modelChoiceInput,
  OtherServerComposer,
  useOtherServerExecution,
  type ModelChoice,
  type OtherServerDraft,
} from "./other-server-composer";
import {
  NEW_THREAD_ID,
  OTHER_SERVER_PANEL_PATH,
  otherServerSubPath,
} from "./other-server-route";
import { otherServersContract } from "./other-servers-contract";

const PROJECT_STORAGE_PREFIX = "bb.inbox.otherServerProject.";

export function OtherServerNewThread({ server }: { server: string }) {
  const { data, error } = experimental_useRpcQuery({
    contract: otherServersContract,
    method: "otherServerProjects",
    input: { server },
  });
  const storageKey = PROJECT_STORAGE_PREFIX + server;
  const [pickedId, setPickedId] = useState(() =>
    localStorage.getItem(storageKey),
  );
  const projects = data?.projects ?? [];
  const project = projects.find(({ id }) => id === pickedId) ?? projects[0];
  if (project === undefined) {
    return (
      <p className="p-6 text-center text-sm text-muted-foreground">
        {data?.error ??
          error?.message ??
          (data === undefined ? "Loading…" : `${server} has no projects`)}
      </p>
    );
  }
  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col justify-center gap-2 px-4">
      <NewThreadComposer
        key={project.id}
        server={server}
        projectId={project.id}
        projectPicker={
          <OptionPicker
            label="Project"
            value={project.id}
            options={projects.map(({ id, name }) => ({
              value: id,
              label: name,
            }))}
            onChange={(id) => {
              localStorage.setItem(storageKey, id);
              setPickedId(id);
            }}
          />
        }
      />
    </div>
  );
}

function NewThreadComposer({
  server,
  projectId,
  projectPicker,
}: {
  server: string;
  projectId: string;
  projectPicker: ReactNode;
}) {
  const navigate = useBbNavigate();
  const [pickedProviderId, setPickedProviderId] = useState<string | null>(null);
  const [choice, setChoice] = useState<ModelChoice | null>(null);
  const { execution: defaults } = useOtherServerExecution(server, {
    kind: "project",
    projectId,
    providerId: null,
  });
  const { execution, failure } = useOtherServerExecution(server, {
    kind: "project",
    projectId,
    providerId: pickedProviderId,
  });
  const { mutate: createThread } = experimental_useRpcMutation({
    contract: otherServersContract,
    method: "createOtherServerThread",
  });

  const create = async ({ text, schedule }: OtherServerDraft) => {
    const { model, reasoningLevel } = choice ?? execution ?? { model: null };
    const providerId = execution?.providerId ?? null;
    if (model === null || providerId === null) return "Choose a model first";
    const { error, threadId } = await createThread({
      server,
      projectId,
      providerId,
      text,
      ...schedule,
      ...modelChoiceInput({ model, reasoningLevel: reasoningLevel ?? null }),
    });
    if (threadId !== null) {
      navigate.toPluginPanel(OTHER_SERVER_PANEL_PATH, {
        subPath: otherServerSubPath({ server, threadId }),
      });
    }
    return error;
  };

  return (
    <>
      {failure === null ? null : (
        <p role="alert" className="text-sm text-destructive-text">
          {failure}
        </p>
      )}
      <OtherServerComposer
        thread={{ server, threadId: NEW_THREAD_ID }}
        placeholder={`Start a thread on ${server}`}
        submitLabel={`Start on ${server} (Enter)`}
        steerable={false}
        destination={projectPicker}
        executionControls={
          <>
            {defaults === null ? null : (
              <OptionPicker
                muted
                label="Provider"
                value={pickedProviderId ?? defaults.providerId ?? ""}
                options={defaults.providers.map(({ id, name }) => ({
                  value: id,
                  label: name,
                }))}
                onChange={(id) => {
                  setPickedProviderId(id);
                  setChoice(null);
                }}
              />
            )}
            {execution === null ? null : (
              <ModelPickers
                execution={execution}
                choice={choice}
                onChange={setChoice}
              />
            )}
          </>
        }
        onSend={create}
      />
    </>
  );
}
