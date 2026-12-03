import type { ThreadArchiveFilter } from "@/lib/thread-lifecycle-filter";

export interface ThreadSearchRequest {
  modeKey: string | null;
  lifecycles: ThreadArchiveFilter[] | null;
}

const NO_REQUEST: ThreadSearchRequest = { modeKey: null, lifecycles: null };

let pendingRequest = NO_REQUEST;

export function requestThreadSearch(request: ThreadSearchRequest): void {
  pendingRequest = request;
}

export function takeRequestedThreadSearch(): ThreadSearchRequest {
  const request = pendingRequest;
  pendingRequest = NO_REQUEST;
  return request;
}
