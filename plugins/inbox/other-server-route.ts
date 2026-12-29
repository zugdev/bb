export const OTHER_SERVER_PANEL_PATH = "other-server";
export const NEW_THREAD_ID = "new";

export interface RemoteThread {
  server: string;
  threadId: string;
}

export const otherServerSubPath = ({ server, threadId }: RemoteThread) =>
  `${threadId}/${server}`;

export function parseOtherServerSubPath(subPath: string): RemoteThread {
  const [threadId = "", ...server] = subPath.split("/").map(decodeURIComponent);
  return { threadId, server: server.join("/") };
}
