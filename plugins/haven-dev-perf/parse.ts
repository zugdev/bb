export type DevEvent =
  | { kind: "boot" | "graph"; ms: number }
  | { kind: "request"; method: string; route: string; status: number; ms: number }
  | { kind: "action"; route: string; ms: number }
  | { kind: "hmr" };

const ANSI = /\u001b\[[0-9;]*m/gu;
const TASK_PREFIX = /^[@\w/.-]+:[\w-]+: /u;
const CLOCK_PREFIX = /^\d{1,2}:\d{2}:\d{2}(?: [AP]M)? /u;
const BOOT = /\bVITE v[\d.]+\s+ready in (\d+(?:\.\d+)?) ms/u;
const GRAPH = /\[vite\] .*graphs? evaluated in (\d+(?:\.\d+)?) ?ms/u;
const REQUEST = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\S+) (\d{3}) in (\d+(?:\.\d+)?)(ms|s)\b/u;
const ACTION = /^└ ƒ (\S+) in (\d+(?:\.\d+)?)(ms|s)\b/u;
const HMR = /\[vite\] .*hmr update /u;
const ID_SEGMENT = /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,})$/iu;

function toMs(value: string, unit: string): number {
  return unit === "s" ? Number(value) * 1000 : Number(value);
}

export function normalizeRoute(path: string): string {
  const pathname = path.split(/[?#]/u)[0] ?? "";
  return pathname
    .split("/")
    .map((segment) => (ID_SEGMENT.test(segment) ? ":id" : segment))
    .join("/");
}

export function parseLine(raw: string): DevEvent | null {
  const line = raw.replace(ANSI, "").replace(TASK_PREFIX, "").trim().replace(CLOCK_PREFIX, "");
  const boot = BOOT.exec(line);
  if (boot) return { kind: "boot", ms: Number(boot[1]) };
  const graph = GRAPH.exec(line);
  if (graph) return { kind: "graph", ms: Number(graph[1]) };
  const request = REQUEST.exec(line);
  if (request)
    return {
      kind: "request",
      method: request[1]!,
      route: normalizeRoute(request[2]!),
      status: Number(request[3]),
      ms: toMs(request[4]!, request[5]!),
    };
  const action = ACTION.exec(line);
  if (action) return { kind: "action", route: action[1]!, ms: toMs(action[2]!, action[3]!) };
  if (HMR.test(line)) return { kind: "hmr" };
  return null;
}
