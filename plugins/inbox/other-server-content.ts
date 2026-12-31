import { experimental_normalizeHostPath as normalizeHostPath } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type {
  OtherServerPreview,
  OtherServerPreviewFile,
} from "./other-servers-contract";
import {
  describeServerFailure,
  postToServer,
  requestDeadline,
  requestServer,
  type OtherServer,
  type ReachableServer,
} from "./other-servers";
import { remoteThreadPath } from "./other-server-thread";

const remotePreviewSchema = z.object({
  result: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("not-found") }),
    z.object({ kind: z.literal("html"), content: z.string() }),
    z.object({ kind: z.literal("markdown"), content: z.string() }),
  ]),
});

export async function readOtherServerPreview(
  server: OtherServer,
  threadId: string,
  { file, source }: OtherServerPreviewFile,
): Promise<{ error: string | null; preview: OtherServerPreview | null }> {
  if (server.error !== null) return { error: server.error, preview: null };
  try {
    const response = await postToServer(
      server,
      "/plugins/inline-vis/rpc/preparePreview",
      { threadId, file, source, embedAssets: true },
    );
    const { result } = remotePreviewSchema.parse(await response.json());
    return result.kind === "not-found"
      ? { error: `${file} is no longer on ${server.name}`, preview: null }
      : { error: null, preview: result };
  } catch (error) {
    return { error: describeServerFailure(error), preview: null };
  }
}

async function remoteImagePath(
  server: ReachableServer,
  threadId: string,
  path: string,
  signal: AbortSignal,
): Promise<string> {
  const threadPath = remoteThreadPath(threadId);
  if (normalizeHostPath(path) !== null) {
    const segments = path.replaceAll("\\", "/").replace(/^\/+/, "").split("/");
    return `${threadPath}/host-files/${segments.map(encodeURIComponent).join("/")}`;
  }
  const response = await requestServer(server, threadPath, signal);
  const { projectId } = z
    .object({ projectId: z.string().min(1) })
    .parse(await response.json());
  return `/projects/${encodeURIComponent(projectId)}/attachments/content?${new URLSearchParams({ path })}`;
}

export async function serveOtherServerImage(
  server: OtherServer,
  threadId: string,
  path: string,
): Promise<Response> {
  if (server.error !== null) return new Response(server.error, { status: 404 });
  const signal = requestDeadline();
  try {
    const response = await requestServer(
      server,
      await remoteImagePath(server, threadId, path, signal),
      signal,
      { headers: { accept: "image/*" } },
    );
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.startsWith("image/")) {
      await response.body?.cancel();
      return new Response("This file isn't an image", { status: 415 });
    }
    return new Response(response.body, {
      headers: {
        "content-type": contentType,
        "cache-control": "private, max-age=3600",
        "content-security-policy":
          "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    return new Response(describeServerFailure(error), { status: 502 });
  }
}
