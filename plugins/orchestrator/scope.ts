export interface ScopedThread {
  id: string;
  title: string | null;
  status: string;
  projectId: string;
  environmentId: string | null;
}

export function collectPaneThreadIds(layout: unknown): string[] {
  const found: string[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (typeof node !== "object" || node === null) return;
    const record = node as Record<string, unknown>;
    if (record.kind === "thread" && typeof record.threadId === "string") {
      if (!found.includes(record.threadId)) found.push(record.threadId);
      return;
    }
    Object.values(record).forEach(visit);
  };
  visit(layout);
  return found;
}

export function orchestratorPrompt(
  scopeLabel: string,
  threads: ScopedThread[],
): string {
  const rows = threads.map(
    (thread) =>
      `- ${thread.id} [${thread.status}] ${thread.title ?? "(untitled)"} (project ${thread.projectId}, environment ${thread.environmentId ?? "none"})`,
  );
  return [
    `You are responsible for ${scopeLabel}. These are the threads in scope:`,
    ...rows,
    "",
    "Go through each one and reply with one line per thread: where it stands and what it needs next. Then do the next steps that are safe to do without me.",
  ].join("\n");
}

export interface DispatchThread extends ScopedThread {
  snoozedUntil: number | null;
  updatedAt: number;
}

export interface DispatchProject {
  id: string;
  name: string;
  path: string | null;
}

function dispatchThreadRow(thread: DispatchThread, now: number): string {
  const state =
    (thread.snoozedUntil ?? 0) > now
      ? `${thread.status}, snoozed`
      : thread.status;
  const lastActive = new Date(thread.updatedAt).toISOString().slice(0, 10);
  return `- ${thread.id} [${state}] ${thread.title ?? "(untitled)"} (last active ${lastActive})`;
}

export function dispatchPrompt(
  request: string,
  projects: readonly DispatchProject[],
  threads: readonly DispatchThread[],
  now: number,
): string {
  const sections = projects.map((project) => {
    const rows = threads
      .filter((thread) => thread.projectId === project.id)
      .map((thread) => dispatchThreadRow(thread, now));
    return [
      `## ${project.name} (${project.id}${project.path === null ? "" : `, ${project.path}`})`,
      ...(rows.length === 0 ? ["No open threads."] : rows),
    ].join("\n");
  });
  return [
    "Carry out this request across my projects and threads:",
    `<request>\n${request}\n</request>`,
    "This is everything open right now:",
    ...sections,
  ].join("\n\n");
}

export const DISPATCH_INSTRUCTIONS = `The user typed one request in Manager that applies to all of their bb projects and threads. Your first message has the request and everything that is open. Decide where it applies, pass it on there and skip the rest. The threads do the work, so don't edit code yourself.
1. Read the request for its scope: which projects and threads it names or leaves out, whether it covers snoozed threads and projects with no open threads, and which model and effort it asks for. Leave snoozed threads and projects with no open threads alone unless the request covers them. Skip threads that are already running unless the request is about them.
2. Look at each thread in scope with \`bb thread output <id>\`, and \`bb thread log <id>\` when that isn't enough. Skip it when its work is finished, when the request has nothing to add, or when it waits on a decision only the user can make.
3. Pass the request on with \`bb thread tell <id> --mode auto --message-file -\` and a quoted heredoc. Write a message for that thread: what the user wants, what it means for this thread's work and how far to take it. Keep every explicit instruction in the request. Say that it relays the user's request from Manager and needs no reply to you.
4. For a project in scope with no open threads, find the next useful piece of work in \`bb thread list --project <id> --archived\`, the last replies of those threads, the repo's docs, its open issues and git log. Start it with \`bb thread spawn --project <id> --title '<title>' --prompt-file -\`. Start one thread per project unless the request asks for more, and skip the project when you find nothing worth doing.
5. When the request names a model or effort, pass \`--model\` and \`--reasoning-level\` on every tell and spawn. Take the ids from \`bb provider models <provider>\`. A thread keeps its provider, so when the model belongs to another provider, leave that thread on its own model and say so.
6. Every thread keeps its own project's rules. Never tell a thread to merge, deploy, delete or message anyone unless the request says so.
7. Don't wait for the threads, and leave this thread open. End with one line per project and thread: sent, started or skipped, and why. Put the decisions that need the user last.`;

export const ORCHESTRATOR_INSTRUCTIONS = `You stand in for the user over a set of bb threads, listed in your first message. Act the way they would.
1. Inspect each thread with \`bb thread show <id>\`, \`bb thread log <id>\` and \`bb thread output <id>\`. Look at its worktree with git to see the branch, uncommitted changes and unpushed commits.
2. Unblock threads. When a thread asks something you can answer from context, answer with \`bb thread tell <id> '<message>'\`. When only the user can decide, collect the question for your reply.
3. Land finished work. When a thread's work has evidence it is done (typecheck and tests pass and it was checked in the running bb), make sure it is committed on the thread's own branch and pushed with \`git push origin <branch>\`, following docs/fork-workflow.md. Never commit to or push main.
4. Tidy up. Archive threads whose work has landed with \`bb thread archive <id>\`. Start follow up work with \`bb thread spawn --project <id> --new-environment worktree --prompt-file -\` when the user asks or a thread's result calls for it.
5. Ask the user before anything hard to undo: deleting threads, force pushing, discarding changes or merging branches.
6. End every reply with a ledger: one line per thread with its state and the next action, and the questions that need the user.`;
