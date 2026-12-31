export const OTHER_SERVER_PANEL_PATH = "other-server";
export const OTHER_SERVER_IMAGE_ROUTE = "/other-server-image";
export const NEW_THREAD_ID = "new";

export interface RemoteThread {
  server: string;
  threadId: string;
}

export const otherServerSubPath = ({ server, threadId }: RemoteThread) =>
  `${threadId}/${server}`;

export const otherServerImageUrl = (thread: RemoteThread, path: string) =>
  `/api/v1/plugins/inbox/http${OTHER_SERVER_IMAGE_ROUTE}?${new URLSearchParams({ ...thread, path })}`;

export function parseOtherServerSubPath(subPath: string): RemoteThread {
  const [threadId = "", ...server] = subPath.split("/").map(decodeURIComponent);
  return { threadId, server: server.join("/") };
}
