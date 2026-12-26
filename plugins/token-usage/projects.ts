export interface KnownProject {
  id: string;
  name: string;
  personal: boolean;
  paths: string[];
}

export interface SessionProject {
  id: string;
  name: string;
  outside: boolean;
}

const HOME = /^(?:\/(?:Users|home)\/[^/]+|[A-Za-z]:\/Users\/[^/]+)/u;
const PERSONAL_WORKSPACE = "/environment-personal-workspace/";
const MANAGED_WORKTREE =
  /\/environment-git-worktree\/host-data\/worktrees\/[^/]+\/([^/]+)/u;

const slashes = (path: string) => path.replaceAll("\\", "/");
const lastSegment = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export function projectOfFolder(
  cwd: string,
  projects: readonly KnownProject[],
): SessionProject {
  const folder = slashes(cwd);
  const known = projects.map((project) => ({
    project,
    paths: project.paths.map(slashes),
  }));
  const worktreeName = MANAGED_WORKTREE.exec(folder)?.[1];
  const match =
    known.find(({ paths }) =>
      paths.some((path) => folder === path || folder.startsWith(`${path}/`)),
    ) ??
    known.find(
      ({ paths }) =>
        worktreeName !== undefined &&
        paths.some((path) => lastSegment(path) === worktreeName),
    ) ??
    known.find(
      ({ project }) => project.personal && folder.includes(PERSONAL_WORKSPACE),
    );
  if (match !== undefined)
    return { id: match.project.id, name: match.project.name, outside: false };
  const topFolder = folder
    .replace(HOME, "")
    .split("/")
    .filter(Boolean)
    .slice(0, 2)
    .join("/");
  const name =
    worktreeName ?? (topFolder === "" ? "Home folder" : lastSegment(topFolder));
  return { id: `folder:${name}`, name, outside: true };
}
